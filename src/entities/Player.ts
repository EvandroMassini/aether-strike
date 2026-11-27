import * as THREE from 'three';
import { Ship } from './Ship';
import { SERAPH_PARAMS } from './FlightModel';
import type { ControlState } from '../core/Input';
import type { Combat } from '../combat/Combat';
import { PLASMA_SPEED } from '../combat/Combat';
import type { World } from '../world/World';
import { clamp, interceptTime, DEG } from '../core/math';

export const LOCK_CONE = 18 * DEG;
export const LOCK_RANGE = 4800;
export const LOCK_TIME = 1.1;

const _a = new THREE.Vector3();

export class Player extends Ship {
  boostEnergy = 1;
  target: Ship | null = null;
  lockProgress = 0;
  locked = false;
  lead: THREE.Vector3 | null = null;
  aimAssist = true;
  private losTimer = 0;
  private targetLos = true;

  constructor(scene: THREE.Scene, infinite: boolean) {
    super(scene, 'seraph', 'player', SERAPH_PARAMS, {
      hull: 100, shield: 100, shieldRegen: 6, ammo: 1500, missiles: 16, flares: 30,
    }, 'SERAPH');
    this.infiniteAmmo = infinite;
  }

  respawn(pos: THREE.Vector3, yaw: number) {
    this.flight.reset(pos, yaw, 230);
    this.flight.throttle = 0.6;
    this.hull = this.maxHull;
    this.shield = this.maxShield;
    this.ammo = this.maxAmmo;
    this.missiles = this.maxMissiles;
    this.flares = this.maxFlares;
    this.heat = 0;
    this.overheated = false;
    this.boostEnergy = 1;
    this.alive = true;
    this.target = null;
    this.lockProgress = 0;
    this.locked = false;
    this.model.root.visible = true;
    for (const t of this.vaporTrails) t.reset();
    this.engineTrail.reset();
  }

  /** Choose the next target, preferring those closest to the nose. */
  cycleTarget(enemies: Ship[]) {
    const fwd = this.flight.forward(new THREE.Vector3());
    const alive = enemies.filter((e) => e.alive);
    if (!alive.length) {
      this.target = null;
      return;
    }
    const score = (e: Ship) => {
      const d = _a.copy(e.position).sub(this.position);
      const dist = d.length();
      return fwd.angleTo(d) * 2 + dist / 4000;
    };
    alive.sort((a, b) => score(a) - score(b));
    const idx = this.target ? alive.indexOf(this.target) : -1;
    this.target = alive[(idx + 1) % alive.length];
    this.lockProgress = 0;
    this.locked = false;
  }

  updateControl(dt: number, c: ControlState, combat: Combat, enemies: Ship[], world: World): { fired: boolean; missile: boolean; flare: boolean } {
    const f = this.flight;
    const out = { fired: false, missile: false, flare: false };
    if (!this.alive) return out;
    this.updateTimers(dt);

    // throttle
    if (c.throttleUp) f.throttle = clamp(f.throttle + dt * 0.6, 0, 1);
    if (c.throttleDown) f.throttle = clamp(f.throttle - dt * 0.6, 0, 1);
    // boost
    if (c.boost && this.boostEnergy > 0.02) {
      f.boosting = true;
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 0.25);
    } else {
      f.boosting = false;
      this.boostEnergy = Math.min(1, this.boostEnergy + dt * (c.boost ? 0.04 : 0.12));
    }
    f.airbrake = c.airbrake;
    f.update(dt, c.pitch, c.roll, c.yaw);

    // targeting
    if (this.target && !this.target.alive) {
      this.target = null;
      this.locked = false;
      this.lockProgress = 0;
    }
    if (c.cycleTarget) this.cycleTarget(enemies);
    if (!this.target && enemies.some((e) => e.alive)) {
      // auto-acquire nearest in the forward hemisphere
      const fwd = f.forward(new THREE.Vector3());
      let best: Ship | null = null;
      let bestD = 9000;
      for (const e of enemies) {
        if (!e.alive) continue;
        const d = _a.copy(e.position).sub(this.position);
        const dist = d.length();
        if (dist < bestD && fwd.dot(d.normalize()) > 0.2) {
          best = e;
          bestD = dist;
        }
      }
      this.target = best;
    }

    const fwd = f.forward(new THREE.Vector3());
    let aimDir = fwd.clone();
    this.lead = null;
    if (this.target) {
      const t = this.target;
      const rel = _a.copy(t.position).sub(this.position);
      const dist = rel.length();
      const off = fwd.angleTo(rel);
      // line of sight (throttled)
      this.losTimer -= dt;
      if (this.losTimer <= 0) {
        this.losTimer = 0.25;
        this.targetLos = world.terrain.raycast(this.position, rel.clone().normalize(), Math.min(dist, LOCK_RANGE), 50) < 0;
      }
      if (dist < LOCK_RANGE && off < LOCK_CONE && this.targetLos) {
        this.lockProgress = Math.min(1, this.lockProgress + dt / LOCK_TIME);
      } else {
        this.lockProgress = Math.max(0, this.lockProgress - dt * 1.5);
      }
      this.locked = this.lockProgress >= 1;

      // lead computing sight
      if (dist < 3000) {
        const relVel = t.velocity.clone().sub(this.velocity);
        const ti = interceptTime(rel.clone(), relVel, PLASMA_SPEED);
        if (ti > 0) {
          this.lead = t.position.clone().addScaledVector(relVel, ti);
          const leadDir = this.lead.clone().sub(this.position).normalize();
          const err = fwd.angleTo(leadDir);
          if (this.aimAssist && err < 4.5 * DEG) aimDir = fwd.clone().lerp(leadDir, 0.9).normalize();
        }
      }
    } else {
      this.lockProgress = 0;
      this.locked = false;
    }

    if (c.fire) out.fired = combat.fireGun(this, aimDir, 9, 1 / 14, 0.0015);
    if (c.missile) {
      const m = combat.launchMissile(this, this.locked ? this.target : null, { maxSpeed: 720, turnRate: 3.4, damage: 90 });
      out.missile = !!m;
    }
    if (c.flare) out.flare = combat.dropFlares(this);
    return out;
  }
}
