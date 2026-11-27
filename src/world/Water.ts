import * as THREE from 'three';
import { SKY_SCALE } from './Atmosphere';

/** Infinite ocean plane following the camera with sky reflections, sun glint and animated normals. */
export class Water {
  readonly mesh: THREE.Mesh;
  private mat: THREE.ShaderMaterial;

  constructor(envCube: THREE.Texture, detail: THREE.Texture, sunDir: THREE.Vector3, sunColor: THREE.Color, origin: THREE.Vector2) {
    const geo = new THREE.PlaneGeometry(90000, 90000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mat = new THREE.ShaderMaterial({
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uEnv: { value: null },
          uDetail: { value: null },
          uTime: { value: 0 },
          uOrigin: { value: new THREE.Vector2() },
          uSunDir: { value: sunDir.clone() },
          uSunColor: { value: sunColor.clone().multiplyScalar(6) },
        },
      ]),
      vertexShader: /* glsl */ `
        #include <common>
        #include <fog_pars_vertex>
        #include <logdepthbuf_pars_vertex>
        varying vec3 vWorld;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <logdepthbuf_vertex>
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        #include <logdepthbuf_pars_fragment>
        uniform samplerCube uEnv;
        uniform sampler2D uDetail;
        uniform float uTime;
        uniform vec2 uOrigin;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        varying vec3 vWorld;
        void main() {
          #include <logdepthbuf_fragment>
          vec2 wp = vWorld.xz + uOrigin;
          float dist = length(cameraPosition - vWorld);
          float fineFade = 1.0 - smoothstep(300.0, 5000.0, dist);
          vec2 n1 = texture2D(uDetail, wp * 0.0021 + vec2(uTime * 0.004, uTime * 0.003)).rg - 0.5;
          vec2 n2 = texture2D(uDetail, wp * 0.0093 - vec2(uTime * 0.011, -uTime * 0.008)).rg - 0.5;
          vec2 n3 = texture2D(uDetail, wp * 0.041 + vec2(uTime * 0.03, uTime * 0.021)).gr - 0.5;
          vec2 n4 = texture2D(uDetail, wp * 0.13 - vec2(uTime * 0.05, uTime * 0.07)).rg - 0.5;
          vec2 nn = n1 * 0.9 + n2 * 0.7 + (n3 * 0.5 + n4 * 0.35) * fineFade;
          vec3 N = normalize(vec3(nn.x * 0.55, 1.0, nn.y * 0.55));
          vec3 V = normalize(cameraPosition - vWorld);
          vec3 R = reflect(-V, N);
          R.y = abs(R.y);
          vec3 sky = textureCube(uEnv, vec3(-R.x, R.y, R.z)).rgb * ${SKY_SCALE.toFixed(3)};
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          vec3 deep = vec3(0.003, 0.02, 0.035);
          vec3 scatter = vec3(0.01, 0.07, 0.075) * (0.6 + 0.4 * max(uSunDir.y, 0.0));
          float crest = smoothstep(0.1, 0.35, nn.x + nn.y) * fineFade;
          vec3 body = mix(deep, scatter, crest * 0.6 + 0.2);
          vec3 col = mix(body, sky, fres);
          float spec = pow(max(dot(R, uSunDir), 0.0), 600.0) * 2.5 + pow(max(dot(R, uSunDir), 0.0), 60.0) * 0.08;
          col += uSunColor * spec;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mat.uniforms.uEnv.value = envCube;
    this.mat.uniforms.uDetail.value = detail;
    this.mat.uniforms.uOrigin.value = origin; // shared reference with terrain
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.name = 'water';
  }

  update(dt: number, camPos: THREE.Vector3) {
    this.mat.uniforms.uTime.value += dt;
    this.mesh.position.set(Math.round(camPos.x / 100) * 100, 0, Math.round(camPos.z / 100) * 100);
  }
}
