import * as THREE from 'three';
import { makePanelTexture } from '../world/textures';

export type ShipStyle = 'seraph' | 'wraith' | 'talon' | 'warden';

interface Palette {
  hull: string;
  accent: string;
  trim: number;
  glow: THREE.Color;
  canopy: number;
}

const PALETTES: Record<ShipStyle, Palette> = {
  seraph: { hull: '#c9d2da', accent: '#1fd2c0', trim: 0x2a3440, glow: new THREE.Color(0.35, 1.0, 1.6), canopy: 0x10324a },
  wraith: { hull: '#3a3d44', accent: '#d2341f', trim: 0x16181c, glow: new THREE.Color(1.8, 0.35, 0.15), canopy: 0x4a1008 },
  talon: { hull: '#5b5f55', accent: '#e08a1a', trim: 0x22241f, glow: new THREE.Color(1.8, 0.8, 0.2), canopy: 0x3a2a08 },
  warden: { hull: '#2b2e3a', accent: '#b01e5a', trim: 0x121318, glow: new THREE.Color(1.6, 0.2, 0.9), canopy: 0x3a0a2a },
};

const texCache = new Map<string, THREE.Texture>();
function hullMaterial(style: ShipStyle): THREE.MeshStandardMaterial {
  const p = PALETTES[style];
  let map = texCache.get(style);
  if (!map) {
    map = makePanelTexture(p.hull, p.accent, style.length * 13);
    texCache.set(style, map);
  }
  return new THREE.MeshStandardMaterial({ map, metalness: 0.65, roughness: 0.32, envMapIntensity: 1.2 });
}

function extrudeXZ(points: [number, number][], depth: number, bevel = 0.06): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1,
  });
  // shape XY → XZ plane (y of shape becomes +z), extrusion along +y
  g.rotateX(Math.PI / 2);
  g.translate(0, depth / 2, 0);
  return g;
}

function lathe(profile: [number, number][], segments = 20): THREE.LatheGeometry {
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const g = new THREE.LatheGeometry(pts, segments);
  g.rotateX(-Math.PI / 2); // lathe Y axis → -Z (nose forward)
  return g;
}

let glowTex: THREE.Texture | null = null;
function engineGlowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}

/** Glowing engine exhaust (additive cone + core) that scales with throttle. */
export class EngineFlame {
  readonly group = new THREE.Group();
  private outer: THREE.Mesh;
  private core: THREE.Mesh;
  private mat: THREE.MeshBasicMaterial;
  private coreMat: THREE.MeshBasicMaterial;
  private glow: THREE.Sprite;
  private baseGlow: number;
  constructor(private glowColor: THREE.Color, radius: number) {
    const glow = glowColor;
    this.baseGlow = radius * 4;
    const cone = new THREE.ConeGeometry(radius, 1, 16, 1, true);
    cone.rotateX(Math.PI / 2); // tip toward +z (backwards)
    cone.translate(0, 0, 0.5);
    this.mat = new THREE.MeshBasicMaterial({
      color: glow.clone().multiplyScalar(0.9), transparent: true, opacity: 0.35,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.coreMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.9, 0.9, 0.9).add(glow.clone().multiplyScalar(0.7)), transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
    });
    this.outer = new THREE.Mesh(cone, this.mat);
    const coreGeo = new THREE.ConeGeometry(radius * 0.5, 1, 12, 1, true);
    coreGeo.rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, 0.5);
    this.core = new THREE.Mesh(coreGeo, this.coreMat);
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(radius * 0.95, 20),
      new THREE.MeshBasicMaterial({ color: glow.clone().multiplyScalar(2.2), fog: false }),
    );
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: engineGlowTexture(), color: glow.clone().multiplyScalar(1.3), blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, transparent: true,
    }));
    this.glow.scale.setScalar(radius * 4);
    this.glow.position.z = 0.6;
    this.group.add(this.outer, this.core, disc, this.glow);
    this.outer.renderOrder = 5;
    this.core.renderOrder = 6;
  }
  set(throttle: number, boost: boolean, t: number) {
    const flicker = 0.9 + Math.sin(t * 60) * 0.05 + Math.random() * 0.08;
    const len = (1.2 + throttle * 5 + (boost ? 7 : 0)) * flicker;
    this.outer.scale.set(1, 1, len);
    this.core.scale.set(1, 1, len * 0.6);
    this.mat.opacity = 0.15 + throttle * 0.2 + (boost ? 0.25 : 0);
    const k = boost ? 1.8 : 1;
    this.mat.color.copy(this.glowColor).multiplyScalar(0.9 * k);
    this.glow.scale.setScalar(this.baseGlow * (0.7 + throttle * 0.5 + (boost ? 0.6 : 0)) * flicker);
  }
}

