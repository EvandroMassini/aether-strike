import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

/** HDR sky radiance is scaled into the same range as the sun-lit terrain. */
export const SKY_SCALE = 0.22;

export interface TimeOfDay {
  elevation: number; // degrees
  azimuth: number; // degrees
  turbidity: number;
  rayleigh: number;
  sunColor: THREE.Color;
  sunIntensity: number;
  exposure: number;
}

export function timeOfDayForSeed(seed: number): TimeOfDay {
  const preset = seed === 1337 ? 0 : seed === 4242 ? 1 : seed === 90210 ? 2 : seed % 3;
  switch (preset) {
    case 1: // golden hour
      return { elevation: 7, azimuth: 200, turbidity: 6, rayleigh: 2.2, sunColor: new THREE.Color(1.0, 0.72, 0.48), sunIntensity: 2.6, exposure: 1.05 };
    case 2: // high noon, crisp
      return { elevation: 58, azimuth: 120, turbidity: 2.5, rayleigh: 1.0, sunColor: new THREE.Color(1.0, 0.97, 0.92), sunIntensity: 3.2, exposure: 0.85 };
    default: // afternoon
      return { elevation: 26, azimuth: 145, turbidity: 3.5, rayleigh: 1.6, sunColor: new THREE.Color(1.0, 0.9, 0.78), sunIntensity: 3.0, exposure: 0.95 };
  }
}

/**
 * Installs a physically-inspired exponential *height* fog with sun in-scattering
 * into Three's shader chunks. Must run before any material compiles.
 */
export function installHeightFog(sunDir: THREE.Vector3, sunFogColor: THREE.Color, density: number, falloff: number) {
  const f = (v: number) => v.toFixed(7);
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogRel;
#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogRel = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogRel;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif`;
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  {
    float fDist = length(vFogRel);
    vec3 fDir = vFogRel / max(fDist, 0.001);
    float camY = max(cameraPosition.y, -50.0);
    const float bH = ${f(falloff)};
    float fy = fDir.y * bH * fDist;
    float integ = abs(fy) > 0.0001 ? (1.0 - exp(-fy)) / fy : 1.0;
    float fogAmt = ${f(density)} * exp(-camY * bH) * fDist * integ;
    float fogFactor = 1.0 - exp(-fogAmt);
    #ifndef FOG_EXP2
      fogFactor = max(fogFactor, smoothstep(fogNear, fogFar, fDist));
    #endif
    float sunAmt = pow(max(dot(fDir, vec3(${f(sunDir.x)}, ${f(sunDir.y)}, ${f(sunDir.z)})), 0.0), 10.0);
    vec3 fCol = mix(fogColor, vec3(${f(sunFogColor.r)}, ${f(sunFogColor.g)}, ${f(sunFogColor.b)}), sunAmt * 0.75);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fCol, clamp(fogFactor, 0.0, 1.0));
  }
#endif`;
}

export class Atmosphere {
  readonly sunDir = new THREE.Vector3();
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fogColor = new THREE.Color();
  readonly tod: TimeOfDay;
  private cubeRT: THREE.WebGLCubeRenderTarget;
  envMap: THREE.Texture | null = null;
  shadowsEnabled: boolean;

