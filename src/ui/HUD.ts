import * as THREE from 'three';
import type { Ship } from '../entities/Ship';
import type { Missile } from '../combat/Combat';
import { clamp } from '../core/math';

export interface HudData {
  camera: THREE.PerspectiveCamera;
  player: Ship;
  cockpit: boolean;
  enemies: Ship[];
  target: Ship | null;
  lockProgress: number; // 0..1
  locked: boolean;
  lead: THREE.Vector3 | null;
  missiles: Missile[];
  agl: number;
  boostEnergy: number;
  stickX: number;
  stickY: number;
  showStick: boolean;
  radarRange: number;
  wave: number;
  enemiesLeft: number;
  score: number;
  kills: number;
  mode: 'combat' | 'free';
  timeToImpact: number;
  infiniteAmmo: boolean;
  sunScreen: { x: number; y: number; vis: number } | null;
  hitMarker: number;
  fps: number;
  paused: boolean;
  dead: boolean;
}

interface Msg {
  text: string;
  sub?: string;
  t: number;
  dur: number;
  color: string;
}

const HOLO = '#6effd2';
const HOLO_DIM = 'rgba(110,255,210,0.45)';
const RED = '#ff4a3d';
const AMBER = '#ffc23d';
const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _r = new THREE.Vector3();

