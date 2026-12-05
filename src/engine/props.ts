// Outils posés sur la table : crayons, gomme, pioche de cartes vierges.
// Crayons et gomme sont de vrais objets physiques que l'on peut déplacer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CARD, PENCIL_COLORS } from '../config';
import { matte } from './materials';
import { applyDissolve, dissolveNoise } from './dissolve';
import { Physics, RAPIER, syncObject } from './physics';

export const PENCIL = { len: 0.78, r: 0.036, tip: 0.12 };

/** Crayon de couleur : axe local Y, mine en +Y. */
export function buildPencil(color: string): THREE.Group {
  const g = new THREE.Group();
  const bodyLen = PENCIL.len - PENCIL.tip;
  // corps ouvert aux deux bouts : son disque du bas était dans le même plan que celui de l'embout
  // blanc (les deux se disputaient les pixels et le bout scintillait) ; celui du haut est caché par le bois
  const body = new THREE.Mesh(new THREE.CylinderGeometry(PENCIL.r, PENCIL.r, bodyLen, 6, 1, true), matte(color, { roughness: 0.55, flatShading: true }));
  body.position.y = -PENCIL.tip / 2;
  const wood = new THREE.Mesh(new THREE.CylinderGeometry(0.012, PENCIL.r, PENCIL.tip * 0.75, 6), matte('#f3d3a8'));
  wood.position.y = bodyLen / 2 - PENCIL.tip / 2 + (PENCIL.tip * 0.75) / 2;
  const lead = new THREE.Mesh(new THREE.ConeGeometry(0.012, PENCIL.tip * 0.25, 6), matte(color, { roughness: 0.4 }));
  lead.position.y = bodyLen / 2 - PENCIL.tip / 2 + PENCIL.tip * 0.75 + (PENCIL.tip * 0.25) / 2;
  const cap = new THREE.Mesh(new THREE.CylinderGeometry(PENCIL.r * 0.98, PENCIL.r * 0.98, 0.03, 6), matte('#fff6ea'));
  cap.position.y = -PENCIL.len / 2 + 0.015;
  g.add(body, wood, lead, cap);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}

export const ERASER = { w: 0.34, h: 0.11, d: 0.17 };