  constructor(scene: THREE.Scene, private renderer: THREE.WebGLRenderer, seed: number, viewDist: number, shadows: boolean) {
    this.tod = timeOfDayForSeed(seed);
    this.shadowsEnabled = shadows;
    const phi = THREE.MathUtils.degToRad(90 - this.tod.elevation);
    const theta = THREE.MathUtils.degToRad(this.tod.azimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta);

    // Render the sky once into a cube map → background + image based lighting.
    const skyScene = new THREE.Scene();
    const sky = new Sky();
    sky.scale.setScalar(1000);
    const u = sky.material.uniforms;
    u['turbidity'].value = this.tod.turbidity;
    u['rayleigh'].value = this.tod.rayleigh;
    u['mieCoefficient'].value = 0.005;
    u['mieDirectionalG'].value = 0.8;
    u['sunPosition'].value.copy(this.sunDir);
    if (u['showSunDisc']) u['showSunDisc'].value = 0;
    if (u['cloudCoverage']) u['cloudCoverage'].value = 0.32;
    if (u['cloudDensity']) u['cloudDensity'].value = 0.45;
    if (u['cloudElevation']) u['cloudElevation'].value = 0.6;
    skyScene.add(sky);

    this.cubeRT = new THREE.WebGLCubeRenderTarget(1024, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const cubeCam = new THREE.CubeCamera(0.1, 5000, this.cubeRT);
    cubeCam.update(renderer, skyScene);
    scene.background = this.cubeRT.texture;
    scene.backgroundIntensity = SKY_SCALE;

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.envMap = pmrem.fromCubemap(this.cubeRT.texture).texture;
    scene.environment = this.envMap;
    scene.environmentIntensity = SKY_SCALE * 0.45;
    pmrem.dispose();
    sky.geometry.dispose();
    sky.material.dispose();

    // Sample horizon color from the cube for the fog.
    this.fogColor.copy(this.sampleHorizon()).multiplyScalar(SKY_SCALE);
    const sunFog = this.tod.sunColor.clone().multiplyScalar(1.6).lerp(this.fogColor, 0.3);
    installHeightFog(this.sunDir, sunFog, 0.00006, 1 / 1400);
    scene.fog = new THREE.Fog(this.fogColor, viewDist * 0.55, viewDist * 0.97);

    this.sun = new THREE.DirectionalLight(this.tod.sunColor, this.tod.sunIntensity);
    this.sun.position.copy(this.sunDir).multiplyScalar(1000);
    scene.add(this.sun);
    scene.add(this.sun.target);
    if (shadows) {
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.set(2048, 2048);
      const s = this.sun.shadow.camera;
      s.left = -260; s.right = 260; s.top = 260; s.bottom = -260;
      s.near = 10; s.far = 3000;
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.6;
    }
    this.hemi = new THREE.HemisphereLight(this.fogColor.clone().lerp(new THREE.Color(0.4, 0.55, 0.85), 0.5), new THREE.Color(0.25, 0.2, 0.15), 0.12);
    scene.add(this.hemi);

    // Sun glow sprite (HDR → bloom). The sky cube has no sun disc so bloom stays controlled.
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.08, 'rgba(255,255,255,0.95)');
    grd.addColorStop(0.18, 'rgba(255,240,220,0.25)');
    grd.addColorStop(1, 'rgba(255,220,180,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    this.sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: tex, color: this.tod.sunColor.clone().multiplyScalar(3), blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, transparent: true,
    }));
    this.sunSprite.scale.setScalar(2600);
    this.sunSprite.renderOrder = -2;
    scene.add(this.sunSprite);
  }

  readonly sunSprite: THREE.Sprite;

  /** Move the sun glow with the camera (it lives "at infinity"). */
  updateCamera(camPos: THREE.Vector3) {
    this.sunSprite.position.copy(camPos).addScaledVector(this.sunDir, 24000);
  }

  private sampleHorizon(): THREE.Color {
    const size = 1024;
    const buf = new Uint16Array(4 * 8);
    const acc = new THREE.Vector3();
    let n = 0;
    // faces 0,1,4,5 are the side faces (+x,-x,+z,-z)
    for (const face of [0, 1, 4, 5]) {
      try {
        this.renderer.readRenderTargetPixels(this.cubeRT, 0, size / 2 + 6, 8, 1, buf, face);
        for (let i = 0; i < 8; i++) {
          acc.x += THREE.DataUtils.fromHalfFloat(buf[i * 4]);
          acc.y += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 1]);
          acc.z += THREE.DataUtils.fromHalfFloat(buf[i * 4 + 2]);
          n++;
        }
      } catch {
        /* ignore */
      }
    }
    if (n === 0 || !isFinite(acc.x) || acc.length() < 0.001) return new THREE.Color(0.55, 0.65, 0.8);
    acc.divideScalar(n);
    // Slightly desaturate and darken — aerial perspective over land.
    const c = new THREE.Color(acc.x, acc.y, acc.z);
    return c;
  }

  /** Keep the shadow frustum centered on the focus point (player). */
  update(focus: THREE.Vector3) {
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDir, 1500);
    if (this.shadowsEnabled) {
      // texel snapping to avoid shimmering
      const cam = this.sun.shadow.camera;
      const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
      this.sun.target.position.x = Math.round(focus.x / texel) * texel;
      this.sun.target.position.z = Math.round(focus.z / texel) * texel;
      this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDir, 1500);
    }
    this.sun.target.updateMatrixWorld();
  }
}
