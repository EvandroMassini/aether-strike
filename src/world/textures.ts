import * as THREE from 'three';
import { createNoise4D } from 'simplex-noise';
import { mulberry32 } from '../core/math';

/** Seamless (tileable) fractal noise texture using a 4D torus mapping. */
export function makeDetailTexture(size = 256, seed = 7): THREE.DataTexture {
  const n4 = createNoise4D(mulberry32(seed));
  const data = new Uint8Array(size * size * 4);
  const TAU = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const cu = Math.cos(u * TAU), su = Math.sin(u * TAU);
      const cv = Math.cos(v * TAU), sv = Math.sin(v * TAU);
      // Channel R: medium noise, G: fine noise, B: coarse, A: ridged
      let r = 0, g = 0, b = 0, a = 0;
      let amp = 1, f = 1, tot = 0;
      for (let o = 0; o < 5; o++) {
        const nn = n4(cu * f, su * f, cv * f, sv * f);
        r += nn * amp;
        tot += amp;
        amp *= 0.5;
        f *= 2;
      }
      r /= tot;
      g = n4(cu * 6, su * 6, cv * 6 + 10, sv * 6 + 10);
      b = n4(cu * 0.6 + 5, su * 0.6, cv * 0.6, sv * 0.6 + 5);
      a = 1 - Math.abs(n4(cu * 2 + 20, su * 2, cv * 2, sv * 2 - 20));
      const i = (y * size + x) * 4;
      data[i] = (r * 0.5 + 0.5) * 255;
      data[i + 1] = (g * 0.5 + 0.5) * 255;
      data[i + 2] = (b * 0.5 + 0.5) * 255;
      data[i + 3] = a * 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Soft puffy cloud sprite (alpha in A channel, shading hint in RGB). */
export function makeCloudTexture(size = 256): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(99);
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i < 46; i++) {
    const ang = rnd() * Math.PI * 2;
    const dist = Math.pow(rnd(), 0.7) * size * 0.28;
    const x = size / 2 + Math.cos(ang) * dist;
    const y = size / 2 + Math.sin(ang) * dist * 0.65;
    const r = size * (0.08 + rnd() * 0.16);
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const shade = 200 + Math.floor((1 - (y / size)) * 55);
    g.addColorStop(0, `rgba(${shade},${shade},${shade},0.55)`);
    g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Sci-fi hull panel texture: panel lines, rivets, subtle grime. Returns [color, roughness-ish]. */
export function makePanelTexture(base: string, accent: string, seed = 3, size = 512): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  // grime noise
  for (let i = 0; i < 1800; i++) {
    const v = Math.floor(rnd() * 40);
    ctx.fillStyle = `rgba(${v},${v},${v},${rnd() * 0.06})`;
    const s = 2 + rnd() * 10;
    ctx.fillRect(rnd() * size, rnd() * size, s, s);
  }
  // panels
  const panels = 26;
  for (let i = 0; i < panels; i++) {
    const x = Math.floor(rnd() * 8) * (size / 8);
    const y = Math.floor(rnd() * 8) * (size / 8);
    const w = (1 + Math.floor(rnd() * 3)) * (size / 8);
    const h = (1 + Math.floor(rnd() * 3)) * (size / 8);
    ctx.fillStyle = `rgba(255,255,255,${0.02 + rnd() * 0.05})`;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w, h);
  }
  // accent stripes
  ctx.fillStyle = accent;
  ctx.fillRect(0, size * 0.46, size, size * 0.025);
  ctx.fillRect(size * 0.7, 0, size * 0.018, size);
  // rivets
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  for (let i = 0; i < 300; i++) {
    ctx.beginPath();
    ctx.arc(Math.floor(rnd() * 32) * (size / 32) + 4, Math.floor(rnd() * 32) * (size / 32) + 4, 1.2, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
