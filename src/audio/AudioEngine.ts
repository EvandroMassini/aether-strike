import * as THREE from 'three';
import { clamp } from '../core/math';

export type VoiceLang = 'pt' | 'en' | 'off';
export type CalloutId =
  | 'pullUp' | 'terrain' | 'altitude' | 'missileLaunch' | 'missile' | 'lock' | 'kill' | 'shieldDown'
  | 'hullCritical' | 'overheat' | 'stall' | 'noMissiles' | 'bandits' | 'newContacts' | 'waveClear';

/** Localized cockpit phrases. prio: 3 = terrain/missile threat, 2 = warning, 1 = info. */
const CALLOUTS: Record<CalloutId, { prio: number; pt: string[]; en: string[] }> = {
  pullUp: { prio: 4, pt: ['Arremeter! Arremeter!', 'Suba! Suba!'], en: ['Pull up! Pull up!'] },
  terrain: { prio: 3, pt: ['Terreno! Terreno!'], en: ['Terrain! Terrain!'] },
  altitude: { prio: 2, pt: ['Altitude.'], en: ['Altitude.'] },
  missileLaunch: { prio: 3, pt: ['Míssil disparado!'], en: ['Missile launch!'] },
  missile: { prio: 3, pt: ['Míssil! Míssil!'], en: ['Missile! Missile!'] },
  lock: { prio: 1, pt: ['Alvo travado.'], en: ['Locked.'] },
  kill: { prio: 1, pt: ['Alvo abatido.', 'Abate confirmado.', 'Um a menos.'], en: ['Splash one.', 'Target destroyed.', 'Good kill.'] },
  shieldDown: { prio: 2, pt: ['Escudo desativado.'], en: ['Shields down.'] },
  hullCritical: { prio: 2, pt: ['Atenção. Casco crítico.'], en: ['Warning. Hull critical.'] },
  overheat: { prio: 2, pt: ['Canhão superaquecido.'], en: ['Gun overheat.'] },
  stall: { prio: 2, pt: ['Estol! Estol!'], en: ['Stall! Stall!'] },
  noMissiles: { prio: 1, pt: ['Mísseis esgotados.'], en: ['Winchester. No missiles.'] },
  bandits: { prio: 1, pt: ['Hostis se aproximando.'], en: ['Bandits inbound.'] },
  newContacts: { prio: 1, pt: ['Novos contatos no radar.'], en: ['New contacts.'] },
  waveClear: { prio: 1, pt: ['Todos os hostis destruídos.'], en: ['All bandits destroyed.'] },
};

