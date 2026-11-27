import * as THREE from 'three';
import type { Ship } from '../entities/Ship';
import type { World } from '../world/World';
import { Combat, PLASMA_SPEED } from '../combat/Combat';
import type { DifficultyProfile } from './Difficulty';
import { clamp, rand, randSign, interceptTime } from '../core/math';

export type AIState = 'patrol' | 'engage' | 'attack' | 'evade' | 'extend';

const _inv = new THREE.Quaternion();
const _l = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export interface AIWeapons {
  gunDamage: number;
  gunInterval: number;
  missiles: boolean;
  missileSpeed: number;
  missileTurn: number;
  missileDamage: number;
}

/**
 * Finite-state fighter AI with reaction-time-limited perception,
 * bank-to-turn steering, lead pursuit, terrain avoidance and threat evasion.
 */
export class EnemyAI {
  state: AIState = 'engage';
  private stateTime = 0;
  private decisionTimer = 0;
  private snapPos = new THREE.Vector3();
  private snapVel = new THREE.Vector3();
  private snapAge = 0;
  private desired = new THREE.Vector3(0, 0, -1);
  private breakDir = new THREE.Vector3();
  private jinkTimer = 0;
  private burstTimer = 0;
  private firing = false;
  private lockTime = 0;
  private stateDuration = 0;
  private aimJitter = new THREE.Vector3();
  private losClear = true;
  private reactedToMissile = false;
  private reactedToGun = false;
  private gunEvade = false;
  private evadeCooldown = 0;
  private boostEnergy = 1;
  /** debugging / HUD */
  terrainUrgency = 0;

  constructor(private me: Ship, private diff: DifficultyProfile, private weapons: AIWeapons) {
    this.decisionTimer = Math.random() * diff.reaction;
  }

  private setState(s: AIState, duration = 0) {
    this.state = s;
    this.stateTime = 0;
    this.stateDuration = duration;
  }

