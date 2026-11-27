import * as THREE from 'three';
import { Terrain, CHUNK } from './Terrain';
import { Atmosphere } from './Atmosphere';
import { Water } from './Water';
import { Clouds } from './Clouds';
import type { QualityProfile } from '../core/Settings';

type RebaseListener = (dx: number, dz: number) => void;

/** Aggregates all environment systems and handles the floating origin. */
export class World {
  readonly terrain: Terrain;
  readonly atmosphere: Atmosphere;
  readonly water: Water;
  readonly clouds: Clouds;
  private listeners: RebaseListener[] = [];
  readonly viewDist: number;

  constructor(readonly scene: THREE.Scene, renderer: THREE.WebGLRenderer, readonly seed: number, q: QualityProfile, shadows: boolean) {
    this.viewDist = (q.viewChunks - 0.6) * CHUNK;
    this.atmosphere = new Atmosphere(scene, renderer, seed, this.viewDist, shadows);
    this.terrain = new Terrain(seed, q.viewChunks, q.treeDensity, q.lodScale, shadows);
    scene.add(this.terrain.group);
    this.water = new Water(
      scene.background as THREE.Texture, this.terrain.detail, this.atmosphere.sunDir,
      this.atmosphere.tod.sunColor, this.terrain.origin,
    );
    scene.add(this.water.mesh);
    this.clouds = new Clouds(q.clouds, this.atmosphere.sunDir, this.atmosphere.tod.sunColor, this.atmosphere.fogColor);
    scene.add(this.clouds.mesh);
  }

  onRebase(fn: RebaseListener) {
    this.listeners.push(fn);
  }

  heightAt(x: number, z: number) {
    return this.terrain.heightAt(x, z);
  }

  surfaceAt(x: number, z: number) {
    return this.terrain.surfaceAt(x, z);
  }

  /** Call every frame with the focus (player) position. May rebase the origin. */
  update(dt: number, focus: THREE.Vector3, camPos: THREE.Vector3) {
    // floating origin: keep the player within one chunk of the scene origin
    if (Math.abs(focus.x) > CHUNK * 1.5 || Math.abs(focus.z) > CHUNK * 1.5) {
      const dx = Math.round(focus.x / CHUNK) * CHUNK;
      const dz = Math.round(focus.z / CHUNK) * CHUNK;
      this.terrain.rebase(dx, dz);
      this.clouds.rebase(dx, dz);
      for (const l of this.listeners) l(dx, dz);
    }
    this.terrain.update(focus);
    this.atmosphere.update(focus);
    this.water.update(dt, camPos);
    this.atmosphere.updateCamera(camPos);
    this.clouds.update(camPos);
  }
}
