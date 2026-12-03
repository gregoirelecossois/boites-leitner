// Une carte en 3D : maillage (recto, verso, tranche), corps physique, animations.
import * as THREE from 'three';
import { CARD, PHYS } from '../config';
import type { CardContent, CardState } from '../data/types';
import { renderFace } from './faceRenderer';
import { Physics, RAPIER, syncObject } from './physics';

export type CardMode = 'filed' | 'held' | 'free' | 'tween' | 'evap' | 'zoom' | 'edit';

// ---------- Géométries partagées ----------
function roundedShape(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

function faceGeometry(back: boolean) {
  const g = new THREE.ShapeGeometry(roundedShape(CARD.W, CARD.H, CARD.R), 6);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + CARD.W / 2) / CARD.W, (pos.getY(i) + CARD.H / 2) / CARD.H);
  if (back) g.rotateY(Math.PI);
  g.translate(0, 0, (back ? -1 : 1) * (CARD.T / 2 + 0.0004));
  return g;
}

const GEO = {
  front: faceGeometry(false),
  back: faceGeometry(true),
  edge: (() => {
    const g = new THREE.ExtrudeGeometry(roundedShape(CARD.W, CARD.H, CARD.R), { depth: CARD.T, bevelEnabled: false, curveSegments: 6 });
    g.translate(0, 0, -CARD.T / 2);
    return g;
  })(),
};

const edgeMat = new THREE.MeshStandardMaterial({ color: '#f3e9dc', roughness: 0.9 });
let blankFront: THREE.MeshStandardMaterial | null = null;
let blankBack: THREE.MeshStandardMaterial | null = null;
function blankMats() {
  if (!blankFront) {
    const mk = (side: 'front' | 'back') => {
      const c = document.createElement('canvas');
      renderFace(c, { bg: side === 'front' ? '#fffaf2' : '#fdf6ff', els: [] }, side, 256);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({ map: t, roughness: 0.88 });
    };
    blankFront = mk('front');
    blankBack = mk('back');
  }
  return { front: blankFront!, back: blankBack! };
}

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

