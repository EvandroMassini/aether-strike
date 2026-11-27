import * as THREE from 'three';
import { TerrainGen } from './TerrainGen';
import type { ChunkRequest, ChunkResult } from './terrain.worker';
import { makeDetailTexture } from './textures';

export const CHUNK = 2048;

interface Chunk {
  cx: number;
  cz: number;
  lod: number;
  pendingLod: number;
  mesh: THREE.Mesh | null;
  trees: THREE.InstancedMesh | null;
  reqId: number;
}

/**
 * Infinite streaming terrain: chunk grid around the player, 4 LOD levels,
 * meshes built off the main thread by a worker pool.
 */
export class Terrain {
  readonly gen: TerrainGen;
  readonly group = new THREE.Group();
  /** World offset of scene origin (floating origin). */
  readonly origin = new THREE.Vector2(0, 0);
  private chunks = new Map<string, Chunk>();
  private workers: Worker[] = [];
  private busy: boolean[] = [];
  private queue: ChunkRequest[] = [];
  private pending = new Map<number, Chunk>();
  private nextId = 1;
  private material: THREE.MeshStandardMaterial;
  private treeGeo: THREE.BufferGeometry;
  private treeMat: THREE.MeshStandardMaterial;
  private uOrigin = { value: new THREE.Vector2() };
  private lastCx = 1e9;
  private lastCz = 1e9;
  readyCount = 0;
  private resPerLod: number[];
  readonly detail: THREE.DataTexture;

