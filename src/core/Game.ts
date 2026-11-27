import * as THREE from 'three';
import { World } from '../world/World';
import { PostFX } from '../fx/PostFX';
import { Effects } from '../fx/Effects';
import { Combat } from '../combat/Combat';
import { Player } from '../entities/Player';
import { Enemy, type EnemyType } from '../entities/Enemy';
import { buildCockpit } from '../entities/ShipModel';
import type { Ship } from '../entities/Ship';
import { DIFFICULTY, type DifficultyProfile } from '../ai/Difficulty';
import { AudioEngine } from '../audio/AudioEngine';
import { HUD, type HudData } from '../ui/HUD';
import { CockpitPanel } from '../ui/CockpitPanel';
import { Input } from './Input';
import { qualityProfile, type Settings, type QualityProfile } from './Settings';
import { clamp, damp, rand } from './math';

export type GameState = 'loading' | 'menu' | 'playing' | 'paused' | 'dead';

export interface GameCallbacks {
  onStateChange(s: GameState): void;
  onGameOver(stats: { score: number; kills: number; wave: number; time: number; won: boolean }): void;
  onLoadProgress(p: number): void;
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly world: World;
  readonly post: PostFX;
  readonly fx: Effects;
  readonly combat: Combat;
  readonly audio = new AudioEngine();
  readonly hud: HUD;
  readonly input: Input;
  readonly player: Player;
  readonly q: QualityProfile;
  enemies: Enemy[] = [];
  state: GameState = 'loading';
  diff: DifficultyProfile;
  private cockpit: THREE.Group;
  private panel = new CockpitPanel();
  private cockpitView = true;
  private lastT = performance.now();
  private time = 0;
  private wave = 0;
  private waveTimer = 0;
  private score = 0;
  private kills = 0;
  private missionTime = 0;
  private deathTimer = 0;
  private radarRanges = [3000, 6000, 12000];
  private radarIdx = 1;
  private hitMarker = 0;
  private damageFlash = 0;
  private camPos = new THREE.Vector3();
  private camUp = new THREE.Vector3(0, 1, 0);
  private headOffset = new THREE.Vector3();
  private timeToImpact = 99;
  private ttiTimer = 0;
  private sunVis = 0;
  private fps = 60;
  private menuAngle = 0;
  private lastPlayerPos = new THREE.Vector3();
  private listenerVel = new THREE.Vector3();
  private warnedLowHull = false;
  private whoopTimer = 0;
  private prevLocked = false;
  private prevShield = 1;
  private prevOverheat = false;

