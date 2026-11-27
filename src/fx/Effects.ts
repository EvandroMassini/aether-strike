import * as THREE from 'three';
import { ParticleSystem } from './Particles';
import { rand } from '../core/math';

interface Flash {
  light: THREE.PointLight;
  t: number;
  dur: number;
  peak: number;
}

/** High-level visual effects built on the particle systems. */
export class Effects {
  readonly additive: ParticleSystem;
  readonly smoke: ParticleSystem;
  private flashes: Flash[] = [];
  private flashIdx = 0;
  /** camera shake impulses accumulate here (read by the camera rig). */
  shake = 0;

  constructor(scene: THREE.Scene, max: number, noise: THREE.Texture) {
    this.additive = new ParticleSystem(Math.floor(max * 0.55), true, noise);
    this.smoke = new ParticleSystem(Math.floor(max * 0.45), false, noise);
    this.additive.emitTarget = this.smoke;
    scene.add(this.smoke.points, this.additive.points);
    // fixed pool of lights (constant count → no shader recompiles)
    for (let i = 0; i < 4; i++) {
      const light = new THREE.PointLight(0xffaa55, 0, 600, 1.6);
      scene.add(light);
      this.flashes.push({ light, t: 1, dur: 1, peak: 0 });
    }
  }

  setViewport(h: number, fov: number) {
    this.additive.setViewport(h, fov);
    this.smoke.setViewport(h, fov);
  }

  rebase(dx: number, dz: number) {
    this.additive.rebase(dx, dz);
    this.smoke.rebase(dx, dz);
    for (const f of this.flashes) {
      f.light.position.x -= dx;
      f.light.position.z -= dz;
    }
  }

  flash(p: THREE.Vector3, color: THREE.Color, peak: number, dur: number) {
    const f = this.flashes[this.flashIdx++ % this.flashes.length];
    f.light.position.copy(p);
    f.light.color.copy(color);
    f.peak = peak;
    f.t = 0;
    f.dur = dur;
  }

  /** Big ship explosion. */
  explosion(p: THREE.Vector3, v: THREE.Vector3, scale = 1, camPos?: THREE.Vector3) {
    const a = this.additive, s = this.smoke;
    const vx = v.x * 0.4, vy = v.y * 0.4, vz = v.z * 0.4;
    a.spawn(p.x, p.y, p.z, vx, vy, vz, { life: 0.22, size0: 40 * scale, size1: 110 * scale, r: 12, g: 9, b: 6 });
    for (let i = 0; i < 26; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(rand(15, 70) * scale);
      a.spawn(p.x, p.y, p.z, vx + d.x, vy + d.y, vz + d.z, {
        life: rand(0.5, 1.2), size0: rand(8, 14) * scale, size1: rand(22, 38) * scale,
        r: rand(5, 8), g: rand(1.6, 3), b: 0.4, drag: 2.2,
      });
    }
    for (let i = 0; i < 22; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(rand(8, 35) * scale);
      s.spawn(p.x, p.y, p.z, vx + d.x, vy + d.y + 4, vz + d.z, {
        life: rand(2.5, 4.5), size0: rand(10, 18) * scale, size1: rand(40, 70) * scale,
        r: 0.05, g: 0.045, b: 0.04, alpha: 0.75, drag: 1.4, gravity: 3,
      });
    }
    for (let i = 0; i < 40; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(rand(80, 260));
      a.spawn(p.x, p.y, p.z, vx + d.x, vy + d.y, vz + d.z, {
        life: rand(0.4, 1.3), size0: 1.8, size1: 0.6, r: 9, g: 5, b: 1.6, drag: 1.2, gravity: -9.8,
      });
    }
    // burning debris with smoke trails
    for (let i = 0; i < 7; i++) {
      const d = new THREE.Vector3().randomDirection().multiplyScalar(rand(40, 120));
      d.y = Math.abs(d.y) * 0.8;
      a.spawn(p.x, p.y, p.z, vx + d.x, vy + d.y, vz + d.z, {
        life: rand(1.5, 3), size0: 3, size1: 1.5, r: 8, g: 3, b: 0.8, drag: 0.5, gravity: -14, emit: rand(0.8, 1.4) * scale,
      });
    }
    this.flash(p, new THREE.Color(1, 0.6, 0.3), 9000 * scale, 0.6);
    if (camPos) {
      const dist = camPos.distanceTo(p);
      this.shake += Math.max(0, 1.2 - dist / 900) * scale;
    }
  }

