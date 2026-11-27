import * as THREE from 'three';
import { makeCloudTexture } from './textures';
import { mulberry32 } from '../core/math';

const PUFFS = 7;
const RADIUS = 11000;

/** Volumetric-looking cloud field made of sorted, lit billboards. */
export class Clouds {
  readonly mesh: THREE.Mesh;
  private centers: THREE.Vector3[] = [];
  private local: Float32Array; // per instance local offset + scale
  private aOffset: THREE.InstancedBufferAttribute;
  private aScale: THREE.InstancedBufferAttribute;
  private aRot: THREE.InstancedBufferAttribute;
  private order: number[] = [];
  private dist: Float32Array;
  private frame = 0;
  private count: number;
  private rnd = mulberry32(4242);

  constructor(clusters: number, sunDir: THREE.Vector3, sunColor: THREE.Color, ambient: THREE.Color) {
    this.count = clusters * PUFFS;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.setAttribute('position', base.getAttribute('position'));
    geo.setAttribute('uv', base.getAttribute('uv'));
    this.aOffset = new THREE.InstancedBufferAttribute(new Float32Array(this.count * 3), 3);
    this.aScale = new THREE.InstancedBufferAttribute(new Float32Array(this.count), 1);
    this.aRot = new THREE.InstancedBufferAttribute(new Float32Array(this.count), 1);
    this.aOffset.setUsage(THREE.DynamicDrawUsage);
    this.aScale.setUsage(THREE.DynamicDrawUsage);
    this.aRot.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iOffset', this.aOffset);
    geo.setAttribute('iScale', this.aScale);
    geo.setAttribute('iRot', this.aRot);
    geo.instanceCount = this.count;
    this.local = new Float32Array(this.count * 5);
    this.dist = new Float32Array(this.count);

    const mat = new THREE.ShaderMaterial({
      fog: true,
      transparent: true,
      depthWrite: false,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uMap: { value: null },
          uSunDir: { value: sunDir.clone() },
          uSun: { value: sunColor.clone().multiplyScalar(1.1) },
          uAmb: { value: ambient.clone().multiplyScalar(0.85) },
        },
      ]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        attribute vec3 iOffset; attribute float iScale; attribute float iRot;
        varying vec2 vUv; varying float vFade; varying float vSun;
        uniform vec3 uSunDir;
        void main() {
          vUv = uv;
          vec4 mvCenter = viewMatrix * vec4(iOffset, 1.0);
          float c = cos(iRot), s = sin(iRot);
          vec2 p = vec2(position.x * c - position.y * s, position.x * s + position.y * c) * iScale * vec2(1.5, 1.0);
          vec4 mvPosition = mvCenter + vec4(p, 0.0, 0.0);
          gl_Position = projectionMatrix * mvPosition;
          float d = length(mvCenter.xyz);
          vFade = smoothstep(iScale * 0.25, iScale * 1.1, d);
          vec3 viewSun = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          vSun = max(dot(normalize(-mvCenter.xyz), -viewSun), 0.0); // looking toward sun
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uMap; uniform vec3 uSun; uniform vec3 uAmb;
        varying vec2 vUv; varying float vFade; varying float vSun;
        void main() {
          #include <logdepthbuf_fragment>
          vec4 t = texture2D(uMap, vUv);
          float a = t.a * vFade;
          if (a < 0.01) discard;
          float top = clamp(vUv.y * 1.2 - 0.1, 0.0, 1.0);
          vec3 col = uAmb * (0.55 + top * 0.45) + uSun * (0.25 + top * 0.6);
          col += uSun * pow(vSun, 6.0) * (1.0 - t.a) * 2.5; // silver lining
          gl_FragColor = vec4(col * (0.75 + t.r * 0.35), a * 0.9);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    mat.uniforms.uMap.value = makeCloudTexture();
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.name = 'clouds';

    for (let c = 0; c < clusters; c++) {
      const center = new THREE.Vector3();
      this.placeCluster(center, null);
      this.centers.push(center);
      const big = 0.6 + this.rnd() * 1.0;
      for (let p = 0; p < PUFFS; p++) {
        const i = c * PUFFS + p;
        const o = i * 5;
        this.local[o] = (this.rnd() - 0.5) * 900 * big;
        this.local[o + 1] = (this.rnd() - 0.5) * 120 * big + (p === 0 ? 60 : 0);
        this.local[o + 2] = (this.rnd() - 0.5) * 500 * big;
        this.local[o + 3] = (380 + this.rnd() * 420) * big;
        this.local[o + 4] = this.rnd() * Math.PI * 2;
        this.order.push(i);
      }
    }
  }

  private placeCluster(out: THREE.Vector3, cam: THREE.Vector3 | null) {
    const a = this.rnd() * Math.PI * 2;
    const r = cam ? RADIUS * (0.85 + this.rnd() * 0.15) : Math.sqrt(this.rnd()) * RADIUS;
    const cx = cam ? cam.x : 0, cz = cam ? cam.z : 0;
    out.set(cx + Math.cos(a) * r, 1900 + this.rnd() * 1500, cz + Math.sin(a) * r);
  }

  rebase(dx: number, dz: number) {
    for (const c of this.centers) {
      c.x -= dx;
      c.z -= dz;
    }
  }

  update(cam: THREE.Vector3) {
    // recycle far clusters to the opposite side
    for (const c of this.centers) {
      const dx = c.x - cam.x, dz = c.z - cam.z;
      if (dx * dx + dz * dz > RADIUS * RADIUS) {
        c.x = cam.x - dx * 0.92;
        c.z = cam.z - dz * 0.92;
      }
    }
    // sort back-to-front every few frames
    if (this.frame++ % 6 === 0) {
      for (let i = 0; i < this.count; i++) {
        const c = this.centers[(i / PUFFS) | 0];
        const o = i * 5;
        const x = c.x + this.local[o] - cam.x, y = c.y + this.local[o + 1] - cam.y, z = c.z + this.local[o + 2] - cam.z;
        this.dist[i] = x * x + y * y + z * z;
      }
      this.order.sort((a, b) => this.dist[b] - this.dist[a]);
    }
    const off = this.aOffset.array as Float32Array;
    const sc = this.aScale.array as Float32Array;
    const rot = this.aRot.array as Float32Array;
    for (let k = 0; k < this.count; k++) {
      const i = this.order[k];
      const c = this.centers[(i / PUFFS) | 0];
      const o = i * 5;
      off[k * 3] = c.x + this.local[o];
      off[k * 3 + 1] = c.y + this.local[o + 1];
      off[k * 3 + 2] = c.z + this.local[o + 2];
      sc[k] = this.local[o + 3];
      rot[k] = this.local[o + 4];
    }
    this.aOffset.needsUpdate = true;
    this.aScale.needsUpdate = true;
    this.aRot.needsUpdate = true;
  }
}