function applyDissolve(mat: THREE.MeshStandardMaterial, uniform: { value: number }) {
  mat.onBeforeCompile = (sh) => {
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
  mat.customProgramCacheKey = () => 'leitner-dissolve';
  mat.needsUpdate = true;
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOutBack = (t: number) => {
  const c1 = 1.2;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

interface Tween {
  fromPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  toPos: THREE.Vector3 | (() => THREE.Vector3);
  toQuat: THREE.Quaternion | (() => THREE.Quaternion);
  t: number;
  dur: number;
  arc: number;
  ease: (t: number) => number;
  onDone?: () => void;
}

export const TEX_LOW = 320;
export const TEX_HIGH = 1024;

export class CardObject {
  group = new THREE.Group();
  inner = new THREE.Group();
  front: THREE.Mesh;
  back: THREE.Mesh;
  edge: THREE.Mesh;
  mode: CardMode = 'filed';
  body: RAPIER.RigidBody | null = null;
  flipped = false;
  private flipT = 0;
  tween: Tween | null = null;
  texLevel = 0;
  private canvases: { front?: HTMLCanvasElement; back?: HTMLCanvasElement } = {};
  private textures: { front?: THREE.CanvasTexture; back?: THREE.CanvasTexture } = {};
  private mats: { front?: THREE.MeshStandardMaterial; back?: THREE.MeshStandardMaterial } = {};
  hover = 0;
  hoverTarget = 0;
  originBox = 0;
  comp = -1; // compartiment survolé actuellement
  settle = 0;
  freeTime = 0;
  lastVel = new THREE.Vector3();
  opacity = 1;
  raised = false;
  slotIndex = 0;
  zoomBob = Math.random() * 10;
  /** compartiment imposé au rangement (cartes qui tombent du ciel) */
  forceBox: number | undefined = undefined;
  evapT = 0;
  materialize = false;
  celebrate = 0;
  /** 0 = carte entière, 1 = entièrement dissoute */
  dissolve = { value: 0 };
  private dissolving = false;
  private dust: { x: number; y: number; z: number; d: number; c: THREE.Color }[] = [];
  private dustIdx = 0;
  fadeIn = 1;
  /** pose de repos dans la boîte (mise à jour par la mise en page) */
  restPos = new THREE.Vector3();
  restQuat = new THREE.Quaternion();

  /** petite fleur plantée sur le bord des cartes à revoir */
  private flower: THREE.Sprite | null = null;
  private flowerK = 0;

  constructor(public state: CardState, public content: CardContent) {
    const b = blankMats();
    this.front = new THREE.Mesh(GEO.front, b.front);
    this.back = new THREE.Mesh(GEO.back, b.back);
    this.edge = new THREE.Mesh(GEO.edge, edgeMat);
    for (const m of [this.front, this.back, this.edge]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.card = this;
      this.inner.add(m);
    }
    this.group.add(this.inner);
  }

  get id() {
    return this.state.id;
  }

  // ---------- Textures ----------
  setTexLevel(level: 0 | 1 | 2) {
    if (level === this.texLevel) return;
    this.texLevel = level;
    if (level === 0) {
      this.disposeTextures();
      const b = blankMats();
      this.front.material = b.front;
      this.back.material = b.back;
      return;
    }
    this.redraw();
  }

  /** Canvas de la face (créé si besoin) — utilisé par l'éditeur. */
  canvasOf(side: 'front' | 'back') {
    let c = this.canvases[side];
    if (!c) {
      c = document.createElement('canvas');
      this.canvases[side] = c;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      this.textures[side] = tex;
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88 });
      applyDissolve(mat, this.dissolve);
      this.mats[side] = mat;
      (side === 'front' ? this.front : this.back).material = mat;
    }
    return c;
  }

  textureOf(side: 'front' | 'back') {
    return this.textures[side];
  }

  redraw(side?: 'front' | 'back') {
    if (this.texLevel === 0) return;
    const w = this.texLevel === 2 ? TEX_HIGH : TEX_LOW;
    for (const s of side ? [side] : (['front', 'back'] as const)) {
      const c = this.canvasOf(s);
      renderFace(c, this.content[s], s, w);
      const t = this.textures[s]!;
      // le canvas a pu changer de taille : on recrée la texture GPU
      if (t.image.width !== c.width || (t as any)._w !== c.width) {
        (t as any)._w = c.width;
        t.dispose();
      }
      t.needsUpdate = true;
    }
  }

  private disposeTextures() {
    for (const s of ['front', 'back'] as const) {
      this.textures[s]?.dispose();
      this.mats[s]?.dispose();
    }
    this.canvases = {};
    this.textures = {};
    this.mats = {};
  }

  // ---------- Physique ----------
  makeDynamic(physics: Physics) {
    if (this.body) return this.body;
    const p = this.group.position;
    const q = this.group.quaternion;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(p.x, p.y, p.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setLinearDamping(PHYS.linearDamping)
      .setAngularDamping(PHYS.angularDamping)
      .setCcdEnabled(true)
      .setCanSleep(true);
    this.body = physics.world.createRigidBody(desc);
    const col = RAPIER.ColliderDesc.cuboid(CARD.W / 2, CARD.H / 2, CARD.T / 2 + 0.004)
      .setDensity(PHYS.cardDensity)
      .setFriction(0.55)
      .setRestitution(0.15);
    physics.world.createCollider(col, this.body);
    this.lastVel.set(0, 0, 0);
    this.settle = 0;
    this.freeTime = 0;
    return this.body;
  }

  removeBody(physics: Physics) {
    if (this.body) {
      physics.world.removeRigidBody(this.body);
      this.body = null;
    }
  }

  syncFromBody() {
    if (this.body) syncObject(this.group, this.body);
  }

  // ---------- Dissolution ----------
  /** Prépare la dissolution : matériaux propres à la carte + points de poussière. */
  startDissolve() {
    if (!this.dissolving) {
      this.dissolving = true;
      if (this.edge.material === edgeMat) {
        const m = edgeMat.clone();
        applyDissolve(m, this.dissolve);
        this.edge.material = m;
      }
      for (const mesh of [this.front, this.back]) {
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat === blankFront || mat === blankBack) {
          const m = mat.clone();
          applyDissolve(m, this.dissolve);
          mesh.material = m;
        }
      }
    }
    for (const m of [this.front, this.back, this.edge]) m.castShadow = false;
    // échantillons colorés pris sur la face visible
    const pix = this.samplePixels();
    this.dust = [];
    const N = 900;
    for (let i = 0; i < N; i++) {
      const x = (Math.random() - 0.5) * CARD.W;
      const y = (Math.random() - 0.5) * CARD.H;
      const front = Math.random() < 0.8 !== this.flipped;
      const u = front ? x / CARD.W + 0.5 : 0.5 - x / CARD.W;
      const v = 0.5 - y / CARD.H;
      const c = pix(front ? 'front' : 'back', u, v);
      this.dust.push({ x, y, z: (front ? 1 : -1) * (CARD.T / 2 + 0.002), d: dissolveNoise(x, y), c });
    }
    this.dust.sort((a, b) => a.d - b.d);
    this.dustIdx = 0;
  }

  private samplePixels() {
    const cache: Record<string, Uint8ClampedArray | null> = {};
    const W = 48;
    const H = Math.round(W * (CARD.H / CARD.W));
    const paper = { front: new THREE.Color(this.content.front.bg), back: new THREE.Color(this.content.back.bg) };
    return (side: 'front' | 'back', u: number, v: number) => {
      if (!(side in cache)) {
        const src = this.canvases[side];
        if (src && src.width) {
          const c = document.createElement('canvas');
          c.width = W;
          c.height = H;
          const ctx = c.getContext('2d', { willReadFrequently: true })!;
          ctx.drawImage(src, 0, 0, W, H);
          cache[side] = ctx.getImageData(0, 0, W, H).data;
        } else cache[side] = null;
      }
      const d = cache[side];
      if (!d) return paper[side].clone();
      const px = Math.min(W - 1, Math.max(0, Math.floor(u * W)));
      const py = Math.min(H - 1, Math.max(0, Math.floor(v * H)));
      const k = (py * W + px) * 4;
      return new THREE.Color().setRGB(d[k] / 255, d[k + 1] / 255, d[k + 2] / 255, THREE.SRGBColorSpace);
    };
  }

  /** Émet la poussière des zones qui viennent de se dissoudre. */
  emitDust(emit: (p: THREE.Vector3, c: THREE.Color, n: THREE.Vector3) => void) {
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(this.inner.getWorldQuaternion(new THREE.Quaternion()));
    this.inner.updateWorldMatrix(true, false);
    while (this.dustIdx < this.dust.length && this.dust[this.dustIdx].d <= this.dissolve.value) {
      const s = this.dust[this.dustIdx++];
      const p = this.inner.localToWorld(new THREE.Vector3(s.x, s.y, s.z));
      emit(p, s.c, s.z > 0 ? normal : normal.clone().negate());
    }
  }

  endDissolve() {
    this.dissolve.value = 0;
    this.dust = [];
    if (!this.dissolving) return;
    this.dissolving = false;
    if (this.edge.material !== edgeMat) {
      (this.edge.material as THREE.Material).dispose();
      this.edge.material = edgeMat;
    }
    if (this.texLevel === 0) {
      for (const mesh of [this.front, this.back]) {
        const mat = mesh.material as THREE.Material;
        if (mat !== blankFront && mat !== blankBack) mat.dispose();
      }
      const b = blankMats();
      this.front.material = b.front;
      this.back.material = b.back;
    }
    for (const m of [this.front, this.back, this.edge]) m.castShadow = true;
  }

  // ---------- Animations ----------
  tweenTo(
    toPos: THREE.Vector3 | (() => THREE.Vector3),
    toQuat: THREE.Quaternion | (() => THREE.Quaternion),
    dur = 0.6,
    arc = 0,
    onDone?: () => void,
    ease: 'inout' | 'back' = 'inout',
  ) {
    this.tween = {
      fromPos: this.group.position.clone(),
      fromQuat: this.group.quaternion.clone(),
      toPos,
      toQuat,
      t: 0,
      dur,
      arc,
      ease: ease === 'back' ? easeOutBack : easeInOut,
      onDone,
    };
  }

  setFlipped(f: boolean) {
    this.flipped = f;
  }

  setOpacity(o: number) {
    if (o === this.opacity) return;
    this.opacity = o;
    const meshes = [this.front, this.back, this.edge];
    if (o < 1 && this.edge.material === edgeMat) {
      // matériaux propres à la carte pour pouvoir la faire disparaître
      this.edge.material = edgeMat.clone();
      if (this.front.material === blankFront) this.front.material = blankFront!.clone();
      if (this.back.material === blankBack) this.back.material = blankBack!.clone();
    }
    for (const m of meshes) {
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.transparent = o < 1;
      mat.opacity = o;
      mat.depthWrite = o > 0.5;
    }
    this.front.castShadow = this.back.castShadow = this.edge.castShadow = o > 0.4;
  }

  resetMaterialsAfterFade() {
    this.setOpacity(1);
    if (this.edge.material !== edgeMat) {
      (this.edge.material as THREE.Material).dispose();
      this.edge.material = edgeMat;
    }
    if (this.texLevel === 0) {
      const b = blankMats();
      this.front.material = b.front;
      this.back.material = b.back;
    }
  }

  /** Mise à jour visuelle (retournement, survol, interpolations). */
  private updateFlower(dt: number) {
    const want = this.raised && this.mode === 'filed' && !this.tween ? 1 : 0;
    if (want && !this.flower) {
      this.flower = new THREE.Sprite(flowerMaterial());
      this.flower.renderOrder = 2;
      this.group.add(this.flower);
    }
    if (!this.flower) return;
    // décalée selon la place dans la pile, comme les onglets d'un intercalaire
    const u = ((this.slotIndex * 0.382) % 1) * 0.7 - 0.35;
    this.flower.position.set(CARD.W * u, CARD.H / 2 + 0.03, 0.012);
    this.flowerK += (want - this.flowerK) * Math.min(1, dt * (want ? 6 : 12));
    const t = performance.now() / 1000 + this.zoomBob;
    const s = 0.1 * this.flowerK * (1 + Math.sin(t * 2.2) * 0.06);
    this.flower.scale.set(s, s, 1);
    this.flower.material.rotation = Math.sin(t * 1.3) * 0.18;
    this.flower.visible = this.flowerK > 0.02;
  }

  update(dt: number) {
    this.updateFlower(dt);
    const goal = this.flipped ? 1 : 0;
    if (this.flipT !== goal) {
      this.flipT += Math.sign(goal - this.flipT) * dt * 3.2;
      this.flipT = THREE.MathUtils.clamp(this.flipT, 0, 1);
    }
    const e = easeInOut(this.flipT);
    this.inner.rotation.y = e * Math.PI;
    // petit soulèvement pendant le retournement
    const lift = Math.sin(e * Math.PI);
    this.hover += (this.hoverTarget - this.hover) * Math.min(1, dt * 10);
    this.inner.position.set(0, this.hover * 0.06 + lift * 0.03, lift * 0.12);

    if (this.tween) {
      const tw = this.tween;
      tw.t = Math.min(1, tw.t + dt / tw.dur);
      const k = tw.ease(tw.t);
      const tp = typeof tw.toPos === 'function' ? tw.toPos() : tw.toPos;
      const tq = typeof tw.toQuat === 'function' ? tw.toQuat() : tw.toQuat;
      this.group.position.lerpVectors(tw.fromPos, tp, k);
      this.group.position.y += Math.sin(Math.min(1, tw.t) * Math.PI) * tw.arc;
      this.group.quaternion.slerpQuaternions(tw.fromQuat, tq, Math.min(1, k));
      if (tw.t >= 1) {
        this.tween = null;
        this.group.position.copy(tp);
        this.group.quaternion.copy(tq);
        tw.onDone?.();
      }
    }
  }

  dispose(physics: Physics) {
    this.removeBody(physics);
    this.group.removeFromParent();
    this.disposeTextures();
  }
}

let flowerMat: THREE.SpriteMaterial | null = null;
/** Fleur de cerisier dessinée une fois, partagée par toutes les cartes. */
function flowerMaterial(): THREE.SpriteMaterial {
  if (flowerMat) return flowerMat;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.shadowColor = 'rgba(120,60,80,0.35)';
  g.shadowBlur = 8;
  g.shadowOffsetY = 3;
  for (let i = 0; i < 5; i++) {
    g.save();
    g.rotate((i / 5) * Math.PI * 2);
    const grad = g.createLinearGradient(0, -8, 0, -56);
    grad.addColorStop(0, '#f27ea0');
    grad.addColorStop(1, '#ffd3e0');
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(0, -6);
    g.bezierCurveTo(-30, -22, -24, -56, -7, -56);
    g.lineTo(0, -48);
    g.lineTo(7, -56);
    g.bezierCurveTo(24, -56, 30, -22, 0, -6);
    g.fill();
    g.restore();
  }
  g.shadowColor = 'transparent';
  g.fillStyle = '#fff3c4';
  g.beginPath();
  g.arc(0, 0, 11, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#e0a63a';
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    g.beginPath();
    g.arc(Math.cos(a) * 6, Math.sin(a) * 6, 2.4, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  flowerMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  return flowerMat;
}
