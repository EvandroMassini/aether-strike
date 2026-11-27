import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

const CombatShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uDamage: { value: 0 }, // red flash 0..1
    uBlackout: { value: 0 }, // G-force tunnel 0..1
    uRedout: { value: 0 },
    uAberration: { value: 0 },
    uBoost: { value: 0 },
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uDamage, uBlackout, uRedout, uAberration, uBoost, uAspect;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 c = vUv - 0.5;
      c.x *= uAspect;
      float r = length(c);
      vec2 dir = normalize(vUv - 0.5 + 1e-5);
      float ab = (uAberration * 0.012 + uBoost * 0.004) * r;
      // radial blur when boosting
      vec3 col = vec3(0.0);
      float total = 0.0;
      for (int i = 0; i < 6; i++) {
        float k = float(i) / 5.0;
        vec2 uv = vUv - dir * k * uBoost * 0.012 * r;
        col.r += texture2D(tDiffuse, uv + dir * ab).r;
        col.g += texture2D(tDiffuse, uv).g;
        col.b += texture2D(tDiffuse, uv - dir * ab).b;
        total += 1.0;
      }
      col /= total;
      // vignette
      col *= 1.0 - smoothstep(0.55, 1.25, r) * 0.55;
      // G blackout tunnel
      float tunnel = smoothstep(1.1 - uBlackout * 1.0, 0.2 - uBlackout * 0.2, r);
      col *= mix(1.0, tunnel, uBlackout);
      col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))), uBlackout * 0.7);
      col = mix(col, col * vec3(1.4, 0.25, 0.2), uRedout);
      // damage flash
      col = mix(col, vec3(1.2, 0.08, 0.04) * (0.4 + r), uDamage * smoothstep(0.15, 1.0, r) * 0.85);
      // grain
      col += (hash(vUv * 1000.0 + uTime) - 0.5) * 0.012;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

export class PostFX {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass | null = null;
  readonly combat: ShaderPass;
  private renderPass: RenderPass;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, bloom: boolean) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    if (bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.42, 0.35, 2.4);
      this.composer.addPass(this.bloom);
    }
    this.combat = new ShaderPass(CombatShader);
    this.composer.addPass(this.combat);
    this.composer.addPass(new OutputPass());
  }

  setSize(w: number, h: number) {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.combat.uniforms.uAspect.value = w / h;
  }

  render(dt: number) {
    this.combat.uniforms.uTime.value += dt;
    this.composer.render(dt);
  }
}