/** Gomme d'une seule pièce : même volume partout, rose d'un côté, bleue de l'autre. */
export function buildEraser(): THREE.Group {
  const g = new THREE.Group();
  const mat = matte('#ffffff', { roughness: 0.9 });
  const split = -ERASER.w / 2 + ERASER.w * 0.45; // la partie bleue couvre 45 % de la longueur
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vEraserX;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEraserX = position.x;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vEraserX;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float eB = 1.0 - smoothstep(${(split - 0.002).toFixed(4)}, ${(split + 0.002).toFixed(4)}, vEraserX);
        vec3 ePink = vec3(0.930, 0.468, 0.552);
        vec3 eBlue = vec3(0.397, 0.578, 0.855);
        diffuseColor.rgb *= mix(ePink, eBlue, eB);
        // fine ligne plus sombre à la jonction des deux couleurs
        diffuseColor.rgb *= 1.0 - 0.12 * (1.0 - smoothstep(0.0, 0.004, abs(vEraserX - ${split.toFixed(4)})));`,
      );
  };
  mat.customProgramCacheKey = () => 'leitner-eraser';
  const body = new THREE.Mesh(new RoundedBoxGeometry(ERASER.w, ERASER.h, ERASER.d, 3, 0.03), mat);
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  return g;
}

export type PropKind = 'pencil' | 'eraser';

/** Petits points pris à la surface de l'objet, pour la poussière d'évaporation. */
interface DustSeed {
  mesh: THREE.Mesh;
  local: THREE.Vector3;
  d: number;
  c: THREE.Color;
}

export class Prop {
  body: RAPIER.RigidBody;
  held = false;
  /** 'live' : sur la table ; 'evap' : se défait en poussière ; 'appear' : se recompose chez lui */
  phase: 'live' | 'evap' | 'appear' = 'live';
  /** temps depuis le dernier mouvement « à la main » (lâché, lancé, poussé) */
  sinceActive = 99;
  dissolve = { value: 0 };
  private evapT = 0;
  private seeds: DustSeed[] = [];
  private seedIdx = 0;
  private meshes: THREE.Mesh[] = [];
  constructor(
    public kind: PropKind,
    public group: THREE.Group,
    public color: string,
    private physics: Physics,
    public homePos: THREE.Vector3,
    public homeQuat: THREE.Quaternion,
  ) {
    group.traverse((o) => {
      o.userData.prop = this;
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        this.meshes.push(m);
        applyDissolve(m.material as THREE.MeshStandardMaterial, this.dissolve);
      }
    });
    group.position.copy(homePos);
    group.quaternion.copy(homeQuat);
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(homePos.x, homePos.y, homePos.z)
      .setRotation({ x: homeQuat.x, y: homeQuat.y, z: homeQuat.z, w: homeQuat.w })
      .setLinearDamping(0.4)
      .setAngularDamping(kind === 'pencil' ? 2.5 : 1.2)
      .setCcdEnabled(true);
    this.body = physics.world.createRigidBody(desc);
    let col: RAPIER.ColliderDesc;
    if (kind === 'pencil') {
      // prisme hexagonal (roule un peu, mais pas trop)
      const pts: number[] = [];
      for (const y of [-PENCIL.len / 2, PENCIL.len / 2 - PENCIL.tip]) {
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2;
          pts.push(Math.cos(a) * PENCIL.r, y, Math.sin(a) * PENCIL.r);
        }
      }
      pts.push(0, PENCIL.len / 2, 0);
      col = RAPIER.ColliderDesc.convexHull(new Float32Array(pts))!;
    } else col = RAPIER.ColliderDesc.cuboid(ERASER.w / 2, ERASER.h / 2, ERASER.d / 2);
    col.setDensity(kind === 'pencil' ? 2 : 1.5).setFriction(0.8).setRestitution(0.2);
    physics.world.createCollider(col, this.body);
  }

  sync() {
    if (this.phase === 'live') syncObject(this.group, this.body);
  }

  get speed() {
    const v = this.body.linvel();
    return Math.hypot(v.x, v.y, v.z);
  }

  /** Orientation « bien posée » à viser quand on le tient : même cap, à plat, penchée par l'élan. */
  holdQuat(vel: THREE.Vector3Like): THREE.Quaternion {
    const q = this.group.quaternion;
    let base: THREE.Quaternion;
    if (this.kind === 'pencil') {
      const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      axis.y = 0;
      if (axis.lengthSq() < 1e-4) axis.set(0, 0, -1);
      base = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize());
    } else {
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      base = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(-fwd.z, fwd.x), 0));
    }
    const sway = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(THREE.MathUtils.clamp(vel.z * 0.07, -0.5, 0.5), 0, THREE.MathUtils.clamp(-vel.x * 0.07, -0.5, 0.5)),
    );
    return sway.multiply(base);
  }

  /** L'objet est sorti de l'écran : il se défait en poussière là où il est. */
  evaporate() {
    if (this.phase !== 'live') return;
    this.phase = 'evap';
    this.held = false;
    this.evapT = 0;
    this.body.setEnabled(false);
    this.group.updateMatrixWorld(true);
    this.seeds = [];
    for (const m of this.meshes) {
      m.castShadow = false;
      const pos = m.geometry.attributes.position;
      const col = (m.material as THREE.MeshStandardMaterial).color.clone();
      if (this.kind === 'eraser') col.set('#f3b4c6');
      const n = Math.min(260, pos.count * 2);
      for (let i = 0; i < n; i++) {
        const k = Math.floor(Math.random() * pos.count);
        const local = new THREE.Vector3(pos.getX(k), pos.getY(k), pos.getZ(k));
        const c = this.kind === 'eraser' && local.x < -ERASER.w * 0.05 ? new THREE.Color('#a9c8ee') : col;
        this.seeds.push({ mesh: m, local, d: dissolveNoise(local.x, local.y), c });
      }
    }
    this.seeds.sort((a, b) => a.d - b.d);
    this.seedIdx = 0;
  }

  /**
   * Avance l'évaporation / la recomposition.
   * Renvoie 'home' au moment où l'objet réapparaît à sa place.
   */
  updateFade(dt: number, emit: (p: THREE.Vector3, c: THREE.Color, n: THREE.Vector3) => void, sparkle: (p: THREE.Vector3) => void): 'home' | null {
    if (this.phase === 'evap') {
      this.evapT += dt;
      const k = Math.min(1, this.evapT / 1.3);
      this.dissolve.value = 0.02 + k * (2 - k);
      this.group.position.y += dt * 0.04;
      this.group.updateMatrixWorld(true);
      const up = new THREE.Vector3(0, 1, 0);
      while (this.seedIdx < this.seeds.length && this.seeds[this.seedIdx].d <= this.dissolve.value) {
        const s = this.seeds[this.seedIdx++];
        emit(s.mesh.localToWorld(s.local.clone()), s.c, up);
      }
      if (this.evapT > 1.7) {
        this.phase = 'appear';
        this.dissolve.value = 1;
        this.goHome();
        return 'home';
      }
    } else if (this.phase === 'appear') {
      this.dissolve.value = Math.max(0, this.dissolve.value - dt * 1.2);
      if (Math.random() < 0.5) sparkle(this.group.position.clone().add(new THREE.Vector3(0, 0.08, 0)));
      if (this.dissolve.value <= 0) {
        this.phase = 'live';
        this.body.setEnabled(true);
        this.body.wakeUp();
        for (const m of this.meshes) m.castShadow = true;
      }
    }
    return null;
  }

  private goHome() {
    const p = this.homePos;
    const q = this.homeQuat;
    this.body.setTranslation({ x: p.x, y: p.y, z: p.z }, false);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, false);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, false);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, false);
    this.group.position.copy(p);
    this.group.quaternion.copy(q);
    this.sinceActive = 99;
  }
}

export class Props {
  group = new THREE.Group();
  list: Prop[] = [];
  pile: THREE.Group;
  private pileTop: THREE.Mesh;
  private pileBounce = 0;

  constructor(physics: Physics) {
    // plumier en bois (plateau à rebords)
    const tray = new THREE.Group();
    const wood = matte('#e9c9a6');
    const base = new THREE.Mesh(new RoundedBoxGeometry(1.15, 0.05, 1.35, 2, 0.02), wood);
    base.position.y = 0.025;
    tray.add(base);
    const rims: Array<[number, number, number, number, number]> = [
      [1.15, 0.1, 0.05, 0, 0.65],
      [1.15, 0.1, 0.05, 0, -0.65],
      [0.05, 0.1, 1.35, 0.55, 0],
      [0.05, 0.1, 1.35, -0.55, 0],
    ];
    const tx = -3.35;
    const tz = 2.45;
    for (const [w, h, d, x, z] of rims) {
      const r = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, 0.02), wood);
      r.position.set(x, 0.05 + h / 2 - 0.02, z);
      tray.add(r);
      physics.fixedBox(w / 2, h / 2, d / 2, { x: tx + x, y: 0.08, z: tz + z });
    }
    physics.fixedBox(0.575, 0.025, 0.675, { x: tx, y: 0.025, z: tz });
    tray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
    tray.position.set(tx, 0, tz);
    tray.rotation.y = 0;
    this.group.add(tray);

    // crayons alignés dans le plumier
    PENCIL_COLORS.forEach((c, i) => {
      const g = buildPencil(c.value);
      const pos = new THREE.Vector3(tx - 0.42 + i * 0.14, 0.1 + PENCIL.r, tz + (i % 2) * 0.06 - 0.03);
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      const p = new Prop('pencil', g, c.value, physics, pos, quat);
      this.group.add(g);
      this.list.push(p);
    });
    // gomme
    {
      const g = buildEraser();
      // posée sur le tapis (2 cm d'épaisseur)
      const pos = new THREE.Vector3(-1.95, ERASER.h / 2 + 0.025, 2.55);
      const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.4, 0));
      const p = new Prop('eraser', g, '#f7b6c5', physics, pos, quat);
      this.group.add(g);
      this.list.push(p);
    }

    // pioche de cartes vierges
    this.pile = new THREE.Group();
    const geo = new RoundedBoxGeometry(CARD.W, CARD.T * 1.4, CARD.H, 1, 0.006);
    const cols = ['#fffaf2', '#fdf2f5', '#fffaf2', '#f6f1ff'];
    let top!: THREE.Mesh;
    for (let i = 0; i < 9; i++) {
      const m = new THREE.Mesh(geo, matte(cols[i % cols.length], { roughness: 0.9 }));
      m.position.set((Math.random() - 0.5) * 0.04, CARD.T * 1.4 * (i + 0.5), (Math.random() - 0.5) * 0.04);
      m.rotation.y = (Math.random() - 0.5) * 0.12;
      m.castShadow = m.receiveShadow = true;
      m.userData.pile = true;
      this.pile.add(m);
      top = m;
    }
    // étiquette « + » sur la carte du dessus
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 164;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fffaf2';
    ctx.fillRect(0, 0, 256, 164);
    ctx.strokeStyle = 'rgba(232,128,150,0.5)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.lineTo(256, 22);
    ctx.stroke();
    ctx.fillStyle = '#e0849c';
    ctx.font = '700 80px Nunito, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', 128, 92);
    ctx.font = '600 20px Nunito, sans-serif';
    ctx.fillText('nouvelle carte', 128, 140);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const label = new THREE.Mesh(new THREE.PlaneGeometry(CARD.W * 0.96, CARD.H * 0.96), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }));
    label.rotation.x = -Math.PI / 2;
    label.position.y = CARD.T * 0.71;
    label.userData.pile = true;
    top.add(label);
    this.pileTop = top;
    this.pile.position.set(3.25, 0, 2.5);
    this.pile.rotation.y = -0.12;
    this.group.add(this.pile);
    physics.fixedBox(CARD.W / 2, CARD.T * 7, CARD.H / 2, { x: 3.25, y: CARD.T * 6, z: 2.5 });
  }

  get pileTopWorld(): THREE.Vector3 {
    return this.pileTop.getWorldPosition(new THREE.Vector3());
  }

  bouncePile() {
    this.pileBounce = 1;
  }

  /**
   * isOffScreen : vrai si le point est hors du cadre de l'écran.
   * Un outil qui sort de l'écran (lancé, poussé, tombé) s'évapore puis revient à sa place.
   */
  update(
    dt: number,
    isOffScreen: (p: THREE.Vector3) => boolean,
    fx: { emit: (p: THREE.Vector3, c: THREE.Color, n: THREE.Vector3) => void; sparkle: (p: THREE.Vector3) => void; onEvaporate: () => void; onHome: () => void },
  ) {
    for (const p of this.list) {
      p.sync();
      if (p.phase === 'live') {
        // « actif » : tenu, lâché ou lancé à l'instant, ou encore en train de rouler après ça
        const moving = p.speed > 0.15;
        if (p.held || (moving && p.sinceActive < 1.5)) p.sinceActive = 0;
        else p.sinceActive += dt;
        const pushed = moving && p.group.position.distanceTo(p.homePos) > 0.4;
        // seulement s'il vient de bouger : faire glisser la vue ne fait rien disparaître
        const out = p.group.position.y < -0.6 || (!p.held && (p.sinceActive < 1.5 || pushed) && isOffScreen(p.group.position));
        if (out) {
          p.evaporate();
          fx.onEvaporate();
        }
      } else if (p.updateFade(dt, fx.emit, fx.sparkle) === 'home') fx.onHome();
    }
    this.pileBounce = Math.max(0, this.pileBounce - dt * 3);
    this.pile.scale.y = 1 + Math.sin(this.pileBounce * Math.PI) * 0.25;
  }
}
