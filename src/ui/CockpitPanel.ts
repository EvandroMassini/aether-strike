import * as THREE from 'three';
import type { HudData } from './HUD';
import { clamp } from '../core/math';

const W = 512;
const H = 384;
const G = '#6effd2';
const GD = 'rgba(110,255,210,0.4)';
const AMB = '#ffc23d';
const RED = '#ff4a3d';
const BLUE = '#5fc8ff';
const BG = '#020d0b';

interface Screen {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tex: THREE.CanvasTexture;
}

function makeScreen(w = W, h = H): Screen {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return { canvas, ctx, tex };
}

const _f = new THREE.Vector3();
const _u = new THREE.Vector3();
const _r = new THREE.Vector3();
const _v = new THREE.Vector3();

/**
 * Physical instrument panel in the cockpit: three live multi-function displays
 * (systems/weapons, tactical radar/target, navigation/attitude) and an annunciator strip.
 */
export class CockpitPanel {
  readonly group = new THREE.Group();
  private sys = makeScreen();
  private tac = makeScreen();
  private nav = makeScreen();
  private ann = makeScreen(512, 64);
  private timer = 0;
  private time = 0;

  constructor() {
    const g = this.group;
    const dark = new THREE.MeshStandardMaterial({ color: 0x0c1014, metalness: 0.35, roughness: 0.75 });
    const bezel = new THREE.MeshStandardMaterial({ color: 0x181d23, metalness: 0.5, roughness: 0.55 });
    const screenMat = (s: Screen) =>
      new THREE.MeshBasicMaterial({ map: s.tex, color: new THREE.Color(1.35, 1.35, 1.35), fog: false, toneMapped: false });

    // Dashboard body (tilted toward the pilot, top edge ~17° below the line of sight)
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.5, 0.08), dark);
    dash.position.set(0, -0.56, -0.8);
    dash.rotation.x = -0.5;
    g.add(dash);
    // Glareshield
    const glare = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.035, 0.12), bezel);
    glare.position.set(0, -0.285, -0.9);
    g.add(glare);

    // MFDs: [screen, x, y, z, yaw]
    const mfdW = 0.3, mfdH = 0.225;
    const layout: [Screen, number, number, number, number][] = [
      [this.sys, -0.38, -0.415, -0.7, 0.3],
      [this.tac, 0, -0.435, -0.75, 0],
      [this.nav, 0.38, -0.415, -0.7, -0.3],
    ];
    for (const [s, x, y, z, yaw] of layout) {
      const holder = new THREE.Group();
      holder.position.set(x, y, z);
      holder.rotation.set(-0.5, yaw, 0, 'YXZ');
      const frame = new THREE.Mesh(new THREE.BoxGeometry(mfdW + 0.05, mfdH + 0.05, 0.025), bezel);
      frame.position.z = -0.014;
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(mfdW, mfdH), screenMat(s));
      holder.add(frame, screen);
      // bezel buttons
      for (let i = 0; i < 5; i++) {
        for (const side of [-1, 1]) {
          const b = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.01), bezel);
          b.position.set(side * (mfdW / 2 + 0.016), -mfdH / 2 + 0.03 + i * 0.052, 0.004);
          holder.add(b);
        }
      }
      g.add(holder);
    }
    // Annunciator strip above the center display
    const annHolder = new THREE.Group();
    annHolder.position.set(0, -0.305, -0.8);
    annHolder.rotation.x = -0.5;
    annHolder.add(new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.042), screenMat(this.ann)));
    g.add(annHolder);

    g.traverse((o) => {
      o.frustumCulled = false;
      (o as THREE.Mesh).renderOrder = 20;
    });
  }

  update(d: HudData, dt: number) {
    this.time += dt;
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1 / 15;
    this.drawSys(d);
    this.drawTac(d);
    this.drawNav(d);
    this.drawAnn(d);
    for (const s of [this.sys, this.tac, this.nav, this.ann]) s.tex.needsUpdate = true;
  }

  // ------------------------------------------------------------------ helpers
  private frame(ctx: CanvasRenderingContext2D, title: string, w = W, h = H) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, w, h);
    // scanlines
    ctx.fillStyle = 'rgba(110,255,210,0.025)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
    ctx.strokeStyle = GD;
    ctx.lineWidth = 2;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    if (title) {
      ctx.fillStyle = 'rgba(110,255,210,0.12)';
      ctx.fillRect(4, 4, w - 8, 34);
      this.txt(ctx, title, 16, 22, 20, 'left', G);
    }
  }

  private txt(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, size: number, align: CanvasTextAlign, color: string) {
    ctx.font = `700 ${size}px Orbitron, Rajdhani, monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(s, x, y);
  }

  private bar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, v: number, color: string, label: string, value: string) {
    this.txt(ctx, label, x, y, 16, 'left', GD);
    this.txt(ctx, value, x + w, y, 16, 'right', color);
    ctx.fillStyle = 'rgba(110,255,210,0.1)';
    ctx.fillRect(x, y + 12, w, 12);
    ctx.fillStyle = color;
    ctx.fillRect(x, y + 12, w * clamp(v, 0, 1), 12);
  }

  // ------------------------------------------------------------------ SYS
  private drawSys(d: HudData) {
    const { ctx } = this.sys;
    const p = d.player;
    this.frame(ctx, 'SYS · ARMAS');
    const hull = p.hull / p.maxHull;
    // ship silhouette (top view), colored by damage
    ctx.save();
    ctx.translate(100, 160);
    ctx.fillStyle = hull > 0.6 ? 'rgba(110,255,210,0.35)' : hull > 0.3 ? 'rgba(255,194,61,0.45)' : 'rgba(255,74,61,0.55)';
    ctx.strokeStyle = hull > 0.6 ? G : hull > 0.3 ? AMB : RED;
    ctx.lineWidth = 2;
    ctx.beginPath();
    const pts = [[0, -70], [12, -40], [16, 0], [70, 40], [68, 52], [20, 46], [18, 66], [-18, 66], [-20, 46], [-68, 52], [-70, 40], [-16, 0], [-12, -40]];
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (p.shield > 0) {
      ctx.strokeStyle = `rgba(95,200,255,${0.25 + 0.6 * (p.shield / p.maxShield)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 88, 90, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    this.bar(ctx, 210, 64, 280, hull, hull < 0.3 ? RED : G, 'CASCO', `${Math.round(p.hull)}`);
    this.bar(ctx, 210, 110, 280, p.shield / p.maxShield, BLUE, 'ESCUDO', `${Math.round(p.shield)}`);
    this.bar(ctx, 210, 156, 280, d.boostEnergy, AMB, 'BOOST', `${Math.round(d.boostEnergy * 100)}%`);
    this.bar(ctx, 210, 202, 280, p.heat, p.overheated ? RED : p.heat > 0.7 ? AMB : G, 'CALOR CANHÃO', p.overheated ? 'SOBREAQ.' : `${Math.round(p.heat * 100)}%`);
    // weapons
    const inf = d.infiniteAmmo;
    ctx.strokeStyle = GD;
    ctx.beginPath();
    ctx.moveTo(16, 262);
    ctx.lineTo(W - 16, 262);
    ctx.stroke();
    this.txt(ctx, 'CANHÃO', 20, 288, 18, 'left', GD);
    this.txt(ctx, inf ? '∞' : String(p.ammo), 200, 288, 22, 'left', p.ammo < 150 && !inf ? AMB : G);
    this.txt(ctx, 'FLARES', 300, 288, 18, 'left', GD);
    this.txt(ctx, inf ? '∞' : String(p.flares), 420, 288, 22, 'left', p.flares < 6 && !inf ? AMB : G);
    this.txt(ctx, 'MÍSSEIS', 20, 330, 18, 'left', GD);
    const n = inf ? p.maxMissiles : p.missiles;
    for (let i = 0; i < p.maxMissiles; i++) {
      ctx.fillStyle = i < n ? G : 'rgba(110,255,210,0.12)';
      ctx.fillRect(160 + i * 20, 318, 12, 26);
    }
    if (d.locked) this.txt(ctx, 'TRAVADO', W - 20, 22, 18, 'right', Math.floor(this.time * 4) % 2 ? RED : AMB);
  }

  // ------------------------------------------------------------------ TAC
  private drawTac(d: HudData) {
    const { ctx } = this.tac;
    this.frame(ctx, 'TAC · RADAR');
    this.txt(ctx, `${d.radarRange / 1000} KM`, W - 16, 22, 18, 'right', G);
    const p = d.player;
    const cx = 160, cy = 210, R = 150;
    ctx.strokeStyle = GD;
    ctx.lineWidth = 1.5;
    for (const k of [1, 0.66, 0.33]) {
      ctx.beginPath();
      ctx.arc(cx, cy, R * k, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();
    // sweep
    const sw = (this.time * 2.2) % (Math.PI * 2);
    ctx.strokeStyle = 'rgba(110,255,210,0.6)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sw - Math.PI / 2) * R, cy + Math.sin(sw - Math.PI / 2) * R);
    ctx.stroke();

    const f = p.flight.forward(_f);
    const hdg = Math.atan2(f.x, -f.z);
    const ch = Math.cos(hdg), sh = Math.sin(hdg);
    const toR = (pos: THREE.Vector3) => {
      const dx = pos.x - p.position.x, dz = pos.z - p.position.z;
      return { x: ((dx * ch + dz * sh) / d.radarRange) * R, y: ((-dx * sh + dz * ch) / d.radarRange) * R };
    };
    for (const e of d.enemies) {
      if (!e.alive) continue;
      let { x, y } = toR(e.position);
      const len = Math.hypot(x, y);
      if (len > R - 6) {
        x = (x / len) * (R - 6);
        y = (y / len) * (R - 6);
      }
      ctx.fillStyle = e === d.target ? '#ff8a7a' : RED;
      ctx.save();
      ctx.translate(cx + x, cy + y);
      const ef = e.flight.forward(_v);
      ctx.rotate(Math.atan2(ef.x, -ef.z) - hdg);
      ctx.beginPath();
      ctx.moveTo(0, -9); ctx.lineTo(7, 7); ctx.lineTo(-7, 7);
      ctx.closePath();
      ctx.fill();
      if (e === d.target) {
        ctx.strokeStyle = RED;
        ctx.strokeRect(-12, -12, 24, 24);
      }
      ctx.restore();
    }
    for (const m of d.missiles) {
      const { x, y } = toR(m.pos);
      if (Math.hypot(x, y) > R) continue;
      ctx.fillStyle = m.owner === p ? G : AMB;
      ctx.fillRect(cx + x - 3, cy + y - 3, 6, 6);
    }
    ctx.fillStyle = G;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 10); ctx.lineTo(cx + 7, cy + 8); ctx.lineTo(cx - 7, cy + 8);
    ctx.closePath();
    ctx.fill();

    // target block
    const tx = 330;
    const t = d.target;
    if (t && t.alive) {
      const dist = t.position.distanceTo(p.position);
      const closure = -_v.copy(t.velocity).sub(p.velocity).dot(_r.copy(t.position).sub(p.position).normalize());
      this.txt(ctx, 'ALVO', tx, 70, 16, 'left', GD);
      this.txt(ctx, t.name, tx, 98, 24, 'left', RED);
      this.txt(ctx, `${(dist / 1000).toFixed(2)} KM`, tx, 132, 22, 'left', G);
      this.txt(ctx, `VC ${Math.round(closure * 3.6)}`, tx, 162, 18, 'left', GD);
      this.txt(ctx, `ALT ${Math.round(t.position.y)}`, tx, 190, 18, 'left', GD);
      ctx.fillStyle = 'rgba(255,74,61,0.2)';
      ctx.fillRect(tx, 214, 160, 10);
      ctx.fillStyle = RED;
      ctx.fillRect(tx, 214, 160 * (t.hull / t.maxHull), 10);
      ctx.fillStyle = BLUE;
      ctx.fillRect(tx, 228, 160 * (t.shield / Math.max(1, t.maxShield)), 6);
      const lk = d.locked ? 'TRAVADO' : d.lockProgress > 0 ? `TRAVANDO ${Math.round(d.lockProgress * 100)}%` : 'SEM TRAVA';
      this.txt(ctx, lk, tx, 262, 18, 'left', d.locked ? RED : d.lockProgress > 0 ? AMB : GD);
    } else {
      this.txt(ctx, 'SEM ALVO', tx, 98, 22, 'left', GD);
    }
    if (d.mode === 'combat') {
      this.txt(ctx, `ONDA ${d.wave}`, tx, 310, 18, 'left', G);
      this.txt(ctx, `HOSTIS ${d.enemiesLeft}`, tx, 340, 18, 'left', d.enemiesLeft ? RED : GD);
    }
  }

  // ------------------------------------------------------------------ NAV
  private drawNav(d: HudData) {
    const { ctx } = this.nav;
    this.frame(ctx, 'NAV · ADI');
    const f = d.player.flight;
    f.forward(_f);
    f.up(_u);
    f.right(_r);
    const pitch = Math.asin(clamp(_f.y, -1, 1));
    const bank = Math.atan2(-_r.y, _u.y);
    // attitude indicator
    const cx = 130, cy = 205, R = 110;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-bank);
    const ppd = 3.2; // px per degree
    const off = (pitch * 180) / Math.PI * ppd;
    ctx.fillStyle = '#0d4a6e';
    ctx.fillRect(-300, -600 + off, 600, 600);
    ctx.fillStyle = '#5a3a1c';
    ctx.fillRect(-300, off, 600, 600);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-300, off);
    ctx.lineTo(300, off);
    ctx.stroke();
    ctx.lineWidth = 1.5;
    for (let a = -60; a <= 60; a += 10) {
      if (a === 0) continue;
      const y = off - a * ppd;
      const w = a % 20 === 0 ? 40 : 20;
      ctx.beginPath();
      ctx.moveTo(-w, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = G;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    // fixed aircraft symbol
    ctx.strokeStyle = AMB;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx - 55, cy); ctx.lineTo(cx - 18, cy); ctx.lineTo(cx - 8, cy + 10);
    ctx.moveTo(cx + 55, cy); ctx.lineTo(cx + 18, cy); ctx.lineTo(cx + 8, cy + 10);
    ctx.stroke();
    ctx.fillStyle = AMB;
    ctx.fillRect(cx - 3, cy - 3, 6, 6);

    // numeric readouts
    const x = 270;
    const hdg = ((Math.atan2(_f.x, -_f.z) * 180) / Math.PI + 360) % 360;
    const rows: [string, string, string][] = [
      ['VEL', `${Math.round(f.speed * 3.6)}`, f.boosting ? AMB : G],
      ['ALT', `${Math.round(f.position.y)}`, G],
      ['R.ALT', `${Math.max(0, Math.round(d.agl))}`, d.agl < 150 ? AMB : G],
      ['V/S', `${f.velocity.y >= 0 ? '+' : ''}${Math.round(f.velocity.y)}`, G],
      ['RUMO', String(Math.round(hdg)).padStart(3, '0'), G],
      ['G', f.gForce.toFixed(1), Math.abs(f.gForce) > 7 ? AMB : G],
    ];
    rows.forEach(([k, v, c], i) => {
      const y = 66 + i * 40;
      this.txt(ctx, k, x, y, 16, 'left', GD);
      this.txt(ctx, v, W - 20, y, 24, 'right', c);
    });
    // throttle
    this.txt(ctx, 'ACEL', x, 320, 16, 'left', GD);
    ctx.fillStyle = 'rgba(110,255,210,0.1)';
    ctx.fillRect(x, 334, W - 20 - x, 14);
    ctx.fillStyle = f.boosting ? AMB : G;
    ctx.fillRect(x, 334, (W - 20 - x) * f.throttle, 14);
    this.txt(ctx, f.boosting ? 'BOOST' : `${Math.round(f.throttle * 100)}%`, W - 20, 320, 16, 'right', f.boosting ? AMB : G);
  }

  // ------------------------------------------------------------------ annunciators
  private drawAnn(d: HudData) {
    const { ctx } = this.ann;
    ctx.fillStyle = '#050607';
    ctx.fillRect(0, 0, 512, 64);
    const p = d.player;
    const blink = Math.floor(this.time * 3) % 2 === 0;
    const items: [string, boolean, string][] = [
      ['PULL UP', d.timeToImpact < 4.5, RED],
      ['MÍSSIL', p.incomingMissiles > 0, RED],
      ['CASCO', p.hull / p.maxHull < 0.3, RED],
      ['ESCUDO', p.shield <= 0, AMB],
      ['CALOR', p.overheated, AMB],
      ['ESTOL', p.flight.speed < p.flight.params.minSpeed * 0.9, AMB],
      ['TRAVA', d.locked, G],
    ];
    const w = 512 / items.length;
    items.forEach(([label, on, col], i) => {
      const x = i * w;
      ctx.fillStyle = on && (blink || col === G) ? col : '#141a1d';
      ctx.fillRect(x + 3, 6, w - 6, 52);
      ctx.font = '700 13px Orbitron, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = on && (blink || col === G) ? '#000' : '#3a4a48';
      ctx.fillText(label, x + w / 2, 32);
    });
  }
}