export interface ShipMesh {
  root: THREE.Group;
  flames: EngineFlame[];
  /** local positions of gun muzzles */
  muzzles: THREE.Vector3[];
  /** local positions of engine nozzles (for trails) */
  nozzles: THREE.Vector3[];
  /** wingtips for contrails */
  wingtips: THREE.Vector3[];
  canopy: THREE.Mesh;
  cockpitEye: THREE.Vector3;
  radius: number;
  setThrottle(t: number, boost: boolean, time: number): void;
}

export function buildShip(style: ShipStyle): ShipMesh {
  const p = PALETTES[style];
  const root = new THREE.Group();
  const hull = hullMaterial(style);
  const trim = new THREE.MeshStandardMaterial({ color: p.trim, metalness: 0.7, roughness: 0.45 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: 0x000000, emissive: p.glow.clone().multiplyScalar(0.9), emissiveIntensity: 2.5, roughness: 0.4,
  });
  const glass = new THREE.MeshStandardMaterial({
    color: p.canopy, metalness: 0.95, roughness: 0.05, envMapIntensity: 2.2, transparent: true, opacity: 0.82,
  });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
    return mesh;
  };

  const flames: EngineFlame[] = [];
  const muzzles: THREE.Vector3[] = [];
  const nozzles: THREE.Vector3[] = [];
  const wingtips: THREE.Vector3[] = [];
  let canopy: THREE.Mesh;
  let cockpitEye = new THREE.Vector3(0, 0.95, -3.4);
  let radius = 9;

  if (style === 'seraph') {
    const body = lathe([[0, 9.5], [0.35, 8.2], [0.9, 5.5], [1.35, 2.5], [1.55, -1], [1.5, -4], [1.15, -6.4], [0.9, -6.8], [0, -6.8]], 24);
    body.scale(1, 0.62, 1);
    add(body, hull);
    // dorsal spine
    const spine = lathe([[0, 0.5], [0.45, -1.2], [0.6, -3.0], [0.45, -5.5], [0, -6]], 12);
    spine.scale(1, 0.9, 1);
    add(spine, hull, 0, 0.55, 0);
    // delta wing
    add(extrudeXZ([[0, -3.0], [2.2, -1.8], [8.2, 4.4], [8.0, 5.6], [2.4, 4.8], [-2.4, 4.8], [-8.0, 5.6], [-8.2, 4.4], [-2.2, -1.8]], 0.22), hull, 0, -0.15, 0);
    // canards
    add(extrudeXZ([[1.0, -5.6], [3.0, -4.3], [2.9, -3.9], [1.0, -4.2]], 0.1), hull, 0, 0.05, 0);
    add(extrudeXZ([[-1.0, -5.6], [-3.0, -4.3], [-2.9, -3.9], [-1.0, -4.2]], 0.1), hull, 0, 0.05, 0);
    // twin canted fins
    for (const s of [-1, 1]) {
      const fin = extrudeXZ([[0, 2.0], [0.0, 5.6], [3.2, 6.4], [3.4, 5.4]], 0.14);
      fin.rotateZ(Math.PI / 2); // stand it up (shape x → y)
      const m = add(fin, hull, s * 1.7, 0.4, 0);
      m.rotation.z = -s * 0.32;
    }
    // engines
    for (const s of [-1, 1]) {
      const nac = lathe([[0, -2.0], [0.55, -2.3], [0.72, -4], [0.7, -6.9], [0.62, -7.3], [0, -7.3]], 16);
      add(nac, trim, s * 1.05, -0.15, 0);
      const ring = new THREE.TorusGeometry(0.6, 0.08, 8, 20);
      add(ring, accentMat, s * 1.05, -0.15, 7.3);
      const f = new EngineFlame(p.glow, 0.52);
      f.group.position.set(s * 1.05, -0.15, 7.35);
      root.add(f.group);
      flames.push(f);
      nozzles.push(new THREE.Vector3(s * 1.05, -0.15, 7.6));
    }
    // accent light strips
    add(new THREE.BoxGeometry(0.06, 0.04, 6), accentMat, 0.9, 0.42, 0.5);
    add(new THREE.BoxGeometry(0.06, 0.04, 6), accentMat, -0.9, 0.42, 0.5);
    add(new THREE.BoxGeometry(5.5, 0.03, 0.08), accentMat, 4.9, -0.02, 4.2).rotation.y = -0.62;
    add(new THREE.BoxGeometry(5.5, 0.03, 0.08), accentMat, -4.9, -0.02, 4.2).rotation.y = 0.62;
    canopy = add(new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.42, -3.6);
    canopy.scale.set(0.72, 0.75, 2.4);
    cockpitEye = new THREE.Vector3(0, 1.08, -3.9);
    muzzles.push(new THREE.Vector3(1.4, -0.2, -5.5), new THREE.Vector3(-1.4, -0.2, -5.5));
    wingtips.push(new THREE.Vector3(8.1, -0.1, 5.0), new THREE.Vector3(-8.1, -0.1, 5.0));
    radius = 9;
  } else if (style === 'wraith') {
    const body = lathe([[0, 8], [0.5, 6], [1.1, 2], [1.2, -2], [0.9, -5.5], [0, -5.6]], 16);
    body.scale(1, 0.7, 1);
    add(body, hull);
    // forward-swept wings
    add(extrudeXZ([[1, 3.0], [7.0, -1.6], [7.3, -0.6], [1.2, 4.6], [-1.2, 4.6], [-7.3, -0.6], [-7.0, -1.6], [-1, 3.0]], 0.2), hull, 0, 0, 0);
    // forward blades
    add(extrudeXZ([[0.8, -6], [2.8, -3.2], [0.8, -2.6]], 0.12), hull, 0, 0, 0);
    add(extrudeXZ([[-0.8, -6], [-2.8, -3.2], [-0.8, -2.6]], 0.12), hull, 0, 0, 0);
    const fin = extrudeXZ([[0, 1.0], [0, 5.0], [2.6, 5.6], [2.2, 4.3]], 0.14);
    fin.rotateZ(Math.PI / 2);
    add(fin, hull, 0.07, 0.4, 0);
    const nac = lathe([[0, -1.5], [0.7, -2], [0.8, -5.5], [0.65, -6.0], [0, -6.0]], 14);
    add(nac, trim, 0, 0, 0);
    const f = new EngineFlame(p.glow, 0.62);
    f.group.position.set(0, 0, 6.05);
    root.add(f.group);
    flames.push(f);
    nozzles.push(new THREE.Vector3(0, 0, 6.3));
    add(new THREE.BoxGeometry(0.05, 0.05, 7), accentMat, 0, 0.5, 0);
    canopy = add(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.4, -3.2);
    canopy.scale.set(0.55, 0.55, 1.8);
    add(new THREE.SphereGeometry(0.18, 8, 8), accentMat, 7.15, 0.1, -1.1);
    add(new THREE.SphereGeometry(0.18, 8, 8), accentMat, -7.15, 0.1, -1.1);
    muzzles.push(new THREE.Vector3(0, -0.3, -6));
    wingtips.push(new THREE.Vector3(7.2, 0, -1.1), new THREE.Vector3(-7.2, 0, -1.1));
    radius = 8;
  } else if (style === 'talon') {
    const pod = lathe([[0, 6.5], [0.7, 4.5], [1.2, 1], [1.1, -2.5], [0.6, -3.5], [0, -3.6]], 16);
    pod.scale(1, 0.8, 1);
    add(pod, hull);
    // twin booms
    for (const s of [-1, 1]) {
      const boom = lathe([[0, 3], [0.55, 1.5], [0.6, -6], [0.5, -7.2], [0, -7.2]], 12);
      add(boom, trim, s * 3.2, 0, 0);
      const fin = extrudeXZ([[0, 3.8], [0, 6.8], [2.4, 7.2], [2.4, 5.8]], 0.12);
      fin.rotateZ(Math.PI / 2);
      const m = add(fin, hull, s * 3.2, 0.3, 0);
      m.rotation.z = -s * 0.15;
      const f = new EngineFlame(p.glow, 0.48);
      f.group.position.set(s * 3.2, 0, 7.25);
      root.add(f.group);
      flames.push(f);
      nozzles.push(new THREE.Vector3(s * 3.2, 0, 7.5));
      add(new THREE.TorusGeometry(0.5, 0.07, 8, 16), accentMat, s * 3.2, 0, 7.2);
    }
    add(extrudeXZ([[0, -1], [8.5, 0.5], [8.5, 2.2], [0, 2.4], [-8.5, 2.2], [-8.5, 0.5]], 0.22), hull, 0, 0, 0);
    add(extrudeXZ([[-3.2, 5.6], [3.2, 5.6], [3.2, 6.6], [-3.2, 6.6]], 0.1), hull, 0, 2.3, 0);
    canopy = add(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.45, -2.6);
    canopy.scale.set(0.6, 0.6, 1.7);
    add(new THREE.BoxGeometry(17, 0.04, 0.1), accentMat, 0, 0.14, 2.2);
    muzzles.push(new THREE.Vector3(0.6, -0.3, -5.8), new THREE.Vector3(-0.6, -0.3, -5.8));
    wingtips.push(new THREE.Vector3(8.5, 0, 1.4), new THREE.Vector3(-8.5, 0, 1.4));
    radius = 9.5;
  } else {
    // warden: heavy gunship
    const body = lathe([[0, 9], [1.0, 7], [2.0, 3], [2.3, -2], [2.0, -6], [1.4, -7.5], [0, -7.6]], 18);
    body.scale(1.2, 0.65, 1);
    add(body, hull);
    add(extrudeXZ([[1.5, -3], [11, 3], [11, 5.5], [2, 6], [-2, 6], [-11, 5.5], [-11, 3], [-1.5, -3]], 0.35), hull, 0, -0.2, 0);
    for (const s of [-1, 1]) {
      const pod = lathe([[0, 3], [0.9, 1.5], [1.0, -6], [0.8, -7], [0, -7]], 14);
      add(pod, trim, s * 5.2, -0.4, 0);
      const f = new EngineFlame(p.glow, 0.75);
      f.group.position.set(s * 5.2, -0.4, 7.05);
      root.add(f.group);
      flames.push(f);
      nozzles.push(new THREE.Vector3(s * 5.2, -0.4, 7.3));
      const fin = extrudeXZ([[0, 3], [0, 6.5], [3.4, 7.4], [3.2, 5.6]], 0.18);
      fin.rotateZ(Math.PI / 2);
      const m = add(fin, hull, s * 2.2, 0.6, 0);
      m.rotation.z = -s * 0.45;
    }
    add(new THREE.BoxGeometry(0.08, 0.08, 10), accentMat, 1.6, 0.55, 0);
    add(new THREE.BoxGeometry(0.08, 0.08, 10), accentMat, -1.6, 0.55, 0);
    canopy = add(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), glass, 0, 0.6, -4.4);
    canopy.scale.set(0.9, 0.7, 2.2);
    muzzles.push(new THREE.Vector3(2.2, -0.5, -6.5), new THREE.Vector3(-2.2, -0.5, -6.5));
    wingtips.push(new THREE.Vector3(11, -0.2, 4.4), new THREE.Vector3(-11, -0.2, 4.4));
    radius = 12;
  }

  // nav lights
  const red = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 0.2, 0.1), fog: false });
  const green = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.2, 4, 0.4), fog: false });
  const tipGeo = new THREE.SphereGeometry(0.12, 8, 6);
  const l = new THREE.Mesh(tipGeo, red);
  l.position.copy(wingtips[1]);
  const r = new THREE.Mesh(tipGeo, green);
  r.position.copy(wingtips[0]);
  root.add(l, r);

  return {
    root, flames, muzzles, nozzles, wingtips, canopy, cockpitEye, radius,
    setThrottle(t: number, boost: boolean, time: number) {
      for (const f of flames) f.set(t, boost, time);
    },
  };
}