  constructor(
    public readonly seed: number,
    private viewChunks: number,
    private treeDensity: number,
    lodScale: number,
    private shadows: boolean,
  ) {
    this.gen = new TerrainGen(seed);
    const base = Math.round(128 * lodScale / 16) * 16;
    this.resPerLod = [Math.max(96, base), Math.max(48, base / 2), Math.max(24, base / 4), 16, 8];

    const n = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<ChunkResult>) => this.onResult(i, e.data);
      this.workers.push(w);
      this.busy.push(false);
    }

    const detail = (this.detail = makeDetailTexture(256, seed + 11));
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.0 });
    this.material.onBeforeCompile = (sh) => {
      sh.uniforms.uDetail = { value: detail };
      sh.uniforms.uOrigin = this.uOrigin;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;\nvarying vec3 vWNormal;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNormal = normal;',
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D uDetail; uniform vec2 uOrigin;
          varying vec3 vWorld; varying vec3 vWNormal;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          {
            vec2 wp = vWorld.xz + uOrigin;
            float distC = length(vWorld - cameraPosition);
            // triplanar-ish: on steep walls sample with height to show strata
            vec3 an = abs(normalize(vWNormal));
            vec4 d1 = texture2D(uDetail, wp * 0.0021);
            vec4 d2 = texture2D(uDetail, wp * 0.017);
            vec4 d3 = texture2D(uDetail, wp * 0.11);
            vec4 dw = texture2D(uDetail, vec2(wp.x + wp.y, vWorld.y * 3.0) * 0.004);
            float macro = d1.b * 0.6 + d1.r * 0.4;
            float fine = mix(d3.g, d2.r, smoothstep(60.0, 400.0, distC));
            float n = mix(fine, dw.a, smoothstep(0.55, 0.8, 1.0 - an.y));
            diffuseColor.rgb *= 0.78 + macro * 0.32;
            diffuseColor.rgb *= 0.85 + n * 0.3;
          }`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec2 wp = vWorld.xz + uOrigin;
            float distC = length(vWorld - cameraPosition);
            float fade = 1.0 - smoothstep(200.0, 1600.0, distC);
            vec2 e = vec2(1.0/256.0, 0.0);
            vec2 uv = wp * 0.019;
            float h0 = texture2D(uDetail, uv).r;
            float hx = texture2D(uDetail, uv + e.xy).r;
            float hz = texture2D(uDetail, uv + e.yx).r;
            vec3 bump = vec3(h0 - hx, 0.0, h0 - hz) * 2.2 * fade;
            normal = normalize(normal + (viewMatrix * vec4(bump, 0.0)).xyz);
          }`,
        );
    };

    // Low-poly pine: two stacked cones + trunk, merged with vertex colors.
    this.treeGeo = makeTreeGeometry();
    this.treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });

    this.group.name = 'terrain';
  }

  /** Height at a scene-space position (accounts for floating origin). */
  heightAt(x: number, z: number): number {
    return this.gen.height(x + this.origin.x, z + this.origin.y);
  }

  /** Ground height or sea level, whichever is higher. */
  surfaceAt(x: number, z: number): number {
    return Math.max(this.heightAt(x, z), 0);
  }

  private lodFor(d: number) {
    if (d <= 1) return 0;
    if (d <= 2) return 1;
    if (d <= 4) return 2;
    if (d <= 7) return 3;
    return 4;
  }

  /** Re-center the chunk grid around a scene-space focus point. */
  update(focus: THREE.Vector3) {
    const wx = focus.x + this.origin.x;
    const wz = focus.z + this.origin.y;
    const pcx = Math.floor(wx / CHUNK);
    const pcz = Math.floor(wz / CHUNK);
    if (pcx !== this.lastCx || pcz !== this.lastCz) {
      this.lastCx = pcx;
      this.lastCz = pcz;
      this.refreshGrid(pcx, pcz);
    }
    this.pump();
  }

  private refreshGrid(pcx: number, pcz: number) {
    const R = this.viewChunks;
    const wanted = new Set<string>();
    const reqs: { c: Chunk; lod: number; d: number }[] = [];
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dz * dz > (R + 0.5) * (R + 0.5)) continue;
        const cx = pcx + dx, cz = pcz + dz;
        const key = cx + ',' + cz;
        wanted.add(key);
        const d = Math.max(Math.abs(dx), Math.abs(dz));
        const lod = this.lodFor(d);
        let c = this.chunks.get(key);
        if (!c) {
          c = { cx, cz, lod: -1, pendingLod: -1, mesh: null, trees: null, reqId: 0 };
          this.chunks.set(key, c);
        }
        if (c.lod !== lod && c.pendingLod !== lod) reqs.push({ c, lod, d: dx * dx + dz * dz });
      }
    }
    // remove far chunks
    for (const [key, c] of this.chunks) {
      if (!wanted.has(key)) {
        this.disposeChunk(c);
        this.chunks.delete(key);
        if (c.reqId) this.pending.delete(c.reqId);
      }
    }
    reqs.sort((a, b) => a.d - b.d);
    for (const r of reqs) this.request(r.c, r.lod);
    // drop queued requests for chunks that are gone or superseded
    this.queue = this.queue.filter((q) => {
      const c = this.pending.get(q.id);
      return c && wanted.has(c.cx + ',' + c.cz) && c.reqId === q.id;
    });
    this.queue.sort((a, b) => {
      const da = (a.cx - pcx) ** 2 + (a.cz - pcz) ** 2;
      const db = (b.cx - pcx) ** 2 + (b.cz - pcz) ** 2;
      return da - db;
    });
  }

  private request(c: Chunk, lod: number) {
    if (c.reqId) this.pending.delete(c.reqId);
    const id = this.nextId++;
    c.reqId = id;
    c.pendingLod = lod;
    this.pending.set(id, c);
    const res = this.resPerLod[lod];
    this.queue.push({
      id, cx: c.cx, cz: c.cz, size: CHUNK, res, seed: this.seed,
      treeDensity: lod <= 1 ? this.treeDensity : 0,
      skirt: 20 + lod * 40,
    });
  }

  private pump() {
    for (let i = 0; i < this.workers.length; i++) {
      if (this.busy[i]) continue;
      const q = this.queue.shift();
      if (!q) return;
      this.busy[i] = true;
      this.workers[i].postMessage(q);
    }
  }

  private onResult(worker: number, r: ChunkResult) {
    this.busy[worker] = false;
    const c = this.pending.get(r.id);
    this.pending.delete(r.id);
    this.pump();
    if (!c || c.reqId !== r.id) return;
    c.reqId = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(r.positions, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(r.normals, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(r.colors, 3));
    geo.setIndex(new THREE.BufferAttribute(r.index, 1));
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, r.minY - 200, 0), new THREE.Vector3(CHUNK, r.maxY + 5, CHUNK));
    geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());

    this.disposeChunk(c);
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.position.set(c.cx * CHUNK - this.origin.x, 0, c.cz * CHUNK - this.origin.y);
    mesh.matrixAutoUpdate = false;
    mesh.receiveShadow = this.shadows && c.pendingLod <= 1;
    mesh.updateMatrix();
    this.group.add(mesh);
    c.mesh = mesh;
    c.lod = c.pendingLod;
    c.pendingLod = -1;

    const count = r.trees.length / 5;
    if (count > 0) {
      const inst = new THREE.InstancedMesh(this.treeGeo, this.treeMat, count);
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      const p = new THREE.Vector3();
      const yAxis = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < count; i++) {
        const o = i * 5;
        p.set(r.trees[o], r.trees[o + 1], r.trees[o + 2]);
        const sc = r.trees[o + 3];
        s.set(sc, sc * (0.9 + (i % 7) * 0.05), sc);
        q.setFromAxisAngle(yAxis, r.trees[o + 4]);
        m.compose(p, q, s);
        inst.setMatrixAt(i, m);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      inst.castShadow = this.shadows;
      inst.receiveShadow = false;
      inst.matrixAutoUpdate = false;
      mesh.add(inst);
      c.trees = inst;
    }
    this.readyCount++;
  }

  private disposeChunk(c: Chunk) {
    if (c.trees) {
      c.trees.removeFromParent();
      c.trees.dispose();
      c.trees = null;
    }
    if (c.mesh) {
      this.group.remove(c.mesh);
      c.mesh.geometry.dispose();
      c.mesh = null;
    }
  }

  /** Floating-origin shift: all scene-space content moves by -(dx,dz). */
  rebase(dx: number, dz: number) {
    this.origin.x += dx;
    this.origin.y += dz;
    this.uOrigin.value.copy(this.origin);
    for (const c of this.chunks.values()) {
      if (c.mesh) {
        c.mesh.position.x -= dx;
        c.mesh.position.z -= dz;
        c.mesh.updateMatrix();
      }
    }
  }

  /** Fraction of the nearby chunks that are built (for the loading screen). */
  nearReady(): number {
    let total = 0, ready = 0;
    for (const c of this.chunks.values()) {
      const d = Math.max(Math.abs(c.cx - this.lastCx), Math.abs(c.cz - this.lastCz));
      if (d <= 3) {
        total++;
        if (c.mesh) ready++;
      }
    }
    return total ? ready / total : 0;
  }

  /** Approximate ray-march against the heightfield. Returns distance or -1. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, step = 30): number {
    let prevT = 0;
    for (let t = step; t <= maxDist; t += step) {
      const y = origin.y + dir.y * t;
      const h = this.surfaceAt(origin.x + dir.x * t, origin.z + dir.z * t);
      if (y < h) {
        // refine
        let lo = prevT, hi = t;
        for (let i = 0; i < 6; i++) {
          const mid = (lo + hi) / 2;
          const ym = origin.y + dir.y * mid;
          if (ym < this.surfaceAt(origin.x + dir.x * mid, origin.z + dir.z * mid)) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      prevT = t;
      if (t > 600) step *= 1.04;
    }
    return -1;
  }
}

function makeTreeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (g: THREE.BufferGeometry, col: THREE.Color) => {
    const n = g.getAttribute('position').count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const y = g.getAttribute('position').getY(i);
      const shade = 0.8 + Math.min(1, Math.max(0, y / 22)) * 0.35;
      colors[i * 3] = col.r * shade;
      colors[i * 3 + 1] = col.g * shade;
      colors[i * 3 + 2] = col.b * shade;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    parts.push(g.index ? g.toNonIndexed() : g);
  };
  const trunk = new THREE.CylinderGeometry(0.35, 0.55, 5, 5);
  trunk.translate(0, 2.5, 0);
  add(trunk, new THREE.Color(0.18, 0.11, 0.06));
  const c1 = new THREE.ConeGeometry(4.2, 9, 7);
  c1.translate(0, 7.5, 0);
  add(c1, new THREE.Color(0.06, 0.16, 0.06));
  const c2 = new THREE.ConeGeometry(3.1, 8, 7);
  c2.translate(0, 12.5, 0);
  add(c2, new THREE.Color(0.07, 0.19, 0.07));
  const c3 = new THREE.ConeGeometry(1.8, 6, 6);
  c3.translate(0, 17, 0);
  add(c3, new THREE.Color(0.08, 0.21, 0.08));
  // merge manually
  let total = 0;
  for (const p of parts) total += p.getAttribute('position').count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    p.computeVertexNormals();
    pos.set(p.getAttribute('position').array as Float32Array, o * 3);
    nor.set(p.getAttribute('normal').array as Float32Array, o * 3);
    col.set(p.getAttribute('color').array as Float32Array, o * 3);
    o += p.getAttribute('position').count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