/**
 * Fully procedural audio: synthesized engines, weapons, explosions, warnings,
 * 3D-spatialized with HRTF panners. No sound files required.
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private reverbSend!: GainNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;
  private volume = 0.8;
  // player engine
  private engGain!: GainNode;
  private engFilter!: BiquadFilterNode;
  private engOsc: OscillatorNode[] = [];
  private whine!: OscillatorNode;
  private whineGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private windGain!: GainNode;
  private boostGain!: GainNode;
  private rumbleGain!: GainNode;
  // tones
  private seekGain!: GainNode;
  private lockGain!: GainNode;
  private warnGain!: GainNode;
  private warnOsc!: OscillatorNode;
  private musicGain!: GainNode;
  private lastGun = 0;
  private lastVoice: Record<string, number> = {};
  private enemyVoices = new Map<number, { osc: OscillatorNode; osc2: OscillatorNode; gain: GainNode; panner: PannerNode; filter: BiquadFilterNode }>();
  private listenerPos = new THREE.Vector3();

  /** Must be called from a user gesture. */
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.connect(this.master);

    // reverb
    const conv = ctx.createConvolver();
    conv.buffer = this.makeImpulse(2.4, 2.8);
    this.reverbSend = ctx.createGain();
    this.reverbSend.gain.value = 0.22;
    this.reverbSend.connect(conv).connect(this.master);

    // noise buffers
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const nd = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;
    this.brown = ctx.createBuffer(1, len, ctx.sampleRate);
    const bd = this.brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
      bd[i] = last * 3.5;
    }

    if ('speechSynthesis' in window) speechSynthesis.getVoices(); // starts async voice loading
    this.buildEngine();
    this.buildTones();
    this.buildMusic();
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
  }

  private makeImpulse(seconds: number, decay: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  private noiseSource(brown = false, loop = true) {
    const s = this.ctx!.createBufferSource();
    s.buffer = brown ? this.brown : this.noise;
    s.loop = loop;
    s.playbackRate.value = 0.8 + Math.random() * 0.4;
    return s;
  }

  private buildEngine() {
    const ctx = this.ctx!;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engFilter.Q.value = 2;
    this.engFilter.connect(this.engGain).connect(this.sfx);
    for (const [f, type] of [[48, 'sawtooth'], [48.6, 'sawtooth'], [96.4, 'square']] as [number, OscillatorType][]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = type === 'square' ? 0.08 : 0.18;
      o.connect(g).connect(this.engFilter);
      o.start();
      this.engOsc.push(o);
    }
    this.whine = ctx.createOscillator();
    this.whine.type = 'sine';
    this.whine.frequency.value = 1200;
    this.whineGain = ctx.createGain();
    this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain).connect(this.sfx);
    this.whine.start();

    const rumble = this.noiseSource(true);
    const rf = ctx.createBiquadFilter();
    rf.type = 'lowpass';
    rf.frequency.value = 220;
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    rumble.connect(rf).connect(this.rumbleGain).connect(this.sfx);
    rumble.start();

    const wind = this.noiseSource();
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 600;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.sfx);
    wind.start();

    const boost = this.noiseSource();
    const bf = ctx.createBiquadFilter();
    bf.type = 'bandpass';
    bf.frequency.value = 1800;
    bf.Q.value = 0.5;
    this.boostGain = ctx.createGain();
    this.boostGain.gain.value = 0;
    boost.connect(bf).connect(this.boostGain).connect(this.sfx);
    const bo = ctx.createOscillator();
    bo.type = 'sawtooth';
    bo.frequency.value = 73;
    const bog = ctx.createGain();
    bog.gain.value = 0.25;
    bo.connect(bog).connect(this.boostGain);
    bo.start();
    boost.start();
  }

  private buildTones() {
    const ctx = this.ctx!;
    // seeker growl: AM-modulated square
    const seek = ctx.createOscillator();
    seek.type = 'square';
    seek.frequency.value = 820;
    const am = ctx.createGain();
    am.gain.value = 0.5;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 9;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 0.5;
    lfo.connect(lfoG).connect(am.gain);
    this.seekGain = ctx.createGain();
    this.seekGain.gain.value = 0;
    const sf = ctx.createBiquadFilter();
    sf.type = 'lowpass';
    sf.frequency.value = 2200;
    seek.connect(am).connect(sf).connect(this.seekGain).connect(this.master);
    seek.start();
    lfo.start();
    const lock = ctx.createOscillator();
    lock.type = 'sine';
    lock.frequency.value = 1760;
    this.lockGain = ctx.createGain();
    this.lockGain.gain.value = 0;
    lock.connect(this.lockGain).connect(this.master);
    lock.start();
    this.warnOsc = ctx.createOscillator();
    this.warnOsc.type = 'square';
    this.warnOsc.frequency.value = 2000;
    this.warnGain = ctx.createGain();
    this.warnGain.gain.value = 0;
    const wf = ctx.createBiquadFilter();
    wf.type = 'lowpass';
    wf.frequency.value = 3500;
    this.warnOsc.connect(wf).connect(this.warnGain).connect(this.master);
    this.warnOsc.start();
  }

  private buildMusic() {
    // Slow evolving ambient pad (menu + low in-game bed).
    const ctx = this.ctx!;
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0.0;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.Q.value = 1;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.05;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 500;
    lfo.connect(lfoG).connect(lp.frequency);
    lfo.start();
    this.musicGain.connect(lp).connect(this.master);
    lp.connect(this.reverbSend);
    const notes = [55, 82.41, 110, 130.81, 164.81, 196];
    for (const n of notes) {
      for (const det of [-6, 6]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.value = n;
        o.detune.value = det;
        const g = ctx.createGain();
        g.gain.value = 0.035;
        o.connect(g).connect(this.musicGain);
        o.start();
      }
    }
  }

  setMusic(level: number) {
    if (!this.ctx) return;
    this.musicLevel = level;
    this.musicGain.gain.setTargetAtTime(level, this.ctx.currentTime, 1.2);
  }

  /** Per-frame update of continuous sounds. */
  updatePlayer(throttle: number, speed: number, boost: boolean, g: number, alive: boolean, cockpit: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const on = alive ? 1 : 0;
    const k = 0.08;
    const s = clamp(speed / 400, 0, 1.5);
    this.engGain.gain.setTargetAtTime(on * (0.25 + throttle * 0.35) * (cockpit ? 0.8 : 1), t, k);
    this.engFilter.frequency.setTargetAtTime(220 + throttle * 900 + (boost ? 900 : 0), t, k);
    const pitch = 0.85 + throttle * 0.5 + (boost ? 0.35 : 0);
    this.engOsc[0].frequency.setTargetAtTime(48 * pitch, t, 0.2);
    this.engOsc[1].frequency.setTargetAtTime(48.6 * pitch, t, 0.2);
    this.engOsc[2].frequency.setTargetAtTime(96.4 * pitch, t, 0.2);
    this.whine.frequency.setTargetAtTime(900 + throttle * 1800 + (boost ? 900 : 0), t, 0.3);
    this.whineGain.gain.setTargetAtTime(on * (0.012 + throttle * 0.018), t, k);
    this.rumbleGain.gain.setTargetAtTime(on * (0.25 + throttle * 0.3 + (boost ? 0.4 : 0)), t, k);
    this.windFilter.frequency.setTargetAtTime(300 + s * 1500 + Math.abs(g) * 60, t, k);
    this.windGain.gain.setTargetAtTime(on * (s * 0.22 + Math.max(0, Math.abs(g) - 3) * 0.05) * (cockpit ? 0.6 : 1), t, k);
    this.boostGain.gain.setTargetAtTime(on * (boost ? 0.32 : 0), t, 0.12);
  }

  /** Lock tones: seeking (0..1 progress) / locked, and missile warning. */
  updateTones(seeking: boolean, locked: boolean, missileWarn: number, time: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.seekGain.gain.setTargetAtTime(seeking && !locked ? 0.05 : 0, t, 0.03);
    this.lockGain.gain.setTargetAtTime(locked ? 0.06 : 0, t, 0.02);
    // missile warning: beep rate increases when the missile is close
    if (missileWarn > 0) {
      const rate = 3 + missileWarn * 9;
      const on = Math.sin(time * rate * Math.PI * 2) > 0;
      this.warnGain.gain.setTargetAtTime(on ? 0.06 : 0, t, 0.005);
    } else this.warnGain.gain.setTargetAtTime(0, t, 0.01);
  }

  setListener(cam: THREE.Camera) {
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const p = cam.getWorldPosition(new THREE.Vector3());
    this.listenerPos.copy(p);
    const f = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const u = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(p.x, t);
      l.positionY.setValueAtTime(p.y, t);
      l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(f.x, t);
      l.forwardY.setValueAtTime(f.y, t);
      l.forwardZ.setValueAtTime(f.z, t);
      l.upX.setValueAtTime(u.x, t);
      l.upY.setValueAtTime(u.y, t);
      l.upZ.setValueAtTime(u.z, t);
    } else {
      (l as unknown as { setPosition(x: number, y: number, z: number): void }).setPosition(p.x, p.y, p.z);
    }
  }

  private panner(p: THREE.Vector3, ref = 80, max = 9000) {
    const pn = this.ctx!.createPanner();
    pn.panningModel = 'HRTF';
    pn.distanceModel = 'inverse';
    pn.refDistance = ref;
    pn.maxDistance = max;
    pn.rolloffFactor = 1.1;
    pn.positionX.value = p.x;
    pn.positionY.value = p.y;
    pn.positionZ.value = p.z;
    return pn;
  }

  private env(g: GainNode, t: number, peak: number, attack: number, decay: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  gunPlayer() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (t - this.lastGun < 0.03) return;
    this.lastGun = t;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(1300, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const g = ctx.createGain();
    this.env(g, t, 0.09, 0.002, 0.09);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 3200;
    o.connect(f).connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.12);
    const n = this.noiseSource(false, false);
    const nf = ctx.createBiquadFilter();
    nf.type = 'highpass';
    nf.frequency.value = 1800;
    const ng = ctx.createGain();
    this.env(ng, t, 0.12, 0.001, 0.05);
    n.connect(nf).connect(ng).connect(this.sfx);
    n.start(t);
    n.stop(t + 0.08);
    // low punch
    const s = ctx.createOscillator();
    s.frequency.setValueAtTime(160, t);
    s.frequency.exponentialRampToValueAtTime(50, t + 0.06);
    const sg = ctx.createGain();
    this.env(sg, t, 0.18, 0.002, 0.06);
    s.connect(sg).connect(this.sfx);
    s.start(t);
    s.stop(t + 0.1);
  }

  gunEnemy(p: THREE.Vector3) {
    if (!this.ctx) return;
    if (p.distanceTo(this.listenerPos) > 3000) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const pn = this.panner(p, 60);
    pn.connect(this.sfx);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(700, t);
    o.frequency.exponentialRampToValueAtTime(90, t + 0.1);
    const g = ctx.createGain();
    this.env(g, t, 0.25, 0.002, 0.1);
    o.connect(g).connect(pn);
    o.start(t);
    o.stop(t + 0.14);
  }

  explosion(p: THREE.Vector3, size = 1) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const dist = p.distanceTo(this.listenerPos);
    const t = ctx.currentTime + Math.min(dist / 343, 1.2);
    const pn = this.panner(p, 140 * size, 15000);
    pn.connect(this.sfx);
    pn.connect(this.reverbSend);
    const n = this.noiseSource(false, false);
    n.playbackRate.value = 0.6;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.setValueAtTime(3000, t);
    f.frequency.exponentialRampToValueAtTime(90, t + 1.6 * size);
    const g = ctx.createGain();
    this.env(g, t, 1.4 * size, 0.005, 1.8 * size);
    n.connect(f).connect(g).connect(pn);
    n.start(t);
    n.stop(t + 2.5 * size);
    const s = ctx.createOscillator();
    s.frequency.setValueAtTime(90, t);
    s.frequency.exponentialRampToValueAtTime(22, t + 1.2);
    const sg = ctx.createGain();
    this.env(sg, t, 1.3 * size, 0.005, 1.2);
    s.connect(sg).connect(pn);
    s.start(t);
    s.stop(t + 1.5);
  }

  missileLaunch(p: THREE.Vector3, own: boolean) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dest: AudioNode = own ? this.sfx : this.panner(p, 100);
    if (!own) dest.connect(this.sfx);
    const n = this.noiseSource(false, false);
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(2500, t + 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(own ? 0.7 : 0.9, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    n.connect(f).connect(g).connect(dest);
    n.start(t);
    n.stop(t + 1.5);
    const s = ctx.createOscillator();
    s.frequency.setValueAtTime(120, t);
    s.frequency.exponentialRampToValueAtTime(40, t + 0.15);
    const sg = ctx.createGain();
    this.env(sg, t, 0.5, 0.003, 0.2);
    s.connect(sg).connect(dest);
    s.start(t);
    s.stop(t + 0.3);
  }

  flare() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let i = 0; i < 3; i++) {
      const tt = t + i * 0.07;
      const n = this.noiseSource(false, false);
      const f = ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 900;
      const g = ctx.createGain();
      this.env(g, tt, 0.25, 0.002, 0.12);
      n.connect(f).connect(g).connect(this.sfx);
      n.start(tt);
      n.stop(tt + 0.2);
    }
  }

  hit(shield: boolean) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (shield) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(1600, t);
      o.frequency.exponentialRampToValueAtTime(300, t + 0.18);
      const g = ctx.createGain();
      this.env(g, t, 0.2, 0.003, 0.18);
      o.connect(g).connect(this.sfx);
      o.start(t);
      o.stop(t + 0.25);
    } else {
      for (const fr of [310, 467, 733, 1190]) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = fr * (0.95 + Math.random() * 0.1);
        const g = ctx.createGain();
        this.env(g, t, 0.06, 0.002, 0.22);
        o.connect(g).connect(this.sfx);
        o.start(t);
        o.stop(t + 0.3);
      }
      const n = this.noiseSource(false, false);
      const g = ctx.createGain();
      this.env(g, t, 0.35, 0.002, 0.15);
      n.connect(g).connect(this.sfx);
      n.start(t);
      n.stop(t + 0.2);
    }
  }

  hitConfirm() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(2400, t);
    o.frequency.exponentialRampToValueAtTime(1600, t + 0.05);
    const g = ctx.createGain();
    this.env(g, t, 0.14, 0.001, 0.06);
    o.connect(g).connect(this.sfx);
    o.start(t);
    o.stop(t + 0.06);
  }

  blip(freq = 880, dur = 0.08, vol = 0.08) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t, vol, 0.005, dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  // ------------------------------------------------------------------ voice callouts
  voiceLang: VoiceLang = 'pt';
  private speakingPrio = -1;
  private voiceCache: { pt?: SpeechSynthesisVoice; en?: SpeechSynthesisVoice } = {};

  private pickVoice(lang: 'pt' | 'en'): SpeechSynthesisVoice | undefined {
    if (this.voiceCache[lang]) return this.voiceCache[lang];
    const all = speechSynthesis.getVoices();
    const pref = lang === 'pt' ? ['pt-BR', 'pt-PT', 'pt'] : ['en-US', 'en-GB', 'en'];
    for (const tag of pref) {
      const v = all.find((x) => x.lang.replace('_', '-').toLowerCase().startsWith(tag.toLowerCase()));
      if (v) return (this.voiceCache[lang] = v);
    }
    return undefined;
  }

  /**
   * Cockpit voice callout by id (Web Speech API), localized PT/EN, rate limited per id.
   * Higher-priority callouts interrupt lower ones (e.g. PULL UP cuts off a kill confirmation).
   */
  callout(id: CalloutId, minInterval = 4) {
    if (this.voiceLang === 'off' || !('speechSynthesis' in window)) return;
    const now = performance.now() / 1000;
    if (now - (this.lastVoice[id] ?? -100) < minInterval) return;
    const def = CALLOUTS[id];
    if (speechSynthesis.speaking && this.speakingPrio >= def.prio && this.speakingPrio >= 2) return;
    this.lastVoice[id] = now;
    try {
      if (speechSynthesis.speaking && def.prio > this.speakingPrio) speechSynthesis.cancel();
      const lang = this.voiceLang;
      const list = def[lang];
      const u = new SpeechSynthesisUtterance(list[Math.floor(Math.random() * list.length)]);
      const v = this.pickVoice(lang);
      if (v) u.voice = v;
      u.lang = v?.lang ?? (lang === 'pt' ? 'pt-BR' : 'en-US');
      u.rate = def.prio >= 3 ? 1.25 : 1.12;
      u.pitch = 0.9;
      // Speech can't exceed volume 1.0, so instead the game mix is ducked while the voice speaks.
      u.volume = this.volume > 0.05 ? 1 : 0;
      this.speakingPrio = def.prio;
      this.duck(true);
      const done = () => {
        this.speakingPrio = -1;
        if (!speechSynthesis.speaking) this.duck(false);
      };
      u.onend = done;
      u.onerror = done;
      speechSynthesis.speak(u);
    } catch {
      /* ignore */
    }
  }

  /** Lower game sounds (engines, guns, music) while a voice callout plays. */
  private duck(on: boolean) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.sfx.gain.setTargetAtTime(on ? 0.28 : 1, t, on ? 0.04 : 0.25);
    this.musicGain.gain.setTargetAtTime(on ? 0 : this.musicLevel, t, 0.1);
  }
  private musicLevel = 0;

  /** GPWS-style "whoop" alarm (synthesized, works even without system voices). */
  gpwsWhoop() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    for (let k = 0; k < 2; k++) {
      const t0 = t + k * 0.42;
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(380, t0);
      o.frequency.exponentialRampToValueAtTime(1250, t0 + 0.32);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.38, t0 + 0.03);
      g.gain.setValueAtTime(0.38, t0 + 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);
      o.connect(g).connect(this.master);
      o.start(t0);
      o.stop(t0 + 0.4);
    }
  }

  /** Spatial engine sound for an enemy aircraft (with Doppler shift). */
  updateEnemyEngine(id: number, p: THREE.Vector3, v: THREE.Vector3, listenerVel: THREE.Vector3, throttle: number, alive: boolean) {
    if (!this.ctx) return;
    const ctx = this.ctx;
    let voice = this.enemyVoices.get(id);
    if (!alive) {
      if (voice) {
        voice.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.1);
        const vv = voice;
        setTimeout(() => {
          vv.osc.stop();
          vv.osc2.stop();
          vv.panner.disconnect();
        }, 600);
        this.enemyVoices.delete(id);
      }
      return;
    }
    if (!voice) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const osc2 = ctx.createOscillator();
      osc2.type = 'square';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const panner = this.panner(p, 70, 8000);
      const g2 = ctx.createGain();
      g2.gain.value = 0.3;
      osc.connect(filter);
      osc2.connect(g2).connect(filter);
      filter.connect(gain).connect(panner).connect(this.sfx);
      osc.start();
      osc2.start();
      voice = { osc, osc2, gain, panner, filter };
      this.enemyVoices.set(id, voice);
    }
    const t = ctx.currentTime;
    const rel = new THREE.Vector3().subVectors(this.listenerPos, p);
    const dist = rel.length() || 1;
    rel.divideScalar(dist);
    const vs = v.dot(rel); // source velocity toward listener
    const vl = listenerVel.dot(rel); // listener velocity away from source
    const doppler = clamp((343 + -vl * 0.5) / (343 - vs * 0.5), 0.5, 2.2); // softened
    const base = (110 + throttle * 60) * doppler;
    voice.osc.frequency.setTargetAtTime(base, t, 0.05);
    voice.osc2.frequency.setTargetAtTime(base * 2.02, t, 0.05);
    voice.filter.frequency.setTargetAtTime(700 + throttle * 900 * doppler, t, 0.1);
    voice.gain.gain.setTargetAtTime(0.35, t, 0.2);
    voice.panner.positionX.setTargetAtTime(p.x, t, 0.02);
    voice.panner.positionY.setTargetAtTime(p.y, t, 0.02);
    voice.panner.positionZ.setTargetAtTime(p.z, t, 0.02);
  }

  stopAllEnemies() {
    for (const [id] of this.enemyVoices) this.updateEnemyEngine(id, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), 0, false);
  }

  /** Mute continuous player sounds (menus / death). */
  silencePlayer() {
    this.updatePlayer(0, 0, false, 1, false, false);
    this.updateTones(false, false, 0, 0);
  }
}
