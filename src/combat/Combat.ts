import * as THREE from 'three';
import type { Ship } from '../entities/Ship';
import type { World } from '../world/World';
import type { Effects } from '../fx/Effects';
import { segPointDistSq, rand, clamp } from '../core/math';

export const PLASMA_SPEED = 1500;
const PLASMA_LIFE = 1.7;
const MAX_BOLTS = 900;

interface Bolt {
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  owner: Ship;
  damage: number;
}

export interface Decoy {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  owner: Ship;
}

export interface Missile {
  mesh: THREE.Group;
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  maxSpeed: number;
  turnRate: number;
  target: Ship | null;
  decoy: Decoy | null;
  owner: Ship;
  life: number;
  age: number;
  damage: number;
  trailTimer: number;
  lost: boolean;
}

export interface CombatEvents {
  onHit?(victim: Ship, attacker: Ship, shieldHit: boolean, pos: THREE.Vector3): void;
  onKill?(victim: Ship, attacker: Ship | null): void;
  onMissileLaunch?(m: Missile): void;
  onMissileExplode?(pos: THREE.Vector3): void;
  onFlare?(ship: Ship): void;
  onGunFire?(ship: Ship, pos: THREE.Vector3): void;
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const Z = new THREE.Vector3(0, 0, 1);
const PLAYER_BOLT = new THREE.Color(0.8, 5, 7);
const ENEMY_BOLT = new THREE.Color(8, 1.6, 0.5);

/** Owns all projectiles, missiles and decoys; resolves hits. */
export class Combat {
  private bolts: Bolt[] = [];
  private boltMesh: THREE.InstancedMesh;
  readonly missiles: Missile[] = [];
  readonly decoys: Decoy[] = [];
  ships: Ship[] = [];
  time = 0;
  private missileGeo: THREE.BufferGeometry;
  private missileMat: THREE.MeshStandardMaterial;
  private missileGlow: THREE.SpriteMaterial;