  /** Small impact sparks (plasma hitting hull or ground). */
  impact(p: THREE.Vector3, n: THREE.Vector3 | null, color: THREE.Color, ground: boolean) {
    const a = this.additive;
    a.spawn(p.x, p.y, p.z, 0, 0, 0, { life: 0.12, size0: 9, size1: 16, r: color.r * 3, g: color.g * 3, b: color.b * 3 });
    for (let i = 0; i < 8; i++) {
      const d = new THREE.Vector3().randomDirection();
      if (n && d.dot(n) < 0) d.reflect(n);
      d.multiplyScalar(rand(30, 110));
      a.spawn(p.x, p.y, p.z, d.x, d.y, d.z, { life: rand(0.2, 0.5), size0: 1.2, size1: 0.3, r: 8, g: 5, b: 2, drag: 2, gravity: -9.8 });
    }
    if (ground) {
      for (let i = 0; i < 4; i++) {
        this.smoke.spawn(p.x, p.y + 1, p.z, rand(-6, 6), rand(4, 12), rand(-6, 6), {
          life: rand(1.2, 2.2), size0: 4, size1: 16, r: 0.25, g: 0.22, b: 0.18, alpha: 0.5, drag: 1.5,
        });
      }
    }
  }

  /** Hit on shield: bluish flare. */
  shieldHit(p: THREE.Vector3) {
    this.additive.spawn(p.x, p.y, p.z, 0, 0, 0, { life: 0.18, size0: 6, size1: 22, r: 0.6, g: 2.5, b: 6 });
  }

  muzzle(p: THREE.Vector3, v: THREE.Vector3, color: THREE.Color) {
    this.additive.spawn(p.x, p.y, p.z, v.x, v.y, v.z, { life: 0.05, size0: 3.2, size1: 2, r: color.r * 2, g: color.g * 2, b: color.b * 2 });
  }

  missileTrail(p: THREE.Vector3, v: THREE.Vector3) {
    this.smoke.spawn(p.x, p.y, p.z, v.x * 0.03 + rand(-1.5, 1.5), v.y * 0.03 + rand(-1.5, 1.5), v.z * 0.03 + rand(-1.5, 1.5), {
      life: rand(3, 4.2), size0: 4, size1: 26, r: 0.62, g: 0.62, b: 0.64, alpha: 0.7, drag: 0.6, gravity: 0.8,
    });
    this.additive.spawn(p.x, p.y, p.z, 0, 0, 0, { life: 0.09, size0: 6, size1: 2, r: 9, g: 5.5, b: 2.5 });
  }

  flareParticle(p: THREE.Vector3) {
    this.additive.spawn(p.x, p.y, p.z, 0, 0, 0, { life: 0.1, size0: 9, size1: 4, r: 12, g: 9, b: 6 });
    this.smoke.spawn(p.x, p.y, p.z, 0, 1, 0, {
      life: rand(1.2, 2), size0: 2, size1: 8, r: 0.75, g: 0.75, b: 0.78, alpha: 0.35, drag: 1,
    });
  }

  /** Engine damage smoke for wounded ships. */
  damageSmoke(p: THREE.Vector3, severity: number) {
    if (Math.random() > severity) return;
    this.smoke.spawn(p.x, p.y, p.z, rand(-2, 2), rand(0, 3), rand(-2, 2), {
      life: rand(1.2, 2.2), size0: 3, size1: 14, r: 0.07, g: 0.065, b: 0.06, alpha: 0.6 * severity, drag: 1,
    });
    if (severity > 0.6 && Math.random() < 0.4) {
      this.additive.spawn(p.x, p.y, p.z, 0, 0, 0, { life: 0.15, size0: 3, size1: 1, r: 6, g: 2, b: 0.4 });
    }
  }

  update(dt: number) {
    this.additive.update(dt);
    this.smoke.update(dt);
    for (const f of this.flashes) {
      if (f.t < f.dur) {
        f.t += dt;
        const k = Math.max(0, 1 - f.t / f.dur);
        f.light.intensity = f.peak * k * k;
      } else f.light.intensity = 0;
    }
    this.shake *= Math.exp(-3 * dt);
  }
}