/** First-person cockpit: canopy frame + glowing instrument panel, attached to the camera. */
export function buildCockpit(): THREE.Group {
  const g = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({ color: 0x1b2128, metalness: 0.6, roughness: 0.5 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x0b0e12, metalness: 0.3, roughness: 0.8 });
  const screen = (col: THREE.Color) => new THREE.MeshBasicMaterial({ color: col, fog: false });

  // Canopy bows: arcs over the head
  const bow = (z: number, r: number, thick: number) => {
    const geo = new THREE.TorusGeometry(r, thick, 6, 40, Math.PI);
    const m = new THREE.Mesh(geo, frame);
    m.position.set(0, -0.32, z);
    return m;
  };
  // rear canopy bow (visible when looking back) — the bubble canopy has no front bow
  g.add(bow(0.55, 0.9, 0.045));
  for (const s of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 1.6), frame);
    rail.position.set(s * 0.95, -0.62, -0.2);
    g.add(rail);
  }
  // Instrument panel (glareshield + MFDs)
  const panel = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.3, 0.4), dark);
  panel.position.set(0, -0.72, -0.9);
  panel.rotation.x = -0.35;
  g.add(panel);
  const glare = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.04, 0.26), frame);
  glare.position.set(0, -0.56, -0.95);
  g.add(glare);
  const mfdGeo = new THREE.PlaneGeometry(0.28, 0.18);
  const cols = [new THREE.Color(0.05, 0.6, 0.5), new THREE.Color(0.1, 0.35, 0.7), new THREE.Color(0.05, 0.6, 0.5)];
  for (let i = 0; i < 3; i++) {
    const mfd = new THREE.Mesh(mfdGeo, screen(cols[i]));
    mfd.position.set((i - 1) * 0.36, -0.69, -0.69);
    mfd.rotation.x = -0.35;
    g.add(mfd);
  }
  // HUD combiner glass
  const comb = new THREE.Mesh(
    new THREE.PlaneGeometry(0.3, 0.22),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.1, 0.4, 0.3), transparent: true, opacity: 0.08, fog: false, depthWrite: false }),
  );
  comb.position.set(0, -0.42, -1.0);
  comb.rotation.x = -0.2;
  g.add(comb);
  g.traverse((o) => {
    o.frustumCulled = false;
    (o as THREE.Mesh).renderOrder = 20;
  });
  return g;
}
