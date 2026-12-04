// Dissolution (évaporation) partagée par les cartes et les outils de la table.
import * as THREE from 'three';

// ---------- Dissolution (évaporation) ----------
// Même bruit côté GPU (pour faire disparaître les pixels) et côté CPU
// (pour émettre la poussière exactement là où la carte se défait).
const GLSL_NOISE = `
uniform float uDis;
varying vec3 vDPos;
float dHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float dNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(dHash(i), dHash(i + vec2(1.0, 0.0)), u.x), mix(dHash(i + vec2(0.0, 1.0)), dHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float dissolveNoise(vec2 p) {
  float n = dNoise(p * 7.0) * 0.55 + dNoise(p * 15.0 + 3.1) * 0.3 + dNoise(p * 31.0 + 7.7) * 0.15;
  float grad = 1.0 - clamp((p.y + 0.32) / 0.64, 0.0, 1.0);
  return n * 0.62 + grad * 0.38;
}
`;
const fract = (x: number) => x - Math.floor(x);
const dHash = (x: number, y: number) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
function dNoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = dHash(ix, iy) + (dHash(ix + 1, iy) - dHash(ix, iy)) * ux;
  const b = dHash(ix, iy + 1) + (dHash(ix + 1, iy + 1) - dHash(ix, iy + 1)) * ux;
  return a + (b - a) * uy;
}
export function dissolveNoise(x: number, y: number) {
  const n = dNoise(x * 7, y * 7) * 0.55 + dNoise(x * 15 + 3.1, y * 15 + 3.1) * 0.3 + dNoise(x * 31 + 7.7, y * 31 + 7.7) * 0.15;
  const grad = 1 - Math.min(1, Math.max(0, (y + 0.32) / 0.64));
  return n * 0.62 + grad * 0.38;
}

export function applyDissolve(mat: THREE.MeshStandardMaterial, uniform: { value: number }) {
  // s'ajoute à une éventuelle personnalisation existante (ex. gomme bicolore)
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uDis = uniform;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDPos = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_NOISE)
      .replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nfloat dN = dissolveNoise(vDPos.xy);\nif (uDis > 0.0 && dN < uDis) discard;',
      )
      .replace(
        '#include <dithering_fragment>',
        '#include <dithering_fragment>\nif (uDis > 0.0) { float dE = 1.0 - smoothstep(0.0, 0.06, dN - uDis); gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(1.0, 0.84, 0.9), dE * 0.85); }',
      );
  };
  mat.customProgramCacheKey = () => prevKey + '|leitner-dissolve';
  mat.needsUpdate = true;
}
