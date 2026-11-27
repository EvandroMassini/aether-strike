/// <reference lib="webworker" />
import { TerrainGen, biomeColor } from './TerrainGen';

export interface ChunkRequest {
  id: number;
  cx: number;
  cz: number;
  size: number;
  res: number;
  seed: number;
  treeDensity: number;
  skirt: number;
}

export interface ChunkResult {
  id: number;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  index: Uint32Array;
  trees: Float32Array;
  minY: number;
  maxY: number;
}

let gen: TerrainGen | null = null;

function hash(x: number, z: number) {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

function build(req: ChunkRequest): ChunkResult {
  if (!gen || gen.seed !== req.seed) gen = new TerrainGen(req.seed);
  const g = gen;
  const { res, size, cx, cz } = req;
  const step = size / res;
  const ox = cx * size;
  const oz = cz * size;
  const W = res + 3; // with 1-cell border
  const H = new Float32Array(W * W);
  const n = res + 1;
  const canyon = new Float32Array(n * n);
  const moist = new Float32Array(n * n);
  const forest = new Float32Array(n * n);

  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      const wx = ox + (i - 1) * step;
      const wz = oz + (j - 1) * step;
      H[j * W + i] = g.height(wx, wz);
      if (i >= 1 && j >= 1 && i <= n && j <= n) {
        const k = (j - 1) * n + (i - 1);
        canyon[k] = g.biome.canyon;
        moist[k] = g.biome.moisture;
        forest[k] = g.forest(wx, wz);
      }
    }
  }

  const skirtCount = res * 4;
  const vCount = n * n + skirtCount;
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const colors = new Float32Array(vCount * 3);
  let minY = Infinity, maxY = -Infinity;

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const hi = (j + 1) * W + (i + 1);
      const h = H[hi];
      const hl = H[hi - 1], hr = H[hi + 1], hd = H[hi - W], hu = H[hi + W];
      let nx = hl - hr, ny = 2 * step, nz = hd - hu;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      positions[k * 3] = i * step;
      positions[k * 3 + 1] = h;
      positions[k * 3 + 2] = j * step;
      normals[k * 3] = nx;
      normals[k * 3 + 1] = ny;
      normals[k * 3 + 2] = nz;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;
      const biome = { canyon: canyon[k], moisture: moist[k], mountain: 0 };
      biomeColor(h, ny, biome, forest[k], hash(ox + i * step, oz + j * step), colors, k * 3);
    }
  }

  // Skirts: duplicate edge vertices dropped downward to hide LOD cracks.
  const edge: number[] = [];
  for (let i = 0; i < res; i++) edge.push(i); // z=0 edge
  for (let j = 0; j < res; j++) edge.push(j * n + res); // x=max edge
  for (let i = res; i > 0; i--) edge.push(res * n + i); // z=max edge
  for (let j = res; j > 0; j--) edge.push(j * n); // x=0 edge
  for (let e = 0; e < edge.length; e++) {
    const src = edge[e];
    const dst = n * n + e;
    positions[dst * 3] = positions[src * 3];
    positions[dst * 3 + 1] = positions[src * 3 + 1] - req.skirt;
    positions[dst * 3 + 2] = positions[src * 3 + 2];
    for (let c = 0; c < 3; c++) {
      normals[dst * 3 + c] = normals[src * 3 + c];
      colors[dst * 3 + c] = colors[src * 3 + c];
    }
  }

  const triCount = res * res * 2 + edge.length * 4;
  const index = new Uint32Array(triCount * 3);
  let t = 0;
  for (let j = 0; j < res; j++) {
    for (let i = 0; i < res; i++) {
      const a = j * n + i, b = (j + 1) * n + i, c = j * n + i + 1, d = (j + 1) * n + i + 1;
      index[t++] = a; index[t++] = b; index[t++] = c;
      index[t++] = c; index[t++] = b; index[t++] = d;
    }
  }
  for (let e = 0; e < edge.length; e++) {
    const a = edge[e], b = edge[(e + 1) % edge.length];
    const sa = n * n + e, sb = n * n + ((e + 1) % edge.length);
    // both windings so skirts are visible from either side
    index[t++] = a; index[t++] = sa; index[t++] = b;
    index[t++] = b; index[t++] = sa; index[t++] = sb;
    index[t++] = a; index[t++] = b; index[t++] = sa;
    index[t++] = b; index[t++] = sb; index[t++] = sa;
  }

  // Trees
  const trees: number[] = [];
  if (req.treeDensity > 0) {
    const spacing = 26 / Math.sqrt(req.treeDensity);
    const cells = Math.floor(size / spacing);
    for (let j = 0; j < cells; j++) {
      for (let i = 0; i < cells; i++) {
        const lx = (i + 0.5 + hash(i + cx * 977, j + cz * 613) * 0.45) * spacing;
        const lz = (j + 0.5 + hash(j + cx * 311, i - cz * 733) * 0.45) * spacing;
        const gi = Math.min(res, Math.round(lx / step));
        const gj = Math.min(res, Math.round(lz / step));
        const k = gj * n + gi;
        const f = forest[k];
        if (f < 0.15) continue;
        if (canyon[k] > 0.35) continue;
        const ny = normals[k * 3 + 1];
        if (ny < 0.88) continue;
        const r = hash(lx + ox, lz + oz) * 0.5 + 0.5;
        if (r > f * 0.95) continue;
        const h = g.height(ox + lx, oz + lz);
        if (h < 6 || h > 1450) continue;
        const scale = 0.7 + (hash(lz + oz, lx - ox) * 0.5 + 0.5) * 0.9;
        trees.push(lx, h - 0.5, lz, scale, r * Math.PI * 2);
      }
    }
  }

  return {
    id: req.id, positions, normals, colors, index,
    trees: new Float32Array(trees), minY, maxY,
  };
}

self.onmessage = (e: MessageEvent<ChunkRequest>) => {
  const r = build(e.data);
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(r, [
    r.positions.buffer, r.normals.buffer, r.colors.buffer, r.index.buffer, r.trees.buffer,
  ]);
};
