// Petites particules douces (étincelles, miettes de gomme…).
import * as THREE from 'three';
import { softDotTexture } from './materials';

interface P {
  s: THREE.Sprite;
  v: THREE.Vector3;
  life: number;
  max: number;
  grav: number;
  size: number;
}

export class Sparkles {
  group = new THREE.Group();
  private pool: P[] = [];
  private live: P[] = [];

  burst(at: THREE.Vector3, color: THREE.ColorRepresentation, n = 18, spread = 0.5, up = 0.8, grav = -0.4, size = 0.09, life = 1.2) {
    for (let i = 0; i < n; i++) {
      let p = this.pool.pop();
      if (!p) {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), transparent: true, depthWrite: false }));
        p = { s, v: new THREE.Vector3(), life: 0, max: 1, grav: 0, size: 0.1 };
      }
      p.s.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread * 0.5, (Math.random() - 0.5) * spread * 0.4));
      p.v.set((Math.random() - 0.5) * spread, up * (0.5 + Math.random()), (Math.random() - 0.5) * spread * 0.5);
      (p.s.material as THREE.SpriteMaterial).color.set(color);
      p.life = 0;
      p.max = life * (0.6 + Math.random() * 0.6);
      p.grav = grav;
      p.size = size * (0.5 + Math.random());
      this.group.add(p.s);
      this.live.push(p);
    }
  }

  update(dt: number) {
    this.live = this.live.filter((p) => {
      p.life += dt;
      p.v.y += p.grav * dt;
      p.s.position.addScaledVector(p.v, dt);
      const k = p.life / p.max;
      (p.s.material as THREE.SpriteMaterial).opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.95;
      p.s.scale.setScalar(p.size * (1 - k * 0.5));
      if (k >= 1) {
        p.s.removeFromParent();
        this.pool.push(p);
        return false;
      }
      return true;
    });
  }
}

// ---------------------------------------------------------------------------
// Poussière de dissolution : des milliers de points doux, colorés, emportés par
// un vent léger et tourbillonnant (évaporation des cartes).

const DUST_MAX = 4000;

export class Dust {
  points: THREE.Points;
  private pos = new Float32Array(DUST_MAX * 3);
  private col = new Float32Array(DUST_MAX * 3);
  private alpha = new Float32Array(DUST_MAX);
  private size = new Float32Array(DUST_MAX);
  private vel = new Float32Array(DUST_MAX * 3);
  private life = new Float32Array(DUST_MAX);
  private max = new Float32Array(DUST_MAX);
  private base = new Float32Array(DUST_MAX);
  private seed = new Float32Array(DUST_MAX);
  private n = 0;
  private t = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uScale: { value: 600 } },
      vertexShader: `
        attribute vec3 aColor; attribute float aAlpha; attribute float aSize;
        varying vec3 vColor; varying float vAlpha; uniform float uScale;
        void main() {
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d);
          if (r > 0.5) discard;
          float a = smoothstep(0.5, 0.15, r) * vAlpha;
          gl_FragColor = vec4(vColor, a);
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
  }

  setViewportHeight(px: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = px * 1.6;
  }

  emit(p: THREE.Vector3, color: THREE.Color, normal: THREE.Vector3) {
    if (this.n >= DUST_MAX) return;
    const i = this.n++;
    this.pos.set([p.x, p.y, p.z], i * 3);
    // couleurs légèrement éclaircies, ambiance pastel
    this.col.set([color.r * 0.85 + 0.15, color.g * 0.85 + 0.12, color.b * 0.85 + 0.14], i * 3);
    const k = 0.05 + Math.random() * 0.12;
    this.vel.set(
      [normal.x * k + (Math.random() - 0.5) * 0.12, 0.12 + Math.random() * 0.22 + normal.y * k, normal.z * k + (Math.random() - 0.5) * 0.12],
      i * 3,
    );
    this.life[i] = 0;
    this.max[i] = 1.6 + Math.random() * 1.6;
    this.base[i] = 0.018 + Math.random() * 0.026;
    this.seed[i] = Math.random() * 100;
    this.alpha[i] = 0;
    this.size[i] = this.base[i];
  }

  update(dt: number) {
    this.t += dt;
    let w = 0;
    for (let i = 0; i < this.n; i++) {
      this.life[i] += dt;
      if (this.life[i] >= this.max[i]) continue;
      // compactage : on garde les particules vivantes en tête de tableau
      if (w !== i) {
        this.pos.copyWithin(w * 3, i * 3, i * 3 + 3);
        this.col.copyWithin(w * 3, i * 3, i * 3 + 3);
        this.vel.copyWithin(w * 3, i * 3, i * 3 + 3);
        this.life[w] = this.life[i];
        this.max[w] = this.max[i];
        this.base[w] = this.base[i];
        this.seed[w] = this.seed[i];
      }
      const s = this.seed[w];
      const L = this.life[w];
      const j = w * 3;
      // vent doux + tourbillons
      const swirl = 0.35;
      this.vel[j] += (0.22 + Math.sin(this.t * 0.9 + s) * 0.1 - this.vel[j]) * dt * 0.8 + Math.sin(L * 2.3 + s) * swirl * dt;
      this.vel[j + 1] += (0.28 - this.vel[j + 1]) * dt * 0.6 + Math.cos(L * 1.9 + s * 1.3) * swirl * 0.4 * dt;
      this.vel[j + 2] += Math.cos(L * 2.1 + s * 0.7) * swirl * dt - this.vel[j + 2] * dt * 0.5;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      const k = L / this.max[w];
      this.alpha[w] = Math.min(1, L * 8) * (1 - k) * (1 - k) * 0.95;
      this.size[w] = this.base[w] * (1 - k * 0.6);
      w++;
    }
    this.n = w;
    const g = this.points.geometry;
    g.setDrawRange(0, this.n);
    for (const a of ['position', 'aColor', 'aAlpha', 'aSize']) (g.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;
  }
}