  update(dt: number, player: Ship, allies: Ship[], world: World, combat: Combat) {
    const me = this.me;
    const f = me.flight;
    const fwd = f.forward(new THREE.Vector3());
    this.stateTime += dt;
    this.snapAge += dt;

    // ---------- Perception & decisions (limited by reaction time) ----------
    this.decisionTimer -= dt;
    if (this.decisionTimer <= 0) {
      this.decisionTimer = this.diff.reaction * rand(0.8, 1.25);
      this.snapPos.copy(player.position);
      this.snapVel.copy(player.velocity);
      this.snapAge = 0;
      this.decide(player, fwd, world);
      // new aim error sample each decision
      this.aimJitter.randomDirection().multiplyScalar(Math.tan(this.diff.aimError) * rand(0.3, 1));
    }
    // extrapolated estimate of the player position
    const est = _a.copy(this.snapPos).addScaledVector(this.snapVel, this.snapAge);
    const rel = est.clone().sub(f.position);
    const dist = rel.length();
    const dirTo = rel.clone().divideScalar(Math.max(dist, 1));
    let throttle = 0.75;
    let boost = false;

    // ---------- Steering target per state ----------
    switch (this.state) {
      case 'patrol': {
        const center = est;
        const toC = _b.copy(center).sub(f.position);
        toC.y = 0;
        const tangent = new THREE.Vector3(-toC.z, 0, toC.x).normalize();
        this.desired.copy(tangent).addScaledVector(toC.normalize(), 0.4).normalize();
        throttle = 0.6;
        break;
      }
      case 'engage':
      case 'attack': {
        // lead pursuit
        const relVel = _b.copy(this.snapVel).sub(f.velocity.clone().multiplyScalar(0));
        let t = interceptTime(rel, relVel.sub(f.velocity), PLASMA_SPEED);
        if (t < 0 || t > 3) t = dist / PLASMA_SPEED;
        const lead = est.clone().addScaledVector(this.snapVel, t * this.diff.leadSkill);
        const toLead = lead.sub(f.position).normalize();
        this.desired.copy(this.state === 'attack' ? toLead : dirTo.clone().lerp(toLead, 0.5).normalize());
        const closing = -_b.copy(this.snapVel).sub(f.velocity).dot(dirTo);
        if (dist > 2500) {
          throttle = 1;
          boost = dist > 3500;
        } else if (this.state === 'attack') {
          // close to effective gun range (~450 m), then match speed
          if (dist > 900) {
            throttle = 1;
            boost = dist > 1000 && closing < 60;
          } else if (dist < 450 && closing > 20) throttle = 0.15;
          else throttle = clamp(0.5 + (dist - 450) / 600 - closing / 300, 0.2, 1);
        } else if (dist < 600 && closing > 40) throttle = 0.25;
        else throttle = clamp(0.55 + (dist - 800) / 2000, 0.4, 1);

        // fire control
        if (this.state === 'attack') {
          const aimDir = toLead.clone().add(this.aimJitter).normalize();
          const off = fwd.angleTo(toLead);
          const maxRange = 700 + this.diff.leadSkill * 600;
          const inCone = off < 0.06 + this.diff.aimError * 2 && dist < maxRange && this.losClear;
          this.burstTimer -= dt;
          if (this.burstTimer <= 0) {
            this.firing = !this.firing;
            this.burstTimer = this.firing ? rand(...this.diff.burst) : rand(...this.diff.pause);
          }
          if (inCone && this.firing) {
            // fire along the nose, nudged slightly toward the aim solution
            const shot = fwd.clone().lerp(aimDir, 0.6).normalize();
            combat.fireGun(me, shot, this.weapons.gunDamage, this.weapons.gunInterval, 0.004);
          }
          // missiles
          if (this.weapons.missiles && dist > 700 && dist < 3800 && off < 0.3 && this.losClear) {
            this.lockTime += dt;
            if (this.lockTime > 1.6 && Math.random() < this.diff.missileChance * dt * 4) {
              const m = combat.launchMissile(me, player, {
                maxSpeed: this.weapons.missileSpeed, turnRate: this.weapons.missileTurn, damage: this.weapons.missileDamage,
              });
              if (m) this.lockTime = 0;
            }
          } else this.lockTime = Math.max(0, this.lockTime - dt);
        }
        break;
      }
      case 'extend': {
        const away = fwd.clone().addScaledVector(dirTo, -0.6);
        away.y = Math.max(away.y, 0.12);
        this.desired.copy(away.normalize());
        throttle = 1;
        boost = this.stateTime < 2.5;
        break;
      }
      case 'evade': {
        this.jinkTimer -= dt;
        if (this.jinkTimer <= 0) {
          this.jinkTimer = rand(0.9, 1.8);
          this.pickBreak(dirTo);
        }
        this.desired.copy(this.breakDir);
        throttle = 1;
        boost = me.incomingMissiles > 0 || (!this.gunEvade && this.stateTime < 1.2);
        if (me.incomingMissiles > 0 && me.closestMissileDist < 1400) {
          if (Math.random() < this.diff.flareSkill * dt * 3) combat.dropFlares(me);
        }
        break;
      }
    }

    // ---------- Separation from allies ----------
    for (const o of allies) {
      if (o === me || !o.alive) continue;
      const d = _b.copy(f.position).sub(o.position);
      const dl = d.length();
      if (dl < 180 && dl > 0.1) this.desired.addScaledVector(d.divideScalar(dl), (1 - dl / 180) * 0.9);
    }
    this.desired.normalize();

    // ---------- Terrain avoidance (always on) ----------
    const clearance = this.diff.clearance;
    let urgency = 0;
    const agl = f.position.y - world.surfaceAt(f.position.x, f.position.z);
    if (agl < clearance) urgency = Math.max(urgency, 1 - agl / clearance);
    for (const t of [0.8, 1.8, 3.2]) {
      const p = _b.copy(f.position).addScaledVector(f.velocity, t);
      const h = world.surfaceAt(p.x, p.z);
      const need = h + clearance * (0.6 + t * 0.25);
      if (p.y < need) urgency = Math.max(urgency, clamp((need - p.y) / (clearance * 1.5), 0, 1) * (1.2 - t * 0.12));
    }
    this.terrainUrgency = urgency;
    if (urgency > 0) {
      const climb = fwd.clone();
      climb.y = 0;
      climb.normalize().multiplyScalar(0.6).add(UP).normalize();
      this.desired.lerp(climb, clamp(urgency * 1.3, 0, 1)).normalize();
      throttle = Math.max(throttle, 0.8);
    }
    // don't dive steeply near the ground
    if (agl < 600 && this.desired.y < -0.25) {
      this.desired.y = -0.25;
      this.desired.normalize();
    }
    // hard ceiling: stay in the fight
    if (f.position.y > 6000 && this.desired.y > 0) {
      this.desired.y *= 0.2;
      this.desired.normalize();
    }

    // ---------- Bank-to-turn controller ----------
    _inv.copy(f.quaternion).invert();
    _l.copy(this.desired).applyQuaternion(_inv);
    const ahead = -_l.z;
    const angle = Math.acos(clamp(ahead, -1, 1));
    let rollErr: number;
    let pitch: number;
    if (angle < 0.12) {
      // nearly on target: level wings gently, fine-tune with pitch/yaw
      const lu = _b.copy(UP).applyQuaternion(_inv);
      rollErr = Math.atan2(lu.x, lu.y) * 0.6;
      pitch = clamp(Math.atan2(_l.y, ahead) * 4, -1, 1);
    } else {
      rollErr = Math.atan2(_l.x, _l.y);
      // small downward corrections: push instead of rolling inverted
      if (_l.y < 0 && Math.abs(_l.x) < -_l.y * 0.5 && angle < 0.5) {
        rollErr = Math.atan2(_l.x, -_l.y) * 0.5;
        pitch = clamp(Math.atan2(_l.y, ahead) * 3, -0.6, 0);
      } else {
        const rollFactor = clamp(1.4 - Math.abs(rollErr), 0.15, 1);
        pitch = clamp(angle * 2.4, 0, 1) * rollFactor * (_l.y >= -0.05 || angle > 1.2 ? 1 : 0.4);
      }
    }
    const roll = clamp(rollErr * 2.4, -1, 1);
    const yaw = clamp(_l.x * 3, -1, 1);

    f.throttle = clamp(throttle, 0, 1);
    // AI boost is energy-limited like the player's (no infinite afterburner).
    if (boost && this.boostEnergy > 0.05) {
      this.boostEnergy = Math.max(0, this.boostEnergy - dt * 0.22);
    } else {
      boost = false;
      this.boostEnergy = Math.min(1, this.boostEnergy + dt * 0.08);
    }
    f.boosting = boost;
    f.update(dt, pitch, roll, yaw);
  }