  constructor(private settings: Settings, private cb: GameCallbacks) {
    const canvas = document.getElementById('gl') as HTMLCanvasElement;
    this.q = qualityProfile(settings.quality);
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance', stencil: false,
    });
    this.renderer.setPixelRatio(this.q.pixelRatio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const shadows = settings.quality !== 'low';
    this.renderer.shadowMap.enabled = shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 60000);
    this.scene.add(this.camera);

    const seed = settings.seed === 'random' ? Math.floor(Math.random() * 1e6) : Number(settings.seed);
    this.world = new World(this.scene, this.renderer, seed, this.q, shadows);
    this.renderer.toneMappingExposure = this.world.atmosphere.tod.exposure;
    this.post = new PostFX(this.renderer, this.scene, this.camera, this.q.bloom);
    this.fx = new Effects(this.scene, this.q.maxParticles, this.world.terrain.detail);
    this.combat = new Combat(this.scene, this.world, this.fx);
    this.hud = new HUD(document.getElementById('hud') as HTMLCanvasElement);
    this.input = new Input(canvas);
    this.diff = DIFFICULTY[settings.difficulty];

    this.player = new Player(this.scene, settings.infiniteAmmo);
    this.cockpit = buildCockpit();
    this.cockpit.position.copy(this.player.model.cockpitEye);
    this.player.model.root.add(this.cockpit);
    this.cockpit.add(this.panel.group);
    this.applySettings(settings);
    this.spawnPlayer();

    this.world.onRebase((dx, dz) => {
      for (const s of this.allShips()) s.rebase(dx, dz);
      this.combat.rebase(dx, dz);
      this.fx.rebase(dx, dz);
      this.camPos.x -= dx;
      this.camPos.z -= dz;
      this.lastPlayerPos.x -= dx;
      this.lastPlayerPos.z -= dz;
    });

    this.wireCombatEvents();
    window.addEventListener('resize', () => this.resize());
    this.resize();
    canvas.addEventListener('click', () => {
      if (this.state === 'playing') this.input.requestPointerLock();
    });
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === canvas;
      document.getElementById('clickToFly')?.classList.toggle('hidden', locked || this.state !== 'playing');
      if (!locked && this.state === 'playing') this.pause();
    });
    this.renderer.setAnimationLoop(() => this.frame());
  }

  applySettings(s: Settings) {
    this.settings = s;
    this.input.sensitivity = s.mouseSensitivity;
    this.input.invertY = s.invertY;
    this.player.aimAssist = s.aimAssist;
    this.player.infiniteAmmo = s.infiniteAmmo;
    this.diff = DIFFICULTY[s.difficulty];
    this.audio.setVolume(s.volume);
    this.audio.voiceLang = s.voice;
  }

  private allShips(): Ship[] {
    return [this.player, ...this.enemies];
  }

  /**
   * Safe spawn: evaluate 16 headings, pick the one whose 7 km corridor has the
   * lowest terrain (preferring east, toward the default scenery), and fly in
   * above the highest point of the first 4 km.
   */
  private spawnPlayer() {
    let bestYaw = -Math.PI / 2;
    let bestScore = Infinity;
    let bestMax = 0;
    for (let i = 0; i < 16; i++) {
      const yaw = -Math.PI / 2 + (i / 16) * Math.PI * 2;
      const dx = -Math.sin(yaw), dz = -Math.cos(yaw);
      let maxNear = 0, maxFar = 0;
      for (let d = 0; d <= 7000; d += 250) {
        let h = 0;
        for (const side of [-120, 0, 120]) h = Math.max(h, this.world.surfaceAt(dx * d - dz * side, dz * d + dx * side));
        if (d <= 4000) maxNear = Math.max(maxNear, h);
        maxFar = Math.max(maxFar, h);
      }
      const score = maxFar + maxNear * 0.5 + i * 0.01;
      if (score < bestScore) {
        bestScore = score;
        bestYaw = yaw;
        bestMax = maxNear;
      }
    }
    const y = Math.max(this.world.surfaceAt(0, 0) + 650, bestMax + 350, 700);
    this.player.respawn(new THREE.Vector3(0, y, 0), bestYaw);
    this.camPos.copy(this.player.position).add(new THREE.Vector3(30, 10, 0));
    this.lastPlayerPos.copy(this.player.position);
  }

  private setState(s: GameState) {
    this.state = s;
    this.cb.onStateChange(s);
  }

  private wireCombatEvents() {
    this.combat.events = {
      onHit: (victim, attacker, shieldHit) => {
        if (victim === this.player) {
          this.audio.hit(shieldHit);
          this.damageFlash = Math.min(1, this.damageFlash + (shieldHit ? 0.25 : 0.6));
          this.fx.shake += shieldHit ? 0.08 : 0.25;
          this.input.rumble(shieldHit ? 0.2 : 0.7, shieldHit ? 0.4 : 0.6, shieldHit ? 80 : 180);
        } else if (attacker === this.player) {
          this.hitMarker = 1;
          this.audio.hitConfirm();
        }
      },
      onKill: (victim, attacker) => this.onKill(victim, attacker),
      onMissileLaunch: (m) => {
        this.audio.missileLaunch(m.pos, m.owner === this.player);
        if (m.target === this.player) this.audio.callout('missileLaunch', 3);
      },
      onMissileExplode: (p) => this.audio.explosion(p, 0.6),
      onFlare: (s) => {
        if (s === this.player) {
          this.audio.flare();
          this.input.rumble(0.1, 0.3, 120);
        }
      },
      onGunFire: (s, p) => {
        if (s === this.player) this.audio.gunPlayer();
        else this.audio.gunEnemy(p);
      },
    };
  }

  private onKill(victim: Ship, attacker: Ship | null) {
    this.fx.explosion(victim.position, victim.velocity, victim === this.player ? 1.4 : 1.1, this.camera.position);
    this.audio.explosion(victim.position, 1.3);
    const near = Math.max(0, 1 - victim.position.distanceTo(this.camera.position) / 1200);
    if (near > 0) this.input.rumble(near, near * 0.6, 350);
    victim.model.root.visible = false;
    if (victim === this.player) {
      this.playerDied();
      return;
    }
    const e = victim as Enemy;
    if (attacker === this.player || !attacker) {
      const pts = Math.round(e.def.score * this.diff.scoreMult);
      this.score += pts;
      this.kills++;
      this.hud.killFeed(`${e.name} DESTRUÍDO  +${pts}`);
      this.hud.message('ALVO ABATIDO', `+${pts}`, 1.6);
      this.audio.callout('kill', 2.5);
    }
    this.audio.updateEnemyEngine(e.id, e.position, e.velocity, this.listenerVel, 0, false);
  }

  private playerDied() {
    if (this.state !== 'playing') return;
    this.player.alive = false;
    this.player.model.root.visible = false;
    this.deathTimer = 0;
    this.setState('dead');
    this.input.exitPointerLock();
    this.audio.silencePlayer();
    this.hud.message('AERONAVE DESTRUÍDA', '', 3, '#ff4a3d');
  }

  /** Start / restart a mission. */
  start() {
    this.audio.init();
    this.audio.setMusic(0.04);
    this.applySettings(this.settings);
    for (const e of this.enemies) {
      this.audio.updateEnemyEngine(e.id, e.position, e.velocity, this.listenerVel, 0, false);
      e.dispose();
    }
    this.enemies = [];
    this.combat.clear();
    this.spawnPlayer();
    this.wave = 0;
    this.score = 0;
    this.kills = 0;
    this.missionTime = 0;
    this.waveTimer = 3;
    this.cockpitView = true;
    this.input.resetStick();
    this.setState('playing');
    this.input.requestPointerLock();
    if (this.settings.mode === 'combat') this.hud.message('MISSÃO INICIADA', 'Hostis se aproximando — prepare-se', 3);
    else this.hud.message('VOO LIVRE', 'Explore o planeta', 3);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.setState('paused');
    this.input.exitPointerLock();
    this.audio.silencePlayer();
    this.audio.stopAllEnemies();
  }

  resume() {
    if (this.state !== 'paused') return;
    this.setState('playing');
    this.input.requestPointerLock();
    this.lastT = performance.now();
  }

  toMenu() {
    this.audio.silencePlayer();
    this.audio.stopAllEnemies();
    this.audio.setMusic(0.12);
    for (const e of this.enemies) e.dispose();
    this.enemies = [];
    this.combat.clear();
    this.spawnPlayer();
    this.setState('menu');
  }

  private resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.post.setSize(w, h);
    this.hud.resize();
    this.fx.setViewport(h * this.renderer.getPixelRatio(), this.camera.fov);
  }

  // ------------------------------------------------------------------ waves
  private spawnWave() {
    this.wave++;
    const n = Math.min(this.diff.baseEnemies + Math.floor((this.wave - 1) * 0.75), this.diff.maxEnemies);
    const types: EnemyType[] = [];
    for (let i = 0; i < n; i++) {
      let t: EnemyType = 'wraith';
      if (this.wave >= 2 && i % 2 === 1) t = 'talon';
      if (this.wave >= 3 && i % 3 === 2) t = 'talon';
      if (this.wave >= 4 && i === 0) t = 'warden';
      if (this.wave >= 7 && i === 1) t = 'warden';
      types.push(t);
    }
    const baseAng = rand(0, Math.PI * 2);
    const pp = this.player.position;
    for (let i = 0; i < types.length; i++) {
      const group = Math.floor(i / 2);
      const ang = baseAng + group * 0.9 + rand(-0.1, 0.1);
      const dist = rand(4500, 6200);
      const x = pp.x + Math.cos(ang) * dist + (i % 2) * 120;
      const z = pp.z + Math.sin(ang) * dist + (i % 2) * 90;
      const ground = this.world.surfaceAt(x, z);
      const y = Math.max(ground + 450, pp.y + rand(-200, 600));
      const e = new Enemy(this.scene, types[i], this.diff);
      const yaw = Math.atan2(-(pp.x - x), -(pp.z - z));
      e.flight.reset(new THREE.Vector3(x, y, z), yaw, 280);
      e.flight.throttle = 0.8;
      this.enemies.push(e);
    }
    this.hud.message(`ONDA ${this.wave}`, `${n} hostis detectados`, 3.5, '#ff6a5a');
    this.audio.callout(this.wave === 1 ? 'bandits' : 'newContacts', 1);
    this.audio.blip(660, 0.15, 0.1);
  }

  private waveCleared() {
    const p = this.player;
    p.hull = Math.min(p.maxHull, p.hull + p.maxHull * 0.35);
    p.shield = p.maxShield;
    if (!p.infiniteAmmo) {
      p.missiles = Math.min(p.maxMissiles, p.missiles + Math.ceil(p.maxMissiles * 0.5));
      p.ammo = Math.min(p.maxAmmo, p.ammo + Math.ceil(p.maxAmmo * 0.4));
      p.flares = Math.min(p.maxFlares, p.flares + 12);
    }
    this.hud.message(`ONDA ${this.wave} CONCLUÍDA`, 'Reparos e reabastecimento recebidos', 4);
    this.audio.callout('waveClear', 1);
    this.waveTimer = 7;
  }

  // ------------------------------------------------------------------ frame
  /** One simulation + render step. `fixedDt` is used by automated QA to step without rAF. */
  frame(fixedDt?: number) {
    const now = performance.now();
    const rawDt = fixedDt ?? (now - this.lastT) / 1000;
    this.lastT = now;
    const dt = Math.min(rawDt, 1 / 20);
    this.fps = damp(this.fps, 1 / Math.max(rawDt, 1e-4), 3, rawDt);
    this.time += dt;
    const ctl = this.input.update(dt);

    if (this.state === 'loading') {
      this.world.update(dt, this.player.position, this.player.position);
      const p = this.world.terrain.nearReady();
      this.cb.onLoadProgress(p);
      this.menuCamera(dt);
      if (p >= 0.98 && this.time > 0.5) {
        this.audio.setMusic(0.12);
        this.setState('menu');
      }
      this.post.render(dt);
      return;
    }

    if (ctl.pause) {
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused') this.resume();
    }

    if (this.state === 'menu') {
      this.autopilot(dt);
      this.player.syncVisual(dt, this.time, this.camera.position);
      this.menuCamera(dt);
      this.world.update(dt, this.player.position, this.camera.position);
      this.fx.update(dt);
      this.combat.update(dt);
      this.hud.clear();
      this.post.combat.uniforms.uBoost.value = 0;
      this.post.render(dt);
      return;
    }

    if (this.state === 'paused') {
      this.post.render(0);
      return;
    }

    // ---- playing / dead ----
    this.missionTime += this.state === 'playing' ? dt : 0;
    const p = this.player;
    if (this.state === 'playing') {
      if (ctl.toggleCamera) this.cockpitView = !this.cockpitView;
      if (ctl.radarZoom) {
        this.radarIdx = (this.radarIdx + 1) % this.radarRanges.length;
        this.audio.blip(1200, 0.05, 0.05);
      }
      const prevTarget = p.target;
      const res = p.updateControl(dt, ctl, this.combat, this.enemies, this.world);
      if (p.target && p.target !== prevTarget) this.audio.blip(1500, 0.04, 0.04);
      void res;
    } else if (this.state === 'dead') {
      this.deathTimer += dt;
      if (this.deathTimer > 3.2 && this.deathTimer - dt <= 3.2) {
        this.cb.onGameOver({ score: this.score, kills: this.kills, wave: this.wave, time: this.missionTime, won: false });
      }
    }

    // enemies
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.updateTimers(dt);
      e.ai.update(dt, p.alive ? p : e, this.enemies, this.world, this.combat);
    }

    // collisions with terrain & between ships
    for (const s of this.allShips()) {
      if (!s.alive) continue;
      const ground = this.world.surfaceAt(s.position.x, s.position.z);
      if (s.position.y < ground + 2.5) {
        s.alive = false;
        s.hull = 0;
        if (s === this.player) this.hud.killFeed('COLISÃO COM O TERRENO');
        this.onKill(s, null);
      }
    }
    // Note: aircraft-to-aircraft collisions are intentionally disabled (arcade-sim convention).

    this.combat.ships = this.allShips();
    this.combat.update(dt);
    this.fx.update(dt);

    // damage smoke
    for (const s of this.allShips()) {
      if (!s.alive) continue;
      const lvl = s.damageLevel;
      if (lvl > 0.45) this.fx.damageSmoke(s.localToWorld(s.model.nozzles[0], _v), (lvl - 0.45) * 1.8);
    }

    // remove dead enemies (after explosion)
    const before = this.enemies.length;
    this.enemies = this.enemies.filter((e) => {
      if (!e.alive) {
        e.dispose();
        return false;
      }
      return true;
    });
    if (this.settings.mode === 'combat' && this.state === 'playing') {
      if (before > 0 && this.enemies.length === 0 && this.wave > 0) this.waveCleared();
      if (this.enemies.length === 0) {
        this.waveTimer -= dt;
        if (this.waveTimer <= 0) this.spawnWave();
      }
    }

    // visuals
    for (const s of this.allShips()) s.syncVisual(dt, this.time, this.camera.position);
    this.updateCamera(dt, ctl.lookX, ctl.lookY);
    this.world.update(dt, p.position, this.camera.position);

    // audio
    this.listenerVel.copy(p.position).sub(this.lastPlayerPos).divideScalar(Math.max(dt, 1e-4));
    this.lastPlayerPos.copy(p.position);
    this.audio.setListener(this.camera);
    this.audio.updatePlayer(p.flight.throttle, p.flight.speed, p.flight.boosting, p.flight.gForce, p.alive && this.state === 'playing', this.cockpitView);
    const missileWarn = p.incomingMissiles > 0 ? clamp(1 - p.closestMissileDist / 3000, 0.1, 1) : 0;
    this.audio.updateTones(p.lockProgress > 0 && p.alive, p.locked && p.alive, p.alive ? missileWarn : 0, this.time);
    for (const e of this.enemies) this.audio.updateEnemyEngine(e.id, e.position, e.velocity, this.listenerVel, e.flight.throttle, e.alive);

    // warnings
    this.ttiTimer -= dt;
    if (this.ttiTimer <= 0 && p.alive) {
      this.ttiTimer = 0.1;
      const dir = _v.copy(p.velocity).normalize();
      const hit = this.world.terrain.raycast(p.position, dir, p.flight.speed * 6, 25);
      this.timeToImpact = hit > 0 ? hit / Math.max(p.flight.speed, 1) : 99;
    }
    if (p.alive && this.state === 'playing') this.voiceCallouts(dt, ctl.missile);

    // post fx
    this.hitMarker = Math.max(0, this.hitMarker - dt * 4);
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.2);
    const g = p.flight.gForce;
    const u = this.post.combat.uniforms;
    u.uDamage.value = this.damageFlash;
    u.uBlackout.value = damp(u.uBlackout.value, clamp((g - 6.5) / 4, 0, 0.45), 1.5, dt);
    u.uRedout.value = damp(u.uRedout.value, clamp((-g - 3) / 3, 0, 0.3), 1.5, dt);
    u.uAberration.value = this.damageFlash * 1.2 + Math.min(this.fx.shake, 1) * 0.4;
    u.uBoost.value = damp(u.uBoost.value, p.flight.boosting && p.alive ? 1 : 0, 4, dt);

    this.post.render(dt);
    this.drawHud(dt);
  }

  /** Cockpit voice warnings (GPWS, threats, systems). */
  private voiceCallouts(dt: number, missilePressed: boolean) {
    const p = this.player;
    const a = this.audio;
    const f = p.flight;
    const agl = p.position.y - this.world.surfaceAt(p.position.x, p.position.z);
    this.whoopTimer -= dt;
    if (this.timeToImpact < 3.5) {
      if (this.whoopTimer <= 0) {
        this.whoopTimer = 2.2;
        a.gpwsWhoop();
      }
      a.callout('pullUp', 2.2);
    } else if (this.timeToImpact < 6) a.callout('terrain', 6);
    else if (agl < 90 && f.velocity.y < -12) a.callout('altitude', 8);
    if (p.incomingMissiles > 0 && p.closestMissileDist < 1300) a.callout('missile', 4);
    if (p.locked && !this.prevLocked) a.callout('lock', 3);
    this.prevLocked = p.locked;
    const sh = p.shield / p.maxShield;
    if (sh <= 0 && this.prevShield > 0) a.callout('shieldDown', 6);
    this.prevShield = sh;
    if (p.overheated && !this.prevOverheat) a.callout('overheat', 5);
    this.prevOverheat = p.overheated;
    if (f.speed < f.params.minSpeed * 0.9) a.callout('stall', 6);
    if (missilePressed && !p.infiniteAmmo && p.missiles <= 0) a.callout('noMissiles', 5);
    if (p.hull / p.maxHull < 0.3 && !this.warnedLowHull) {
      this.warnedLowHull = true;
      a.callout('hullCritical', 5);
    }
    if (p.hull / p.maxHull > 0.4) this.warnedLowHull = false;
  }

  private updateCamera(dt: number, lookX: number, lookY: number) {
    const p = this.player;
    const cam = this.camera;
    const f = p.flight;
    const shakeAmt = this.fx.shake * 0.6 + (f.boosting ? 0.05 : 0) + clamp((f.speed - 350) / 400, 0, 0.06);
    if (this.state === 'dead') {
      // orbit the wreck
      this.menuAngle += dt * 0.25;
      const target = p.position;
      const want = _v.set(Math.cos(this.menuAngle) * 90, 40, Math.sin(this.menuAngle) * 90).add(target);
      this.camPos.lerp(want, 1 - Math.exp(-2 * dt));
      cam.position.copy(this.camPos);
      cam.up.set(0, 1, 0);
      cam.lookAt(target);
      this.cockpit.visible = false;
      this.setFov(65, dt);
      return;
    }
    if (this.cockpitView) {
      // head lag: positive G pushes the head down, lateral accelerations sway
      const gx = clamp(-f.angVel.z * 0.004, -0.012, 0.012);
      const gy = clamp(-(f.gForce - 1) * 0.003, -0.025, 0.015);
      this.headOffset.x = damp(this.headOffset.x, gx, 4, dt);
      this.headOffset.y = damp(this.headOffset.y, gy, 4, dt);
      const eye = _v.copy(p.model.cockpitEye).add(this.headOffset);
      p.localToWorld(eye, cam.position);
      _e.set(lookY, lookX, 0, 'YXZ');
      _q.setFromEuler(_e);
      cam.quaternion.copy(f.quaternion).multiply(_q);
      if (shakeAmt > 0.001) {
        cam.rotateX((Math.random() - 0.5) * shakeAmt * 0.02);
        cam.rotateY((Math.random() - 0.5) * shakeAmt * 0.02);
      }
      this.cockpit.visible = true;
      p.model.canopy.visible = false;
      this.setFov(74 + f.speedFactor * 4 + (f.boosting ? 8 : 0), dt);
      this.camPos.copy(cam.position);
      this.camUp.set(0, 1, 0).applyQuaternion(f.quaternion);
    } else {
      this.cockpit.visible = false;
      p.model.canopy.visible = true;
      const fwd = f.forward(new THREE.Vector3());
      const up = f.up(new THREE.Vector3());
      this.camUp.lerp(up, 1 - Math.exp(-4 * dt)).normalize();
      const back = 26 + f.speedFactor * 6 + (f.boosting ? 8 : 0);
      const offset = new THREE.Vector3(0, 0, back).applyAxisAngle(this.camUp, lookX);
      const want = p.position.clone()
        .addScaledVector(fwd, -offset.z)
        .addScaledVector(this.camUp, 6.5 + lookY * 20)
        .add(new THREE.Vector3().crossVectors(fwd, this.camUp).multiplyScalar(offset.x));
      // stiff spring: follow position closely to avoid jitter at high speed
      this.camPos.lerp(want, 1 - Math.exp(-14 * dt));
      cam.position.copy(this.camPos);
      cam.up.copy(this.camUp);
      cam.lookAt(_v.copy(p.position).addScaledVector(fwd, 40));
      if (shakeAmt > 0.001) cam.rotateZ((Math.random() - 0.5) * shakeAmt * 0.03);
      this.setFov(66 + f.speedFactor * 5 + (f.boosting ? 9 : 0), dt);
    }
    cam.updateMatrixWorld();
  }

  private setFov(target: number, dt: number) {
    const f = damp(this.camera.fov, target, 3, dt);
    if (Math.abs(f - this.camera.fov) > 0.01) {
      this.camera.fov = f;
      this.camera.updateProjectionMatrix();
      this.fx.setViewport(window.innerHeight * this.renderer.getPixelRatio(), f);
    }
  }

  /** Menu attract mode: the Seraph cruises over the terrain. */
  private autopilot(dt: number) {
    const p = this.player;
    const f = p.flight;
    const ground = this.world.surfaceAt(f.position.x, f.position.z);
    const ahead = _v.copy(f.position).addScaledVector(f.velocity, 4);
    const groundAhead = this.world.surfaceAt(ahead.x, ahead.z);
    const desiredAlt = Math.max(ground, groundAhead) + 380;
    const fwd = f.forward(new THREE.Vector3());
    const climb = clamp((desiredAlt - f.position.y) / 300, -0.25, 0.4);
    const pitchErr = climb - fwd.y;
    const bankTarget = Math.sin(this.time * 0.07) * 0.35;
    const up = f.up(new THREE.Vector3());
    const right = f.right(new THREE.Vector3());
    const bank = Math.atan2(-right.y, up.y);
    f.throttle = 0.55;
    f.boosting = false;
    f.update(dt, clamp(pitchErr * 3 + Math.abs(bank) * 0.3, -1, 1), clamp((bankTarget - bank) * 2, -1, 1), 0);
    if (f.position.y < ground + 30) this.spawnPlayer();
  }

  private menuCamera(dt: number) {
    const p = this.player;
    this.menuAngle += dt * 0.08;
    const fwd = p.flight.forward(new THREE.Vector3());
    const side = new THREE.Vector3(Math.cos(this.menuAngle), 0.25, Math.sin(this.menuAngle)).normalize();
    const want = p.position.clone().addScaledVector(side, 34).addScaledVector(fwd, -6);
    this.camPos.lerp(want, 1 - Math.exp(-3 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(p.position.clone().addScaledVector(fwd, 8));
    this.camera.updateMatrixWorld();
    this.cockpit.visible = false;
    p.model.canopy.visible = true;
    this.setFov(50, dt);
  }

  private drawHud(dt: number) {
    const p = this.player;
    // sun visibility for lens flare
    const sunDir = this.world.atmosphere.sunDir;
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    let sunScreen: { x: number; y: number; vis: number } | null = null;
    if (camFwd.dot(sunDir) > 0.3) {
      const occluded = this.world.terrain.raycast(this.camera.position, sunDir, 6000, 120) > 0;
      this.sunVis = damp(this.sunVis, occluded ? 0 : 1, 8, dt);
      const sp = _v.copy(this.camera.position).addScaledVector(sunDir, 10000).project(this.camera);
      sunScreen = { x: (sp.x * 0.5 + 0.5) * window.innerWidth, y: (-sp.y * 0.5 + 0.5) * window.innerHeight, vis: this.sunVis };
    } else this.sunVis = 0;

    const agl = p.position.y - this.world.surfaceAt(p.position.x, p.position.z);
    const data: HudData = {
      camera: this.camera, player: p, cockpit: this.cockpitView, enemies: this.enemies, target: p.target,
      lockProgress: p.lockProgress, locked: p.locked, lead: p.lead, missiles: this.combat.missiles, agl,
      boostEnergy: p.boostEnergy, stickX: this.input.stickX, stickY: this.input.stickY,
      showStick: this.input.lastDevice === 'mouse' && this.input.pointerLocked,
      radarRange: this.radarRanges[this.radarIdx], wave: this.wave, enemiesLeft: this.enemies.length,
      score: this.score, kills: this.kills, mode: this.settings.mode, timeToImpact: this.timeToImpact,
      infiniteAmmo: p.infiniteAmmo, sunScreen, hitMarker: this.hitMarker, fps: this.fps,
      paused: false, dead: this.state === 'dead',
    };
    this.hud.draw(data, dt);
    if (this.cockpitView && this.state === 'playing') this.panel.update(data, dt);
  }

  /** Debug helper for automated QA. */
  debug() {
    return {
      state: this.state, wave: this.wave, enemies: this.enemies.map((e) => ({
        type: e.type, state: e.ai.state, hp: Math.round(e.hull), alt: Math.round(e.position.y),
        dist: Math.round(e.position.distanceTo(this.player.position)), spd: Math.round(e.flight.speed),
      })),
      player: { pos: this.player.position.toArray().map(Math.round), spd: Math.round(this.player.flight.speed), hull: this.player.hull, shield: Math.round(this.player.shield) },
      particles: this.fx.additive.alive + this.fx.smoke.alive, missiles: this.combat.missiles.length,
      fps: Math.round(this.fps), draws: this.renderer.info.render.calls, score: this.score,
    };
  }
}