  constructor(private scene: THREE.Scene, private world: World, private fx: Effects, public events: CombatEvents = {}) {
    const g = new THREE.CapsuleGeometry(1.1, 26, 2, 8);
    g.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    this.boltMesh = new THREE.InstancedMesh(g, mat, MAX_BOLTS);
    this.boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.boltMesh.setColorAt(0, PLAYER_BOLT);
    this.boltMesh.count = 0;
    this.boltMesh.frustumCulled = false;
    this.boltMesh.renderOrder = 9;
    scene.add(this.boltMesh);

    const body = new THREE.CylinderGeometry(0.18, 0.18, 3.2, 8);
    body.rotateX(Math.PI / 2);
    this.missileGeo = body;
    this.missileMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, metalness: 0.7, roughness: 0.4 });
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const grd = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.3, 'rgba(255,200,120,0.6)');
    grd.addColorStop(1, 'rgba(255,120,40,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, 64, 64);
    this.missileGlow = new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(c), color: new THREE.Color(6, 3.5, 1.5),
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
  }

  rebase(dx: number, dz: number) {
    for (const b of this.bolts) {
      b.pos.x -= dx; b.pos.z -= dz;
      b.prev.x -= dx; b.prev.z -= dz;
    }
    for (const m of this.missiles) {
      m.pos.x -= dx; m.pos.z -= dz;
    }
    for (const d of this.decoys) {
      d.pos.x -= dx; d.pos.z -= dz;
    }
  }

  /** Fire the cannon. `aimDir` is the (possibly assisted) direction. Returns false if it couldn't fire. */
  fireGun(ship: Ship, aimDir: THREE.Vector3, damage: number, interval: number, spread = 0): boolean {
    if (ship.gunCooldown > 0 || ship.overheated) return false;
    if (!ship.infiniteAmmo && ship.ammo <= 0) return false;
    ship.gunCooldown = interval;
    if (!ship.infiniteAmmo) ship.ammo--;
    ship.heat += ship.team === 'player' ? 0.028 : 0.02;
    if (ship.heat >= 1) {
      ship.heat = 1;
      ship.overheated = true;
    }
    const muzzles = ship.model.muzzles;
    const mz = muzzles[ship.gunSide++ % muzzles.length];
    const p = ship.localToWorld(mz, new THREE.Vector3());
    const dir = aimDir.clone();
    if (spread > 0) {
      dir.x += rand(-spread, spread);
      dir.y += rand(-spread, spread);
      dir.z += rand(-spread, spread);
      dir.normalize();
    }
    const vel = dir.multiplyScalar(PLASMA_SPEED).add(ship.velocity);
    if (this.bolts.length < MAX_BOLTS) {
      this.bolts.push({ pos: p.clone(), prev: p.clone(), vel, life: PLASMA_LIFE, owner: ship, damage });
    }
    this.fx.muzzle(p, ship.velocity, ship.team === 'player' ? PLAYER_BOLT : ENEMY_BOLT);
    this.events.onGunFire?.(ship, p);
    return true;
  }

  launchMissile(ship: Ship, target: Ship | null, opts: { maxSpeed: number; turnRate: number; damage: number }): Missile | null {
    if (ship.missileCooldown > 0) return null;
    if (!ship.infiniteAmmo && ship.missiles <= 0) return null;
    ship.missileCooldown = ship.team === 'player' ? 0.6 : 3;
    if (!ship.infiniteAmmo) ship.missiles--;
    const side = ship.missiles % 2 === 0 ? 1 : -1;
    const pos = ship.localToWorld(new THREE.Vector3(side * 2.2, -0.9, 0), new THREE.Vector3());
    const dir = ship.flight.forward(new THREE.Vector3());
    const mesh = new THREE.Group();
    const body = new THREE.Mesh(this.missileGeo, this.missileMat);
    const glow = new THREE.Sprite(this.missileGlow);
    glow.scale.setScalar(9);
    glow.position.z = 1.9;
    mesh.add(body, glow);
    this.scene.add(mesh);
    const m: Missile = {
      mesh, pos, dir, speed: ship.flight.speed, maxSpeed: opts.maxSpeed, turnRate: opts.turnRate,
      target, decoy: null, owner: ship, life: 9, age: 0, damage: opts.damage, trailTimer: 0, lost: !target,
    };
    this.missiles.push(m);
    this.events.onMissileLaunch?.(m);
    return m;
  }

  dropFlares(ship: Ship): boolean {
    if (ship.flareCooldown > 0) return false;
    if (!ship.infiniteAmmo && ship.flares <= 0) return false;
    ship.flareCooldown = 0.9;
    if (!ship.infiniteAmmo) ship.flares--;
    const up = ship.flight.up(new THREE.Vector3());
    const right = ship.flight.right(new THREE.Vector3());
    const newDecoys: Decoy[] = [];
    for (let i = 0; i < 6; i++) {
      const side = i % 2 === 0 ? 1 : -1;
      const v = ship.velocity.clone().multiplyScalar(0.55)
        .addScaledVector(right, side * rand(25, 45))
        .addScaledVector(up, rand(-30, 5));
      const d: Decoy = { pos: ship.position.clone(), vel: v, life: rand(2.6, 3.4), owner: ship };
      this.decoys.push(d);
      newDecoys.push(d);
    }
    // Each missile homing on this ship may be seduced by a flare.
    for (const m of this.missiles) {
      if (m.target === ship && !m.decoy) {
        const range = m.pos.distanceTo(ship.position);
        const angleOk = range > 120; // too close: seeker already locked
        const chance = ship.team === 'player' ? 0.85 : ship.flareSkill;
        if (angleOk && Math.random() < chance) m.decoy = newDecoys[Math.floor(Math.random() * newDecoys.length)];
      }
    }
    this.events.onFlare?.(ship);
    return true;
  }

  private explodeMissile(m: Missile, hit: Ship | null) {
    this.fx.explosion(m.pos, _a.copy(m.dir).multiplyScalar(m.speed * 0.2), 0.45);
    this.events.onMissileExplode?.(m.pos);
    // direct hit + splash
    for (const s of this.ships) {
      if (!s.alive || s === m.owner) continue;
      const d = s.position.distanceTo(m.pos);
      let dmg = 0;
      if (s === hit) dmg = m.damage;
      else if (d < 40) dmg = m.damage * 0.5 * (1 - d / 40);
      if (dmg > 0 && s.team !== m.owner.team) this.damage(s, m.owner, dmg, m.pos);
    }
    m.life = 0;
  }

  private damage(victim: Ship, attacker: Ship, amount: number, pos: THREE.Vector3) {
    const r = victim.applyDamage(amount, this.time);
    this.events.onHit?.(victim, attacker, r.shieldHit, pos);
    if (r.killed) this.events.onKill?.(victim, attacker);
  }

  update(dt: number) {
    this.time += dt;
    const terrain = this.world.terrain;

    // ---- Plasma bolts ----
    let n = 0;
    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      b.life -= dt;
      b.prev.copy(b.pos);
      b.pos.addScaledVector(b.vel, dt);
      let dead = b.life <= 0;
      if (!dead) {
        for (const s of this.ships) {
          if (!s.alive || s.team === b.owner.team) continue;
          // generous enemy hitbox (player shots), tighter player hitbox (enemy shots)
          const r = s.radius * (s.team === 'enemy' ? 1.3 : 0.75);
          // quick reject
          if (Math.abs(s.position.x - b.pos.x) > 200 || Math.abs(s.position.z - b.pos.z) > 200) continue;
          if (segPointDistSq(b.prev, b.pos, s.position) < r * r) {
            const shieldUp = s.shield > 0;
            if (shieldUp) this.fx.shieldHit(b.pos);
            else this.fx.impact(b.pos, null, b.owner.team === 'player' ? PLAYER_BOLT : ENEMY_BOLT, false);
            this.damage(s, b.owner, b.damage, b.pos);
            dead = true;
            break;
          }
        }
      }
      if (!dead && b.pos.y < 3000) {
        const h = terrain.surfaceAt(b.pos.x, b.pos.z);
        if (b.pos.y < h) {
          b.pos.y = h + 0.5;
          this.fx.impact(b.pos, _a.set(0, 1, 0), b.owner.team === 'player' ? PLAYER_BOLT : ENEMY_BOLT, true);
          dead = true;
        }
      }
      if (!dead) {
        this.bolts[n++] = b;
      }
    }
    this.bolts.length = n;

    // render bolts
    for (let i = 0; i < n; i++) {
      const b = this.bolts[i];
      _b.copy(b.vel).normalize();
      _q.setFromUnitVectors(Z, _b);
      _m.compose(b.pos, _q, _a.set(1, 1, 1));
      this.boltMesh.setMatrixAt(i, _m);
      this.boltMesh.setColorAt(i, b.owner.team === 'player' ? PLAYER_BOLT : ENEMY_BOLT);
    }
    this.boltMesh.count = n;
    this.boltMesh.instanceMatrix.needsUpdate = true;
    if (this.boltMesh.instanceColor) this.boltMesh.instanceColor.needsUpdate = true;

    // ---- Decoys ----
    for (let i = this.decoys.length - 1; i >= 0; i--) {
      const d = this.decoys[i];
      d.life -= dt;
      d.vel.multiplyScalar(Math.exp(-1.2 * dt));
      d.vel.y -= 12 * dt;
      d.pos.addScaledVector(d.vel, dt);
      this.fx.flareParticle(d.pos);
      if (d.life <= 0) {
        this.decoys.splice(i, 1);
        for (const m of this.missiles) if (m.decoy === d) {
          m.decoy = null;
          m.lost = true;
        }
      }
    }

    // ---- Missiles ----
    for (const s of this.ships) {
      s.incomingMissiles = 0;
      s.closestMissileDist = Infinity;
    }
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      m.age += dt;
      m.life -= dt;
      m.speed = Math.min(m.maxSpeed, m.speed + 320 * dt);
      const tgt = m.decoy ? m.decoy.pos : m.target && m.target.alive && !m.lost ? m.target.position : null;
      if (m.target && !m.target.alive) m.lost = true;
      if (tgt && m.age > 0.25) {
        const tv = m.decoy ? m.decoy.vel : m.target!.velocity;
        const dist = m.pos.distanceTo(tgt);
        const tti = clamp(dist / Math.max(m.speed, 1), 0, 3);
        _a.copy(tgt).addScaledVector(tv, tti * 0.85).sub(m.pos).normalize();
        const angle = m.dir.angleTo(_a);
        // seeker gimbal limit: target behind the missile → lost
        if (angle > 1.6 && !m.decoy) m.lost = true;
        const maxTurn = m.turnRate * dt;
        if (angle > 1e-4) {
          const t = Math.min(1, maxTurn / angle);
          m.dir.lerp(_a, t).normalize();
        }
        if (m.target && !m.decoy && !m.lost) {
          m.target.incomingMissiles++;
          m.target.closestMissileDist = Math.min(m.target.closestMissileDist, dist);
        }
        if (dist < 14) {
          if (m.decoy) {
            this.fx.explosion(m.pos, _b.set(0, 0, 0), 0.35);
            this.events.onMissileExplode?.(m.pos);
            m.life = 0;
          } else this.explodeMissile(m, m.target);
        }
      }
      if (m.life > 0) {
        const step = m.speed * dt;
        m.pos.addScaledVector(m.dir, step);
        // proximity check vs any enemy ship (not just target)
        for (const s of this.ships) {
          if (!s.alive || s.team === m.owner.team) continue;
          if (s.position.distanceToSquared(m.pos) < 100) {
            this.explodeMissile(m, s);
            break;
          }
        }
      }
      if (m.life > 0 && m.pos.y < terrain.surfaceAt(m.pos.x, m.pos.z)) {
        this.explodeMissile(m, null);
      }
      if (m.life <= 0) {
        if (m.age > 8.9) {
          // self destruct at end of life
          this.fx.explosion(m.pos, _b.set(0, 0, 0), 0.25);
        }
        this.scene.remove(m.mesh);
        this.missiles.splice(i, 1);
        continue;
      }
      m.mesh.position.copy(m.pos);
      m.mesh.quaternion.setFromUnitVectors(Z, _b.copy(m.dir).negate());
      m.trailTimer -= dt;
      if (m.trailTimer <= 0) {
        m.trailTimer = 0.016;
        this.fx.missileTrail(_a.copy(m.pos).addScaledVector(m.dir, -2), _b.copy(m.dir).multiplyScalar(m.speed));
      }
    }
  }

  clear() {
    this.bolts.length = 0;
    this.boltMesh.count = 0;
    for (const m of this.missiles) this.scene.remove(m.mesh);
    this.missiles.length = 0;
    this.decoys.length = 0;
  }
}