export class HUD {
  private ctx: CanvasRenderingContext2D;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private msgs: Msg[] = [];
  private kill: { text: string; t: number }[] = [];
  private time = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.resize();
  }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this.canvas.width = this.w * this.dpr;
    this.canvas.height = this.h * this.dpr;
  }

  message(text: string, sub = '', dur = 3, color = HOLO) {
    this.msgs.push({ text, sub, t: 0, dur, color });
    if (this.msgs.length > 3) this.msgs.shift();
  }

  killFeed(text: string) {
    this.kill.push({ text, t: 0 });
    if (this.kill.length > 5) this.kill.shift();
  }

  clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private project(p: THREE.Vector3, cam: THREE.Camera): { x: number; y: number; front: boolean } {
    _v.copy(p).applyMatrix4(cam.matrixWorldInverse);
    const front = _v.z < 0;
    _v.applyMatrix4((cam as THREE.PerspectiveCamera).projectionMatrix);
    let x = (_v.x * 0.5 + 0.5) * this.w;
    let y = (-_v.y * 0.5 + 0.5) * this.h;
    if (!front) {
      x = this.w - x;
      y = this.h - y;
    }
    return { x, y, front };
  }

  draw(d: HudData, dt: number) {
    this.time += dt;
    const c = this.ctx;
    this.clear();
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    this.drawFlare(d);
    if (d.dead) {
      this.drawMessages(dt);
      return;
    }
    const cam = d.camera;
    const f = d.player.flight;
    f.forward(_f);
    f.up(_u);
    f.right(_r);
    const cx = this.w / 2;
    const cy = this.h / 2;
    const pxPerRad = this.h / ((cam.fov * Math.PI) / 180);

    c.shadowColor = 'rgba(80,255,200,0.6)';
    c.shadowBlur = 4;
    c.strokeStyle = HOLO;
    c.fillStyle = HOLO;
    c.lineWidth = 1.6;

    // ---- Pitch ladder (only in cockpit, centered on boresight) ----
    const nose = this.project(_v.copy(f.position).addScaledVector(_f, 2000), cam);
    const pitch = Math.asin(clamp(_f.y, -1, 1));
    const bank = Math.atan2(-_r.y, _u.y);
    if (d.cockpit) this.drawLadder(nose.x, nose.y, pitch, bank, pxPerRad);

    // ---- Boresight (gun cross) ----
    if (nose.front) {
      c.beginPath();
      c.moveTo(nose.x - 14, nose.y);
      c.lineTo(nose.x - 5, nose.y);
      c.moveTo(nose.x + 5, nose.y);
      c.lineTo(nose.x + 14, nose.y);
      c.moveTo(nose.x, nose.y - 14);
      c.lineTo(nose.x, nose.y - 5);
      c.moveTo(nose.x, nose.y + 5);
      c.lineTo(nose.x, nose.y + 9);
      c.stroke();
    }
    // ---- Flight path marker ----
    const vdir = _v.copy(f.velocity).normalize();
    const fpm = this.project(vdir.multiplyScalar(2000).add(f.position), cam);
    if (fpm.front) {
      c.beginPath();
      c.arc(fpm.x, fpm.y, 6, 0, Math.PI * 2);
      c.moveTo(fpm.x - 6, fpm.y);
      c.lineTo(fpm.x - 16, fpm.y);
      c.moveTo(fpm.x + 6, fpm.y);
      c.lineTo(fpm.x + 16, fpm.y);
      c.moveTo(fpm.x, fpm.y - 6);
      c.lineTo(fpm.x, fpm.y - 12);
      c.stroke();
    }

    // ---- Mouse virtual stick ----
    if (d.showStick) {
      c.strokeStyle = HOLO_DIM;
      c.lineWidth = 1;
      c.beginPath();
      c.arc(cx, cy, 60, 0, Math.PI * 2);
      c.stroke();
      c.fillStyle = HOLO;
      c.beginPath();
      c.arc(cx + d.stickX * 60, cy + d.stickY * 60, 3, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = HOLO;
      c.lineWidth = 1.6;
    }

    this.drawHeading(_f);
    this.drawSpeedAlt(d);
    this.drawTargets(d, cam);
    this.drawMissileWarnings(d, cam);
    // In the cockpit, status and radar live on the instrument panel MFDs.
    if (!d.cockpit) {
      this.drawStatus(d);
      this.drawRadar(d);
    }
    this.drawTopInfo(d);
    this.drawWarnings(d);
    if (d.hitMarker > 0) {
      c.strokeStyle = `rgba(255,255,255,${d.hitMarker})`;
      c.lineWidth = 2;
      const s = 10, g = 4;
      c.beginPath();
      c.moveTo(nose.x - s, nose.y - s); c.lineTo(nose.x - g, nose.y - g);
      c.moveTo(nose.x + s, nose.y - s); c.lineTo(nose.x + g, nose.y - g);
      c.moveTo(nose.x - s, nose.y + s); c.lineTo(nose.x - g, nose.y + g);
      c.moveTo(nose.x + s, nose.y + s); c.lineTo(nose.x + g, nose.y + g);
      c.stroke();
    }
    this.drawMessages(dt);
    c.shadowBlur = 0;
  }

  private text(s: string, x: number, y: number, size = 13, align: CanvasTextAlign = 'left', color = HOLO, font = 'Orbitron') {
    const c = this.ctx;
    c.font = `600 ${size}px ${font}, monospace`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillStyle = color;
    c.fillText(s, x, y);
  }

  private drawLadder(x: number, y: number, pitch: number, bank: number, pxPerRad: number) {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(-bank);
    c.beginPath();
    c.rect(-260, -this.h * 0.3, 520, this.h * 0.6);
    c.clip();
    const pDeg = (pitch * 180) / Math.PI;
    const start = Math.floor((pDeg - 40) / 10) * 10;
    for (let a = start; a <= pDeg + 40; a += 10) {
      if (a < -90 || a > 90) continue;
      const yy = (pDeg - a) * (Math.PI / 180) * pxPerRad;
      c.strokeStyle = a === 0 ? HOLO : HOLO_DIM;
      c.lineWidth = a === 0 ? 1.8 : 1.3;
      if (a === 0) {
        c.beginPath();
        c.moveTo(-250, yy);
        c.lineTo(-40, yy);
        c.moveTo(40, yy);
        c.lineTo(250, yy);
        c.stroke();
        continue;
      }
      c.setLineDash(a < 0 ? [8, 6] : []);
      const tick = a > 0 ? 8 : -8;
      c.beginPath();
      c.moveTo(-130, yy + tick);
      c.lineTo(-130, yy);
      c.lineTo(-60, yy);
      c.moveTo(60, yy);
      c.lineTo(130, yy);
      c.lineTo(130, yy + tick);
      c.stroke();
      c.setLineDash([]);
      this.text(String(Math.abs(a)), -150, yy, 11, 'center', HOLO_DIM);
      this.text(String(Math.abs(a)), 150, yy, 11, 'center', HOLO_DIM);
    }
    c.restore();
    // bank indicator arc
    c.save();
    c.translate(this.w / 2, this.h / 2);
    c.strokeStyle = HOLO_DIM;
    c.lineWidth = 1.2;
    const R = Math.min(this.h * 0.22, 220);
    c.beginPath();
    c.arc(0, 0, R, Math.PI * 0.5 - 0.8, Math.PI * 0.5 + 0.8);
    c.stroke();
    for (const deg of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) {
      const a = Math.PI / 2 + (deg * Math.PI) / 180;
      const len = deg % 30 === 0 ? 10 : 6;
      c.beginPath();
      c.moveTo(Math.cos(a) * R, Math.sin(a) * R);
      c.lineTo(Math.cos(a) * (R + len), Math.sin(a) * (R + len));
      c.stroke();
    }
    const ba = Math.PI / 2 + clamp(bank, -0.9, 0.9);
    c.fillStyle = HOLO;
    c.beginPath();
    c.moveTo(Math.cos(ba) * (R - 2), Math.sin(ba) * (R - 2));
    c.lineTo(Math.cos(ba - 0.025) * (R - 14), Math.sin(ba - 0.025) * (R - 14));
    c.lineTo(Math.cos(ba + 0.025) * (R - 14), Math.sin(ba + 0.025) * (R - 14));
    c.fill();
    c.restore();
  }

  private drawHeading(fwd: THREE.Vector3) {
    const c = this.ctx;
    const hdg = ((Math.atan2(fwd.x, -fwd.z) * 180) / Math.PI + 360) % 360;
    const cx = this.w / 2;
    const y = 46;
    const width = 420;
    const ppd = 4.2;
    c.save();
    c.beginPath();
    c.rect(cx - width / 2, y - 25, width, 50);
    c.clip();
    c.strokeStyle = HOLO_DIM;
    c.lineWidth = 1.2;
    const start = Math.floor((hdg - 55) / 5) * 5;
    for (let a = start; a <= hdg + 55; a += 5) {
      const x = cx + (a - hdg) * ppd;
      const major = ((a % 30) + 30) % 30 === 0;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x, y - (major ? 10 : 5));
      c.stroke();
      if (major) {
        const v = ((a % 360) + 360) % 360;
        const lab = v === 0 ? 'N' : v === 90 ? 'E' : v === 180 ? 'S' : v === 270 ? 'W' : String(v / 10).padStart(2, '0');
        this.text(lab, x, y - 18, 11, 'center', HOLO_DIM);
      }
    }
    c.restore();
    c.strokeStyle = HOLO;
    c.strokeRect(cx - 24, y + 4, 48, 20);
    this.text(String(Math.round(hdg)).padStart(3, '0'), cx, y + 14, 13, 'center');
    c.beginPath();
    c.moveTo(cx, y + 4);
    c.lineTo(cx - 5, y - 1);
    c.lineTo(cx + 5, y - 1);
    c.closePath();
    c.fill();
  }

  private drawSpeedAlt(d: HudData) {
    const f = d.player.flight;
    const cy = this.h / 2;
    const lx = this.w / 2 - Math.min(this.w * 0.28, 360);
    const rx = this.w / 2 + Math.min(this.w * 0.28, 360);
    // speed tape
    this.tape(lx, cy, f.speed * 3.6, 20, 100, false);
    this.text('KM/H', lx - 34, cy - 118, 10, 'center', HOLO_DIM);
    this.text(`THR ${Math.round(f.throttle * 100)}%${f.boosting ? '  BOOST' : ''}${f.airbrake ? '  BRK' : ''}`, lx - 60, cy + 120, 11, 'left', f.boosting ? AMBER : HOLO_DIM);
    this.text(`G ${f.gForce.toFixed(1)}`, lx - 60, cy + 138, 12, 'left', Math.abs(f.gForce) > 7 ? AMBER : HOLO);
    // altitude tape
    this.tape(rx, cy, f.position.y, 100, 500, true);
    this.text('ALT M', rx + 34, cy - 118, 10, 'center', HOLO_DIM);
    this.text(`R ${Math.max(0, Math.round(d.agl))}`, rx + 60, cy + 120, 12, 'right', d.agl < 150 ? AMBER : HOLO);
    const vs = f.velocity.y;
    this.text(`VS ${vs >= 0 ? '+' : ''}${Math.round(vs)}`, rx + 60, cy + 138, 11, 'right', HOLO_DIM);
  }

  private tape(x: number, cy: number, value: number, minor: number, major: number, right: boolean) {
    const c = this.ctx;
    const height = 200;
    const ppu = 70 / major;
    c.save();
    c.beginPath();
    c.rect(x - 60, cy - height / 2, 120, height);
    c.clip();
    c.strokeStyle = HOLO_DIM;
    c.lineWidth = 1.2;
    const start = Math.floor((value - height / 2 / ppu) / minor) * minor;
    for (let v = start; v <= value + height / 2 / ppu; v += minor) {
      const y = cy - (v - value) * ppu;
      const isMajor = Math.abs(v % major) < 1e-6;
      const dir = right ? 1 : -1;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + dir * (isMajor ? 12 : 6), y);
      c.stroke();
      if (isMajor) this.text(String(Math.round(v)), x + dir * 18, y, 10, right ? 'left' : 'right', HOLO_DIM);
    }
    c.restore();
    c.strokeStyle = HOLO;
    c.lineWidth = 1.6;
    const bx = right ? x + 2 : x - 66;
    c.fillStyle = 'rgba(0,20,16,0.55)';
    c.fillRect(bx, cy - 12, 64, 24);
    c.strokeRect(bx, cy - 12, 64, 24);
    this.text(String(Math.round(value)), bx + 32, cy, 14, 'center');
  }

  private drawTargets(d: HudData, cam: THREE.PerspectiveCamera) {
    const c = this.ctx;
    const pp = d.player.position;
    for (const e of d.enemies) {
      if (!e.alive) continue;
      const dist = e.position.distanceTo(pp);
      const s = this.project(e.position, cam);
      const sel = e === d.target;
      const onScreen = s.front && s.x > 0 && s.x < this.w && s.y > 0 && s.y < this.h;
      c.strokeStyle = sel ? RED : 'rgba(255,90,70,0.8)';
      c.lineWidth = sel ? 2 : 1.4;
      if (onScreen) {
        const size = clamp(2400 / dist, 7, 22) + (sel ? 6 : 0);
        if (sel) {
          // corner brackets
          const k = size * 0.45;
          c.beginPath();
          for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            c.moveTo(s.x + sx * size, s.y + sy * size - sy * k);
            c.lineTo(s.x + sx * size, s.y + sy * size);
            c.lineTo(s.x + sx * size - sx * k, s.y + sy * size);
          }
          c.stroke();
          this.text(e.name, s.x + size + 6, s.y - size + 4, 10, 'left', RED);
          this.text(`${(dist / 1000).toFixed(2)} KM`, s.x + size + 6, s.y - size + 18, 10, 'left', RED);
          const hp = e.hull / e.maxHull;
          c.fillStyle = 'rgba(255,74,61,0.25)';
          c.fillRect(s.x - size, s.y + size + 5, size * 2, 3);
          c.fillStyle = RED;
          c.fillRect(s.x - size, s.y + size + 5, size * 2 * hp, 3);
          if (e.shield > 0) {
            c.fillStyle = '#5fc8ff';
            c.fillRect(s.x - size, s.y + size + 10, size * 2 * (e.shield / e.maxShield), 2);
          }
          // lock circle
          if (d.lockProgress > 0) {
            const r = d.locked ? size + 8 : size + 8 + (1 - d.lockProgress) * 60;
            c.strokeStyle = d.locked ? RED : AMBER;
            c.lineWidth = d.locked ? 2.4 : 1.4;
            c.beginPath();
            if (d.locked) {
              c.moveTo(s.x, s.y - r);
              c.lineTo(s.x + r, s.y);
              c.lineTo(s.x, s.y + r);
              c.lineTo(s.x - r, s.y);
              c.closePath();
            } else c.arc(s.x, s.y, r, 0, Math.PI * 2);
            c.stroke();
            if (d.locked && Math.floor(this.time * 4) % 2 === 0) this.text('LOCK', s.x, s.y + r + 12, 11, 'center', RED);
          }
        } else {
          c.beginPath();
          c.moveTo(s.x, s.y - size);
          c.lineTo(s.x + size, s.y);
          c.lineTo(s.x, s.y + size);
          c.lineTo(s.x - size, s.y);
          c.closePath();
          c.stroke();
          if (dist < 5000) this.text(`${(dist / 1000).toFixed(1)}`, s.x + size + 4, s.y, 9, 'left', 'rgba(255,90,70,0.8)');
        }
      } else if (sel || dist < 3000) {
        this.edgeArrow(s.x, s.y, sel ? RED : 'rgba(255,90,70,0.6)', sel ? `${(dist / 1000).toFixed(1)}` : '', sel ? 14 : 9);
      }
    }
    // lead pipper
    if (d.lead && d.target) {
      const s = this.project(d.lead, cam);
      if (s.front) {
        c.strokeStyle = HOLO;
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(s.x, s.y, 9, 0, Math.PI * 2);
        c.stroke();
        c.beginPath();
        c.arc(s.x, s.y, 1.8, 0, Math.PI * 2);
        c.fill();
      }
    }
  }

  private edgeArrow(x: number, y: number, color: string, label: string, size: number) {
    const c = this.ctx;
    const cx = this.w / 2, cy = this.h / 2;
    const ang = Math.atan2(y - cy, x - cx);
    const mx = this.w / 2 - 50, my = this.h / 2 - 50;
    const t = Math.min(mx / Math.abs(Math.cos(ang) || 1e-6), my / Math.abs(Math.sin(ang) || 1e-6));
    const ex = cx + Math.cos(ang) * t, ey = cy + Math.sin(ang) * t;
    c.save();
    c.translate(ex, ey);
    c.rotate(ang);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(size, 0);
    c.lineTo(-size * 0.6, -size * 0.7);
    c.lineTo(-size * 0.2, 0);
    c.lineTo(-size * 0.6, size * 0.7);
    c.closePath();
    c.fill();
    c.restore();
    if (label) this.text(label, ex - Math.cos(ang) * 26, ey - Math.sin(ang) * 26, 10, 'center', color);
  }

  private drawMissileWarnings(d: HudData, cam: THREE.PerspectiveCamera) {
    for (const m of d.missiles) {
      if (m.target !== d.player || m.decoy || m.lost) continue;
      const s = this.project(m.pos, cam);
      const onScreen = s.front && s.x > 0 && s.x < this.w && s.y > 0 && s.y < this.h;
      if (onScreen) {
        const c = this.ctx;
        c.strokeStyle = AMBER;
        c.lineWidth = 1.6;
        c.beginPath();
        c.arc(s.x, s.y, 8, 0, Math.PI * 2);
        c.stroke();
        this.text('M', s.x, s.y, 9, 'center', AMBER);
      } else {
        this.edgeArrow(s.x, s.y, AMBER, 'MSL', 13);
      }
    }
  }

  private bar(x: number, y: number, w: number, v: number, color: string, label: string, valueText: string) {
    const c = this.ctx;
    this.text(label, x, y - 9, 10, 'left', HOLO_DIM);
    this.text(valueText, x + w, y - 9, 10, 'right', color);
    c.fillStyle = 'rgba(110,255,210,0.1)';
    c.fillRect(x, y, w, 6);
    c.fillStyle = color;
    c.fillRect(x, y, w * clamp(v, 0, 1), 6);
    c.strokeStyle = HOLO_DIM;
    c.lineWidth = 1;
    c.strokeRect(x, y, w, 6);
  }

  private drawStatus(d: HudData) {
    const p = d.player;
    const x = 28;
    const y = this.h - 150;
    const hullFrac = p.hull / p.maxHull;
    this.bar(x, y, 200, hullFrac, hullFrac < 0.3 ? RED : HOLO, 'CASCO', `${Math.round(p.hull)}`);
    this.bar(x, y + 32, 200, p.shield / p.maxShield, '#5fc8ff', 'ESCUDO', `${Math.round(p.shield)}`);
    this.bar(x, y + 64, 200, d.boostEnergy, AMBER, 'BOOST', `${Math.round(d.boostEnergy * 100)}`);
    if (d.mode === 'combat' || true) {
      const wx = 28;
      const wy = this.h - 210;
      const inf = d.infiniteAmmo;
      this.text(`CANHÃO ${inf ? '∞' : p.ammo}`, wx, wy - 18, 12, 'left', p.overheated ? RED : HOLO);
      const c = this.ctx;
      c.fillStyle = 'rgba(110,255,210,0.1)';
      c.fillRect(wx + 130, wy - 22, 70, 8);
      c.fillStyle = p.overheated ? RED : p.heat > 0.7 ? AMBER : HOLO;
      c.fillRect(wx + 130, wy - 22, 70 * p.heat, 8);
      this.text(`MÍSSEIS ${inf ? '∞' : p.missiles}   FLARES ${inf ? '∞' : p.flares}`, wx, wy, 12, 'left', HOLO);
    }
  }

  private drawRadar(d: HudData) {
    const c = this.ctx;
    const R = 92;
    const x = this.w - R - 30;
    const y = this.h - R - 30;
    c.save();
    c.fillStyle = 'rgba(0,18,14,0.55)';
    c.beginPath();
    c.arc(x, y, R, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = HOLO_DIM;
    c.lineWidth = 1;
    c.stroke();
    c.beginPath();
    c.arc(x, y, R / 2, 0, Math.PI * 2);
    c.moveTo(x - R, y);
    c.lineTo(x + R, y);
    c.moveTo(x, y - R);
    c.lineTo(x, y + R);
    c.stroke();
    // sweep
    const sweep = (this.time * 2.2) % (Math.PI * 2);
    const grd = c.createConicGradient(sweep - Math.PI / 2, x, y);
    grd.addColorStop(0, 'rgba(110,255,210,0.28)');
    grd.addColorStop(0.12, 'rgba(110,255,210,0)');
    grd.addColorStop(1, 'rgba(110,255,210,0)');
    c.fillStyle = grd;
    c.beginPath();
    c.arc(x, y, R, 0, Math.PI * 2);
    c.fill();
    c.restore();
    // own heading-up frame
    const f = d.player.flight.forward(_f);
    const hdg = Math.atan2(f.x, -f.z);
    const cosH = Math.cos(hdg), sinH = Math.sin(hdg);
    const toRadar = (p: THREE.Vector3) => {
      const dx = p.x - d.player.position.x;
      const dz = p.z - d.player.position.z;
      // rotate so that forward is up
      const rx = dx * cosH + dz * sinH;
      const rz = -dx * sinH + dz * cosH;
      return { x: (rx / d.radarRange) * R, y: (rz / d.radarRange) * R, alt: p.y - d.player.position.y };
    };
    for (const e of d.enemies) {
      if (!e.alive) continue;
      const r = toRadar(e.position);
      let rx = r.x, ry = r.y;
      const len = Math.hypot(rx, ry);
      const out = len > R - 4;
      if (out) {
        rx = (rx / len) * (R - 4);
        ry = (ry / len) * (R - 4);
      }
      c.fillStyle = e === d.target ? '#ff7766' : RED;
      c.beginPath();
      if (out) c.arc(x + rx, y + ry, 2.5, 0, Math.PI * 2);
      else {
        // triangle oriented by enemy heading relative to ours
        const ef = e.flight.forward(_v);
        const eh = Math.atan2(ef.x, -ef.z) - hdg;
        c.save();
        c.translate(x + rx, y + ry);
        c.rotate(eh);
        c.moveTo(0, -5);
        c.lineTo(3.5, 4);
        c.lineTo(-3.5, 4);
        c.closePath();
        c.restore();
      }
      c.fill();
      if (!out && Math.abs(r.alt) > 150) this.text(r.alt > 0 ? '+' : '-', x + rx + 7, y + ry, 9, 'left', RED);
    }
    for (const m of d.missiles) {
      const r = toRadar(m.pos);
      if (Math.hypot(r.x, r.y) > R) continue;
      c.fillStyle = m.owner === d.player ? HOLO : AMBER;
      c.fillRect(x + r.x - 1.5, y + r.y - 1.5, 3, 3);
    }
    // player
    c.fillStyle = HOLO;
    c.beginPath();
    c.moveTo(x, y - 6);
    c.lineTo(x + 4, y + 4);
    c.lineTo(x - 4, y + 4);
    c.closePath();
    c.fill();
    this.text(`${d.radarRange / 1000} KM`, x - R + 4, y - R + 6, 10, 'left', HOLO_DIM);
  }

  private drawTopInfo(d: HudData) {
    if (d.mode === 'combat') {
      this.text(`ONDA ${d.wave}`, 28, 36, 14);
      this.text(`HOSTIS ${d.enemiesLeft}`, 28, 56, 12, 'left', d.enemiesLeft > 0 ? RED : HOLO_DIM);
      this.text(`PONTOS ${d.score}`, this.w - 28, 36, 14, 'right');
      this.text(`ABATES ${d.kills}`, this.w - 28, 56, 12, 'right', HOLO_DIM);
    } else {
      this.text('VOO LIVRE', 28, 36, 14);
    }
    this.text(`${Math.round(d.fps)} FPS`, this.w - 28, 76, 9, 'right', 'rgba(110,255,210,0.3)');
    let y = 100;
    for (const k of this.kill) {
      const a = clamp(4 - k.t, 0, 1);
      this.text(k.text, this.w - 28, y, 11, 'right', `rgba(110,255,210,${a})`);
      y += 16;
    }
  }

  private drawWarnings(d: HudData) {
    const blink = Math.floor(this.time * 3) % 2 === 0;
    const cx = this.w / 2;
    let y = this.h / 2 + 150;
    const warn = (s: string, color: string) => {
      if (!blink) {
        y += 26;
        return;
      }
      const c = this.ctx;
      c.font = '700 18px Orbitron, monospace';
      const w = c.measureText(s).width + 24;
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.strokeRect(cx - w / 2, y - 13, w, 26);
      this.text(s, cx, y, 18, 'center', color);
      y += 34;
    };
    if (d.timeToImpact < 4.5) warn('PULL UP', RED);
    if (d.player.incomingMissiles > 0) warn('MISSILE', RED);
    if (d.player.overheated) warn('SUPERAQUECIDO', AMBER);
    if (d.player.hull / d.player.maxHull < 0.3) warn('CASCO CRÍTICO', RED);
    else if (d.player.shield <= 0 && d.player.maxShield > 0) warn('SEM ESCUDO', AMBER);
    if (d.player.flight.speed < d.player.flight.params.minSpeed * 0.9) warn('STALL', AMBER);
  }

  private drawMessages(dt: number) {
    let y = this.h * 0.22;
    for (const m of this.msgs) {
      m.t += dt;
      const a = clamp(Math.min(m.t * 4, (m.dur - m.t) * 2), 0, 1);
      if (a <= 0) continue;
      const c = this.ctx;
      c.globalAlpha = a;
      this.text(m.text, this.w / 2, y, 26, 'center', m.color);
      if (m.sub) this.text(m.sub, this.w / 2, y + 28, 13, 'center', HOLO_DIM, 'Rajdhani');
      c.globalAlpha = 1;
      y += m.sub ? 64 : 40;
    }
    this.msgs = this.msgs.filter((m) => m.t < m.dur);
    for (const k of this.kill) k.t += dt;
    this.kill = this.kill.filter((k) => k.t < 4);
  }

  /** Cheap lens flare: ghosts along the sun→center axis. */
  private drawFlare(d: HudData) {
    const s = d.sunScreen;
    if (!s || s.vis <= 0.01) return;
    const c = this.ctx;
    const cx = this.w / 2, cy = this.h / 2;
    const dx = cx - s.x, dy = cy - s.y;
    const edge = clamp(1 - Math.hypot(dx, dy) / (this.w * 0.75), 0, 1);
    const k = s.vis * edge;
    if (k <= 0.01) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    const ghosts: [number, number, string][] = [
      [0.5, 40, '255,200,140'], [0.85, 18, '140,220,255'], [1.15, 60, '120,160,255'],
      [1.45, 26, '255,170,120'], [1.8, 90, '120,255,200'],
    ];
    for (const [t, r, col] of ghosts) {
      const gx = s.x + dx * t, gy = s.y + dy * t;
      const g = c.createRadialGradient(gx, gy, 0, gx, gy, r);
      g.addColorStop(0, `rgba(${col},${0.12 * k})`);
      g.addColorStop(0.7, `rgba(${col},${0.06 * k})`);
      g.addColorStop(1, `rgba(${col},0)`);
      c.fillStyle = g;
      c.beginPath();
      c.arc(gx, gy, r, 0, Math.PI * 2);
      c.fill();
    }
    // streak
    const g = c.createLinearGradient(s.x - 300, s.y, s.x + 300, s.y);
    g.addColorStop(0, 'rgba(255,230,200,0)');
    g.addColorStop(0.5, `rgba(255,230,200,${0.25 * k})`);
    g.addColorStop(1, 'rgba(255,230,200,0)');
    c.fillStyle = g;
    c.fillRect(s.x - 300, s.y - 1.5, 600, 3);
    c.restore();
  }
}
