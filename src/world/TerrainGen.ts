import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import { mulberry32 } from '../core/math';

/**
 * Deterministic planet height + biome function.
 * Used by the terrain workers (mesh building) and the main thread
 * (collision, AI terrain avoidance, radar altimeter).
 */

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const sstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const SEA_LEVEL = 0;

export interface Biome {
  canyon: number; // 0..1 how much inside canyon/mesa region
  moisture: number; // -1..1
  mountain: number; // 0..1
}

export class TerrainGen {
  private nCont: NoiseFunction2D;
  private nWarp: NoiseFunction2D;
  private nRidge: NoiseFunction2D;
  private nHills: NoiseFunction2D;
  private nMesa: NoiseFunction2D;
  private nCanyon: NoiseFunction2D;
  private nDetail: NoiseFunction2D;
  readonly biome: Biome = { canyon: 0, moisture: 0, mountain: 0 };

  constructor(public readonly seed: number) {
    const r = mulberry32(seed);
    this.nCont = createNoise2D(r);
    this.nWarp = createNoise2D(r);
    this.nRidge = createNoise2D(r);
    this.nHills = createNoise2D(r);
    this.nMesa = createNoise2D(r);
    this.nCanyon = createNoise2D(r);
    this.nDetail = createNoise2D(r);
  }

  /** Terrain height in meters at world (x, z). Also fills this.biome. */
  height(x: number, z: number): number {
    // Shift so that the spawn region (origin) lands in interesting terrain.
    x += 9200;
    z -= 1100;

    // Continental shape: decides ocean / lowland / highland.
    const c =
      this.nCont(x * 0.000032, z * 0.000032) * 0.7 +
      this.nCont(x * 0.00009 + 40, z * 0.00009 - 12) * 0.3 +
      0.26;

    // Domain warp for organic mountain ranges.
    const wx = x + this.nWarp(x * 0.00021, z * 0.00021) * 1100;
    const wz = z + this.nWarp(x * 0.00021 + 31.7, z * 0.00021 - 17.3) * 1100;

    // Ridged multifractal → sharp crests and valleys between them.
    let ridge = 0, amp = 0.5, f = 0.00019, w = 1;
    for (let i = 0; i < 5; i++) {
      const rn = this.nRidge(wx * f, wz * f);
      let r = 1.05 - Math.sqrt(rn * rn + 0.0064); // rounded crest (anti-aliasing at low LOD)
      r = r * r * w;
      w = clamp(r * 1.8, 0, 1);
      ridge += r * amp;
      amp *= 0.5;
      f *= 2.07;
    }

    // Rolling hills for lowlands.
    let hills = 0;
    amp = 1;
    f = 0.0009;
    let norm = 0;
    for (let i = 0; i < 4; i++) {
      hills += this.nHills(x * f, z * f) * amp;
      norm += amp;
      amp *= 0.48;
      f *= 2.1;
    }
    hills /= norm;

    const mountain = sstep(0.0, 0.5, c);
    const land = sstep(-0.45, -0.18, c); // 0 = deep ocean

    let h = mix(-220, 22, land);
    h += (hills * 0.5 + 0.5) * 120 * land * (1 - mountain * 0.5);

    // Mountains: ridge^1.7 for broad valleys and steep peaks.
    const rm = Math.pow(ridge, 1.7);
    h += rm * 3000 * mountain;
    // Glacial valleys: flatten valley floors slightly.
    h -= sstep(0.0, 0.25, mountain) * 80 * (1 - sstep(0.15, 0.4, rm));

    // Mesa / canyon country (away from high mountains).
    const mesaN = this.nMesa(x * 0.000045 + 100, z * 0.000045 - 50);
    const mesa = sstep(0.05, 0.35, mesaN) * (1 - mountain * 0.85) * land;
    let canyonAmt = 0;
    if (mesa > 0.001) {
      const plateau = 300 * mesa;
      // Meandering canyon network: band around zero-crossing of warped noise.
      const cn =
        this.nCanyon(wx * 0.00042, wz * 0.00042) * 0.85 + this.nCanyon(wx * 0.0016, wz * 0.0016) * 0.15;
      const band = Math.abs(cn);
      const carve = 1 - sstep(0.025, 0.16, band);
      // Terraced walls: steps with flat ledges.
      const steps = 4;
      const cs = carve * steps;
      const fl = Math.floor(cs);
      const terr = (fl + sstep(0.3, 0.7, cs - fl)) / steps;
      const depth = plateau + 140;
      // Plateau top erosion detail.
      const top = (this.nDetail(x * 0.004, z * 0.004) * 0.5 + 0.5) * 18 * mesa;
      h += plateau + top - terr * depth;
      canyonAmt = mesa * (0.35 + carve * 0.65);
    }

    // Fine detail everywhere above sea.
    h += this.nDetail(x * 0.006, z * 0.006) * 6 * land + this.nDetail(x * 0.02, z * 0.02) * 1.5;

    this.biome.canyon = canyonAmt;
    this.biome.mountain = mountain;
    this.biome.moisture = this.nHills(x * 0.00011 + 300, z * 0.00011 + 300);
    return h;
  }

