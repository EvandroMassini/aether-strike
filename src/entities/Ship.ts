import * as THREE from 'three';
import { FlightModel, type FlightParams } from './FlightModel';
import { buildShip, type ShipMesh, type ShipStyle } from './ShipModel';
import { Trail } from '../fx/Trail';

export type Team = 'player' | 'enemy';

export interface ShipStats {
  hull: number;
  shield: number;
  shieldRegen: number; // per second
  ammo: number;
  missiles: number;
  flares: number;
}

let nextId = 1;
const _v = new THREE.Vector3();

/** Common state for every aircraft (player and AI). */
export class Ship {
  readonly id = nextId++;
  readonly flight: FlightModel;
  readonly model: ShipMesh;
  hull: number;
  shield: number;
  readonly maxHull: number;
  readonly maxShield: number;
  shieldRegen: number;
  shieldDelay = 0;
  alive = true;
  ammo: number;
  missiles: number;
  flares: number;
  readonly maxAmmo: number;
  readonly maxMissiles: number;
  readonly maxFlares: number;
  gunCooldown = 0;
  gunSide = 0;
  heat = 0;
  overheated = false;
  missileCooldown = 0;
  flareCooldown = 0;
  /** missiles currently homing on this ship (updated by the missile system) */
  incomingMissiles = 0;
  closestMissileDist = Infinity;
  lastHitTime = -100;
  readonly vaporTrails: Trail[] = [];
  readonly engineTrail: Trail;
  infiniteAmmo = false;
  /** probability that flares decoy an incoming missile (enemy AI skill) */
  flareSkill = 0.5;
  damageTaken = 1;
  /** fraction of max hull — used for smoke */
  get damageLevel() {
    return 1 - this.hull / this.maxHull;
  }

  constructor(
    readonly scene: THREE.Scene,
    readonly style: ShipStyle,
    readonly team: Team,
    params: FlightParams,
    stats: ShipStats,
    readonly name: string,
  ) {
    this.flight = new FlightModel({ ...params });
    this.model = buildShip(style);
    this.maxHull = this.hull = stats.hull;
    this.maxShield = this.shield = stats.shield;
    this.shieldRegen = stats.shieldRegen;
    this.maxAmmo = this.ammo = stats.ammo;
    this.maxMissiles = this.missiles = stats.missiles;
    this.maxFlares = this.flares = stats.flares;
    scene.add(this.model.root);
    const vapor = new THREE.Color(0.9, 0.93, 1.0);
    for (let i = 0; i < 2; i++) {
      const t = new Trail(40, 0.35, vapor, false, 0.03);
      scene.add(t.mesh);
      this.vaporTrails.push(t);
    }
    const glow = team === 'player' ? new THREE.Color(0.1, 0.5, 0.6) : new THREE.Color(0.9, 0.2, 0.08);
    this.engineTrail = new Trail(70, team === 'player' ? 0.6 : 1.1, glow, true, 0.05);
    this.engineTrail.intensity = 1;
    scene.add(this.engineTrail.mesh);
  }

  get position() {
    return this.flight.position;
  }
  get velocity() {
    return this.flight.velocity;
  }
  get radius() {
    return this.model.radius;
  }

  localToWorld(local: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(local).applyQuaternion(this.flight.quaternion).add(this.flight.position);
  }

  /** Returns true if this hit killed the ship. */
  applyDamage(amount: number, time: number): { shieldHit: boolean; killed: boolean } {
    if (!this.alive) return { shieldHit: false, killed: false };
    amount *= this.damageTaken;
    this.lastHitTime = time;
    this.shieldDelay = this.team === 'player' ? 5 : 4;
    let shieldHit = false;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, amount);
      this.shield -= absorbed;
      amount -= absorbed;
      shieldHit = true;
    }
    this.hull -= amount;
    if (this.hull <= 0) {
      this.hull = 0;
      this.alive = false;
      return { shieldHit, killed: true };
    }
    return { shieldHit, killed: false };
  }

  updateTimers(dt: number) {
    this.gunCooldown -= dt;
    this.missileCooldown -= dt;
    this.flareCooldown -= dt;
    this.heat = Math.max(0, this.heat - dt * (this.overheated ? 0.32 : 0.42));
    if (this.overheated && this.heat < 0.35) this.overheated = false;
    if (this.shieldDelay > 0) this.shieldDelay -= dt;
    else this.shield = Math.min(this.maxShield, this.shield + this.shieldRegen * dt);
  }

  /** Sync mesh + trails with the simulation. */
  syncVisual(dt: number, time: number, camPos: THREE.Vector3) {
    const root = this.model.root;
    root.position.copy(this.flight.position);
    root.quaternion.copy(this.flight.quaternion);
    this.model.setThrottle(this.flight.throttle, this.flight.boosting, time);
    // vapor trails at high G or high speed in humid low altitude
    const g = Math.abs(this.flight.gForce);
    const on = this.alive && (g > 4.2 || (this.flight.boosting && this.flight.speed > 480));
    for (let i = 0; i < this.vaporTrails.length; i++) {
      const t = this.vaporTrails[i];
      t.intensity = on ? 1 : 0;
      this.localToWorld(this.model.wingtips[i], _v);
      t.update(dt, _v, camPos, 1.2);
    }
    this.localToWorld(this.model.nozzles[0], _v);
    if (this.model.nozzles.length > 1) {
      const b = this.localToWorld(this.model.nozzles[1], new THREE.Vector3());
      _v.add(b).multiplyScalar(0.5);
    }
    this.engineTrail.intensity = this.alive && this.team === 'enemy' ? 1 : 0;
    this.engineTrail.update(dt, _v, camPos, 2.5);
  }

  rebase(dx: number, dz: number) {
    this.flight.position.x -= dx;
    this.flight.position.z -= dz;
    for (const t of this.vaporTrails) t.rebase(dx, dz);
    this.engineTrail.rebase(dx, dz);
  }

  dispose() {
    this.scene.remove(this.model.root);
    for (const t of this.vaporTrails) this.scene.remove(t.mesh);
    this.scene.remove(this.engineTrail.mesh);
  }
}
