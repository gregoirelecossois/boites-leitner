// Outils posés sur la table : crayons, gomme, pioche de cartes vierges.
// Crayons et gomme sont de vrais objets physiques que l'on peut déplacer.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CARD, PENCIL_COLORS } from '../config';
import { matte } from './materials';
import { Physics, RAPIER, syncObject } from './physics';

export const PENCIL = { len: 0.78, r: 0.036, tip: 0.12 };

/** Crayon de couleur : axe local Y, mine en +Y. */
export function buildPencil(color: string): THREE.Group {
  const g = new THREE.Group();
  const bodyLen = PENCIL.len - PENCIL.tip;
  const body = new THREE.Mesh(new THREE.CylinderGeometry(PENCIL.r, PENCIL.r, bodyLen, 6), matte(color, { roughness: 0.55, flatShading: true }));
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

export function buildEraser(): THREE.Group {
  const g = new THREE.Group();
  const pink = new THREE.Mesh(new RoundedBoxGeometry(ERASER.w, ERASER.h, ERASER.d, 3, 0.03), matte('#f7b6c5', { roughness: 0.95 }));
  const sleeve = new THREE.Mesh(new RoundedBoxGeometry(ERASER.w * 0.55, ERASER.h * 1.06, ERASER.d * 1.06, 2, 0.02), matte('#a9c8ee', { roughness: 0.6 }));
  sleeve.position.x = -ERASER.w * 0.2;
  g.add(pink, sleeve);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  return g;
}

export type PropKind = 'pencil' | 'eraser';

export class Prop {
  body: RAPIER.RigidBody;
  held = false;
  respawn = 0;
  constructor(
    public kind: PropKind,
    public group: THREE.Group,
    public color: string,
    physics: Physics,
    public homePos: THREE.Vector3,
    public homeQuat: THREE.Quaternion,
  ) {
    group.traverse((o) => (o.userData.prop = this));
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
    syncObject(this.group, this.body);
  }

  resetHome() {
    this.body.setTranslation({ x: this.homePos.x, y: this.homePos.y + 0.5, z: this.homePos.z }, true);
    const q = this.homeQuat;
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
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
      const pos = new THREE.Vector3(-1.95, ERASER.h / 2 + 0.01, 2.55);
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

  update(dt: number, killY = -2) {
    for (const p of this.list) {
      p.sync();
      if (p.group.position.y < killY) p.resetHome();
    }
    this.pileBounce = Math.max(0, this.pileBounce - dt * 3);
    this.pile.scale.y = 1 + Math.sin(this.pileBounce * Math.PI) * 0.25;
  }
}
