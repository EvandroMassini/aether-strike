import * as THREE from 'three';

const STRIDE = 20;
// layout: px py pz vx vy vz life maxLife size0 size1 r g b alpha drag gravity seed emit emitTimer flags
const PX = 0, VX = 3, LIFE = 6, MAXLIFE = 7, S0 = 8, S1 = 9, R = 10, A = 13, DRAG = 14, GRAV = 15, SEED = 16, EMIT = 17, ETIMER = 18;

export interface SpawnOpts {
  life: number;
  size0: number;
  size1: number;
  r: number;
  g: number;
  b: number;
  alpha?: number;
  drag?: number;
  gravity?: number;
  /** emits smoke particles into `emitTarget` while alive (burning debris) */
  emit?: number;
}

/** CPU-simulated, GPU-rendered point particle system (one draw call). */
export class ParticleSystem {
  readonly points: THREE.Points;
  private data: Float32Array;
  private count = 0;
  private aPos: THREE.BufferAttribute;
  private aCol: THREE.BufferAttribute;
  private aSize: THREE.BufferAttribute;
  private aSeed: THREE.BufferAttribute;
  private mat: THREE.ShaderMaterial;
  emitTarget: ParticleSystem | null = null;

  constructor(readonly max: number, additive: boolean, noiseTex: THREE.Texture) {
    this.data = new Float32Array(max * STRIDE);
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.aSeed = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('pcolor', this.aCol);
    geo.setAttribute('psize', this.aSize);
    geo.setAttribute('pseed', this.aSeed);
    geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uScale: { value: 800 }, uNoise: { value: null }, uSmoke: { value: additive ? 0 : 1 } },
      ]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        attribute vec4 pcolor; attribute float psize; attribute float pseed;
        uniform float uScale;
        varying vec4 vColor; varying float vSeed;
        void main() {
          vColor = pcolor; vSeed = pseed;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(psize * uScale / max(-mvPosition.z, 0.5), 0.0, 1024.0);
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        uniform sampler2D uNoise; uniform float uSmoke;
        varying vec4 vColor; varying float vSeed;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 pc = gl_PointCoord - 0.5;
          float d = length(pc) * 2.0;
          float a = 1.0 - smoothstep(0.2, 1.0, d);
          if (uSmoke > 0.5) {
            float n = texture2D(uNoise, gl_PointCoord * 0.5 + vec2(vSeed, vSeed * 1.7)).r;
            a *= smoothstep(0.1, 0.6, n * 0.8 + (1.0 - d) * 0.55);
          } else {
            a = a * a;
          }
          a *= vColor.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor.rgb, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mat.uniforms.uNoise.value = noiseTex;
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 8 : 7;
  }

  setViewport(height: number, fovDeg: number) {
    this.mat.uniforms.uScale.value = height / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  spawn(px: number, py: number, pz: number, vx: number, vy: number, vz: number, o: SpawnOpts) {
    if (this.count >= this.max) return;
    const i = this.count++ * STRIDE;
    const d = this.data;
    d[i + PX] = px; d[i + PX + 1] = py; d[i + PX + 2] = pz;
    d[i + VX] = vx; d[i + VX + 1] = vy; d[i + VX + 2] = vz;
    d[i + LIFE] = o.life; d[i + MAXLIFE] = o.life;
    d[i + S0] = o.size0; d[i + S1] = o.size1;
    d[i + R] = o.r; d[i + R + 1] = o.g; d[i + R + 2] = o.b;
    d[i + A] = o.alpha ?? 1;
    d[i + DRAG] = o.drag ?? 0;
    d[i + GRAV] = o.gravity ?? 0;
    d[i + SEED] = Math.random();
    d[i + EMIT] = o.emit ?? 0;
    d[i + ETIMER] = 0;
  }

  rebase(dx: number, dz: number) {
    const d = this.data;
    for (let k = 0; k < this.count; k++) {
      d[k * STRIDE] -= dx;
      d[k * STRIDE + 2] -= dz;
    }
  }

  update(dt: number) {
    const d = this.data;
    const pos = this.aPos.array as Float32Array;
    const col = this.aCol.array as Float32Array;
    const size = this.aSize.array as Float32Array;
    const seed = this.aSeed.array as Float32Array;
    let k = 0;
    while (k < this.count) {
      const i = k * STRIDE;
      d[i + LIFE] -= dt;
      if (d[i + LIFE] <= 0) {
        // swap-remove
        const last = (this.count - 1) * STRIDE;
        if (last !== i) d.copyWithin(i, last, last + STRIDE);
        this.count--;
        continue;
      }
      const drag = Math.exp(-d[i + DRAG] * dt);
      d[i + VX] *= drag; d[i + VX + 1] *= drag; d[i + VX + 2] *= drag;
      d[i + VX + 1] += d[i + GRAV] * dt;
      d[i] += d[i + VX] * dt;
      d[i + 1] += d[i + VX + 1] * dt;
      d[i + 2] += d[i + VX + 2] * dt;
      const t = 1 - d[i + LIFE] / d[i + MAXLIFE]; // 0 → 1
      if (d[i + EMIT] > 0 && this.emitTarget) {
        d[i + ETIMER] -= dt;
        if (d[i + ETIMER] <= 0) {
          d[i + ETIMER] = 0.035;
          const fade = 1 - t;
          this.emitTarget.spawn(d[i], d[i + 1], d[i + 2], 0, 2, 0, {
            life: 1.6 + Math.random(), size0: 3 * d[i + EMIT], size1: 12 * d[i + EMIT],
            r: 0.06, g: 0.055, b: 0.05, alpha: 0.55 * fade, drag: 0.8, gravity: 1.5,
          });
          this.spawn(d[i], d[i + 1], d[i + 2], 0, 0, 0, {
            life: 0.25, size0: 3 * d[i + EMIT] * fade, size1: 0.5, r: 6, g: 2.2, b: 0.5,
          });
        }
      }
      pos[k * 3] = d[i]; pos[k * 3 + 1] = d[i + 1]; pos[k * 3 + 2] = d[i + 2];
      // color fades with life; alpha eases out
      const fade = 1 - t * t;
      col[k * 4] = d[i + R]; col[k * 4 + 1] = d[i + R + 1]; col[k * 4 + 2] = d[i + R + 2];
      col[k * 4 + 3] = d[i + A] * fade * Math.min(1, t * 12 + 0.2);
      size[k] = d[i + S0] + (d[i + S1] - d[i + S0]) * Math.sqrt(t);
      seed[k] = d[i + SEED];
      k++;
    }
    this.points.geometry.setDrawRange(0, this.count);
    this.aPos.needsUpdate = true;
    this.aCol.needsUpdate = true;
    this.aSize.needsUpdate = true;
    this.aSeed.needsUpdate = true;
  }

  get alive() {
    return this.count;
  }
}