  /** Forest density 0..1 (used for tree placement). */
  forest(x: number, z: number): number {
    const n = this.nDetail(x * 0.0012 + 900, z * 0.0012 - 900) * 0.6 + this.nHills(x * 0.004, z * 0.004) * 0.4;
    return sstep(-0.05, 0.45, n + this.biome.moisture * 0.35);
  }
}

/* ----------------------------- Biome coloring ----------------------------- */

const toLin = (c: number) => Math.pow(c, 2.2);
type RGB = [number, number, number];
const C = (r: number, g: number, b: number): RGB => [toLin(r), toLin(g), toLin(b)];

const SAND = C(0.78, 0.71, 0.53);
const SEABED = C(0.36, 0.34, 0.27);
const GRASS = C(0.27, 0.42, 0.13);
const DRYGRASS = C(0.5, 0.5, 0.26);
const FOREST = C(0.16, 0.26, 0.1);
const ROCK = C(0.43, 0.41, 0.39);
const DARKROCK = C(0.3, 0.29, 0.29);
const REDROCK = C(0.64, 0.36, 0.22);
const OCHRE = C(0.78, 0.55, 0.35);
const SNOW = C(0.93, 0.95, 1.0);

const out: RGB = [0, 0, 0];
function mixc(a: RGB, b: RGB, t: number) {
  out[0] = a[0] + (b[0] - a[0]) * t;
  out[1] = a[1] + (b[1] - a[1]) * t;
  out[2] = a[2] + (b[2] - a[2]) * t;
}
function mixInto(t: number, b: RGB) {
  out[0] += (b[0] - out[0]) * t;
  out[1] += (b[1] - out[1]) * t;
  out[2] += (b[2] - out[2]) * t;
}

/**
 * Computes vertex color from height, slope (normal.y), biome and a jitter value.
 * Writes linear RGB into `dst` at `o`.
 */
export function biomeColor(
  h: number, ny: number, biome: Biome, forest: number, jitter: number, dst: Float32Array, o: number,
) {
  const slope = 1 - ny; // 0 flat .. 1 vertical
  // Base: grass/dry mix by moisture.
  mixc(DRYGRASS, GRASS, sstep(-0.45, 0.2, biome.moisture + jitter * 0.2));
  mixInto(forest * 0.75 * (1 - sstep(900, 1400, h)), FOREST);
  // Alpine meadows turn rocky.
  mixInto(sstep(1100, 1700, h + jitter * 120), ROCK);
  // Beaches and seabed.
  mixInto(1 - sstep(3, 12, h + jitter * 3), SAND);
  if (h < -2) mixInto(sstep(-2, -40, h), SEABED);

  // Canyon country: banded sandstone strata.
  if (biome.canyon > 0.01) {
    const strata = Math.sin(h * 0.09 + jitter * 1.5) * 0.5 + 0.5;
    const tmp: RGB = [out[0], out[1], out[2]];
    mixc(REDROCK, OCHRE, strata);
    const canyonCol: RGB = [out[0], out[1], out[2]];
    out[0] = tmp[0]; out[1] = tmp[1]; out[2] = tmp[2];
    mixInto(sstep(0.05, 0.4, biome.canyon) * (0.55 + slope * 0.6), canyonCol);
  }

  // Steep slopes → bare rock.
  const rockT = sstep(0.18, 0.42, slope + jitter * 0.05);
  if (biome.canyon > 0.2) {
    const strata = Math.sin(h * 0.11) * 0.5 + 0.5;
    mixInto(rockT, strata > 0.5 ? REDROCK : OCHRE);
  } else {
    mixInto(rockT, slope > 0.55 ? DARKROCK : ROCK);
  }

  // Snow on high & not-too-steep terrain.
  const snowLine = 1650 + jitter * 160 - biome.moisture * 120;
  const snowT = sstep(snowLine, snowLine + 220, h) * (1 - sstep(0.35, 0.6, slope));
  mixInto(snowT, SNOW);

  const v = 1 + jitter * 0.08;
  dst[o] = out[0] * v;
  dst[o + 1] = out[1] * v;
  dst[o + 2] = out[2] * v;
}
