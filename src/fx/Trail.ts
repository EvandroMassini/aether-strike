import * as THREE from 'three';

/** Camera-facing ribbon trail (vapor / ion trails). */
export class Trail {
  readonly mesh: THREE.Mesh;
  private pts: Float32Array; // x y z age-stamp
  private head = 0;
  private n = 0;
  private timer = 0;
  private pos: THREE.BufferAttribute;
  private alpha: THREE.BufferAttribute;
  private mat: THREE.ShaderMaterial;
  intensity = 0;
  private time = 0;

  constructor(private maxPts: number, private width: number, color: THREE.Color, additive: boolean, private interval = 0.04) {
    this.pts = new Float32Array(maxPts * 4);
    for (let i = 0; i < maxPts; i++) this.pts[i * 4 + 3] = -1e9;
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(maxPts * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.alpha = new THREE.BufferAttribute(new Float32Array(maxPts * 2), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.pos);
    geo.setAttribute('alpha', this.alpha);
    const idx: number[] = [];
    for (let i = 0; i < maxPts - 1; i++) {
      const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
      idx.push(a, b, c, c, b, d);
    }
    geo.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: color } }]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        attribute float alpha; varying float vA;
        void main() {
          vA = alpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        uniform vec3 uColor; varying float vA;
        void main() {
          #include <logdepthbuf_fragment>
          gl_FragColor = vec4(uColor, vA);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mat.uniforms.uColor.value = color;
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  reset() {
    this.n = 0;
    this.head = 0;
    for (let i = 0; i < this.maxPts; i++) this.pts[i * 4 + 3] = -1e9;
  }

  rebase(dx: number, dz: number) {
    for (let i = 0; i < this.maxPts; i++) {
      this.pts[i * 4] -= dx;
      this.pts[i * 4 + 2] -= dz;
    }
  }

  /** Add the emitter's current position and rebuild the ribbon. */
  update(dt: number, p: THREE.Vector3, cam: THREE.Vector3, life: number) {
    this.time += dt;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = this.interval;
      this.head = (this.head + 1) % this.maxPts;
      this.n = Math.min(this.n + 1, this.maxPts);
    }
    const h = this.head * 4;
    this.pts[h] = p.x; this.pts[h + 1] = p.y; this.pts[h + 2] = p.z;
    this.pts[h + 3] = this.intensity > 0.01 ? this.time : -1000; // stamp time when "on"

    const pos = this.pos.array as Float32Array;
    const al = this.alpha.array as Float32Array;
    let px = p.x, py = p.y, pz = p.z;
    for (let k = 0; k < this.maxPts; k++) {
      const valid = k < this.n;
      const idx = ((this.head - k + this.maxPts) % this.maxPts) * 4;
      const x = valid ? this.pts[idx] : px, y = valid ? this.pts[idx + 1] : py, z = valid ? this.pts[idx + 2] : pz;
      // segment direction
      let dx = px - x, dy = py - y, dz = pz - z;
      if (k === 0) {
        const n1 = ((this.head - 1 + this.maxPts) % this.maxPts) * 4;
        dx = x - this.pts[n1]; dy = y - this.pts[n1 + 1]; dz = z - this.pts[n1 + 2];
      }
      // to camera
      const cx = cam.x - x, cy = cam.y - y, cz = cam.z - z;
      let sx = dy * cz - dz * cy, sy = dz * cx - dx * cz, sz = dx * cy - dy * cx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      const age = this.time - this.pts[idx + 3];
      const t = k / (this.maxPts - 1);
      const w = this.width * (0.4 + t * 1.6);
      sx = (sx / sl) * w; sy = (sy / sl) * w; sz = (sz / sl) * w;
      pos[k * 6] = x + sx; pos[k * 6 + 1] = y + sy; pos[k * 6 + 2] = z + sz;
      pos[k * 6 + 3] = x - sx; pos[k * 6 + 4] = y - sy; pos[k * 6 + 5] = z - sz;
      const a = valid && age < life ? (1 - t) * (1 - age / life) : 0;
      al[k * 2] = a; al[k * 2 + 1] = a;
      px = x; py = y; pz = z;
    }
    this.pos.needsUpdate = true;
    this.alpha.needsUpdate = true;
  }
}