  private pickBreak(threatDir: THREE.Vector3) {
    const side = new THREE.Vector3().crossVectors(threatDir, UP).normalize().multiplyScalar(randSign());
    side.addScaledVector(UP, rand(-0.5, 0.7)).addScaledVector(threatDir, -0.3);
    this.breakDir.copy(side.normalize());
  }

  private decide(player: Ship, fwd: THREE.Vector3, world: World) {
    const me = this.me;
    const rel = _b.copy(player.position).sub(me.position);
    const dist = rel.length();
    const dirTo = rel.clone().divideScalar(Math.max(dist, 1));
    const offNose = fwd.angleTo(dirTo);
    const playerFwd = player.flight.forward(new THREE.Vector3());
    const playerAimingAtMe = playerFwd.angleTo(dirTo.clone().negate()) < 0.22;
    const playerBehind = fwd.dot(dirTo) < -0.5;

    // line of sight (terrain occlusion)
    const hit = world.terrain.raycast(me.position, dirTo, Math.min(dist, 4000), 60);
    this.losClear = hit < 0;

    // Threat reactions
    if (me.incomingMissiles > 0 && this.state !== 'evade') {
      if (!this.reactedToMissile) {
        this.reactedToMissile = true;
        if (Math.random() < this.diff.evadeSkill + 0.15) {
          this.setState('evade', rand(2.5, 4));
          this.gunEvade = false;
          this.pickBreak(dirTo);
          return;
        }
      }
    }
    if (me.incomingMissiles === 0) this.reactedToMissile = false;
    // Gun threat: one reaction roll per threat episode, then a cooldown — gives the
    // player real firing windows instead of an enemy that breaks every 0.45 s.
    this.evadeCooldown -= this.diff.reaction;
    const gunThreat = playerBehind && playerAimingAtMe && dist < 1300;
    if (gunThreat && !this.reactedToGun && this.state !== 'evade' && this.evadeCooldown <= 0) {
      this.reactedToGun = true;
      if (Math.random() < this.diff.evadeSkill * 0.7) {
        this.setState('evade', rand(1.4, 2.4));
        this.gunEvade = true;
        this.evadeCooldown = rand(5, 9);
        this.pickBreak(dirTo);
        return;
      }
    }
    if (!gunThreat) this.reactedToGun = false;

    switch (this.state) {
      case 'patrol':
        if (dist < 9000) this.setState('engage');
        break;
      case 'engage':
        if (offNose < 0.45 && dist < 2200) this.setState('attack');
        break;
      case 'attack':
        if (dist < 200 || (this.stateTime > 16 && dist < 700)) this.setState('extend', rand(2.2, 3.8));
        else if (offNose > 1.2) this.setState('engage');
        break;
      case 'extend':
        if (this.stateTime > this.stateDuration || dist > 1800) this.setState('engage');
        break;
      case 'evade':
        if (this.stateTime > this.stateDuration && me.incomingMissiles === 0) this.setState(dist > 1500 ? 'engage' : 'extend', rand(1.5, 2.5));
        break;
    }
  }
}
