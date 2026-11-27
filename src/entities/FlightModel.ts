import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math';

export interface FlightParams {
  minSpeed: number;
  maxSpeed: number;
  boostSpeed: number;
  accel: number;
  boostAccel: number;
  pitchRate: number;
  rollRate: number;
  yawRate: number;
  response: number; // angular velocity responsiveness (1/s)
  grip: number; // how fast velocity aligns with the nose (1/s)
}

export const SERAPH_PARAMS: FlightParams = {
  minSpeed: 60, maxSpeed: 380, boostSpeed: 560, accel: 55, boostAccel: 140,
  pitchRate: 1.6, rollRate: 3.3, yawRate: 0.55, response: 5.5, grip: 3.2,
};

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const G = 9.81;

/**
 * Arcade-sim hybrid flight model:
 * - angular rates with inertia (critically damped toward stick input)
 * - energy: climbing bleeds speed, diving gains it, hard turns induce drag
 * - velocity vector lags the nose (slip) proportional to grip
 * - low-speed lift loss (mush/sink)
 */
export class FlightModel {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly velocity = new THREE.Vector3();
  readonly angVel = new THREE.Vector3(); // local: x pitch, y yaw, z roll
  private velDir = new THREE.Vector3(0, 0, -1);
  speed = 200;
  throttle = 0.55;
  boosting = false;
  airbrake = false;
  gForce = 1;
  sink = 0;
  agility = 1;
  speedFactor = 1;
  /** Angle of attack proxy (nose vs. velocity) in radians. */
  aoa = 0;

  constructor(public params: FlightParams) {}

  reset(pos: THREE.Vector3, yaw: number, speed: number) {
    this.position.copy(pos);
    this.quaternion.setFromEuler(new THREE.Euler(0, yaw, 0, 'YXZ'));
    this.angVel.set(0, 0, 0);
    this.speed = speed;
    this.forward(this.velDir);
    this.velocity.copy(this.velDir).multiplyScalar(speed);
    this.sink = 0;
  }

  forward(out: THREE.Vector3) {
    return out.set(0, 0, -1).applyQuaternion(this.quaternion);
  }
  up(out: THREE.Vector3) {
    return out.set(0, 1, 0).applyQuaternion(this.quaternion);
  }
  right(out: THREE.Vector3) {
    return out.set(1, 0, 0).applyQuaternion(this.quaternion);
  }

  update(dt: number, pitch: number, roll: number, yaw: number) {
    const p = this.params;
    // Control authority: reduced at very low speed and slightly at extreme speed.
    const authority = clamp((this.speed - 25) / (p.minSpeed * 1.6), 0.2, 1) * (this.speed > p.maxSpeed * 1.05 ? 0.82 : 1);
    const ag = this.agility * authority;
    const tx = pitch * p.pitchRate * ag;
    const ty = -yaw * p.yawRate * ag;
    const tz = -roll * p.rollRate * ag;
    const resp = p.response * (0.7 + this.agility * 0.3);
    this.angVel.x = damp(this.angVel.x, tx, resp, dt);
    this.angVel.y = damp(this.angVel.y, ty, resp, dt);
    this.angVel.z = damp(this.angVel.z, tz, resp * 1.3, dt);

    // Integrate orientation in local space.
    const w = this.angVel;
    const ang = w.length() * dt;
    if (ang > 1e-7) {
      _v.copy(w).normalize();
      _q.setFromAxisAngle(_v, ang);
      this.quaternion.multiply(_q).normalize();
    }

    const fwd = this.forward(new THREE.Vector3());

    // Speed / energy model.
    const target = this.boosting ? p.boostSpeed : lerp(p.minSpeed, p.maxSpeed, this.throttle);
    this.speed += -fwd.y * G * 1.1 * dt; // gravity along path
    const turnDrag = Math.abs(w.x) * this.speed * 0.06 + Math.abs(w.y) * this.speed * 0.05;
    this.speed -= turnDrag * dt;
    if (this.speed < target) {
      this.speed += (this.boosting ? p.boostAccel : p.accel) * dt;
      if (this.speed > target) this.speed = target;
    } else {
      const drag = (this.speed - target) * 0.35 + (this.airbrake ? 95 : 0) + 4;
      this.speed = Math.max(target, this.speed - drag * dt);
    }
    if (this.airbrake && this.speed > p.minSpeed * 0.8) this.speed -= 60 * dt;
    this.speed = clamp(this.speed, 0, p.boostSpeed * 1.15);
    this.speedFactor = this.speed / p.maxSpeed;

    // Velocity vector lags behind the nose.
    const grip = p.grip * clamp(this.speed / p.minSpeed, 0.3, 1.4);
    this.velDir.lerp(fwd, 1 - Math.exp(-grip * dt)).normalize();
    this.aoa = this.velDir.angleTo(fwd);

    // Low-speed lift loss → sink.
    const stall = p.minSpeed * 0.95;
    const lift = clamp(this.speed / stall, 0, 1);
    const upY = this.up(_v).y;
    this.sink = damp(this.sink, (1 - lift * Math.max(0.25, Math.abs(upY))) * 40, 1.2, dt);

    this.velocity.copy(this.velDir).multiplyScalar(this.speed);
    this.velocity.y -= this.sink;
    this.position.addScaledVector(this.velocity, dt);

    // Approximate G load (felt by the pilot along local up).
    // Inertial dampers: the arcade turn rates would produce ~40 G; the pilot feels ~18%.
    const gTurn = ((this.speed * w.x) / G) * 0.18;
    this.gForce = damp(this.gForce, gTurn + upY, 4, dt);
  }
}
