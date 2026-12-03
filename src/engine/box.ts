// La boîte de Leitner : compartiments, séparations, croissance automatique.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BOX, CARD, COMPARTMENTS } from '../config';
import { labelTexture, matte, woodTexture } from './materials';
import { Physics, RAPIER } from './physics';

const N = COMPARTMENTS.length;

export class LeitnerBox {
  group = new THREE.Group();
  readonly innerW = N * BOX.compInnerW + (N - 1) * BOX.wallT;
  readonly outerW = this.innerW + 2 * BOX.wallT;
  depth = BOX.minDepth; // profondeur intérieure (animée)
  targetDepth = BOX.minDepth;
  counts: number[] = new Array(N).fill(0);
  dueCounts: number[] = new Array(N).fill(0);
  private walls = new THREE.Group();
  private wallColliders: RAPIER.Collider[] = [];
  private stackColliders: RAPIER.Collider[] = [];
  private labels: { mesh: THREE.Mesh; tex: THREE.CanvasTexture; pop: number }[] = [];
  private glows: { mesh: THREE.Mesh; level: number; target: number }[] = [];
  private overflow: THREE.Mesh[] = [];
  private matOuter: THREE.MeshStandardMaterial;
  private matInner: THREE.MeshStandardMaterial;
  private matDivider: THREE.MeshStandardMaterial;
  private builtDepth = -1;
  onResize?: () => void;

  constructor(private physics: Physics) {
    const wood = woodTexture('#f4dccf', '#b98a73');
    wood.repeat.set(2, 1);
    this.matOuter = matte('#f7d9d3', { map: wood });
    const wood2 = woodTexture('#f6ead9', '#c59f7a');
    this.matInner = matte('#efe0cc', { map: wood2 });
    this.matDivider = matte('#f8ecdb', { map: wood2 });
    this.group.add(this.walls);

    for (let i = 0; i < N; i++) {
      // étiquettes sur la face avant
      const tex = labelTexture(() => {}, 256, 160);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.3875), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.7 }));
      mesh.position.set(this.compX(i), BOX.floorT + BOX.wallH * 0.48, BOX.frontZ + 0.003);
      this.group.add(mesh);
      this.labels.push({ mesh, tex, pop: 0 });
      // lueur au fond du compartiment pendant le survol d'une carte
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(BOX.compInnerW * 0.96, 1),
        new THREE.MeshBasicMaterial({ color: COMPARTMENTS[i].color, transparent: true, opacity: 0, depthWrite: false }),
      );
      glow.rotation.x = -Math.PI / 2;
      glow.renderOrder = 2;
      this.group.add(glow);
      this.glows.push({ mesh: glow, level: 0, target: 0 });
      // bloc représentant les cartes non dessinées individuellement (très grosses piles)
      const ov = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), matte('#fbf4ea'));
      ov.visible = false;
      ov.castShadow = ov.receiveShadow = true;
      this.group.add(ov);
      this.overflow.push(ov);
      this.drawLabel(i);
    }
    this.rebuild(true);
  }

  get frontInnerZ() {
    return BOX.frontZ - BOX.wallT;
  }
  get backInnerZ() {
    return this.frontInnerZ - this.depth;
  }
  get floorY() {
    return BOX.floorT;
  }
  get wallTopY() {
    return BOX.floorT + BOX.wallH;
  }
  compX(i: number) {
    return -this.innerW / 2 + BOX.compInnerW / 2 + i * (BOX.compInnerW + BOX.wallT);
  }
  compAt(x: number): number {
    const lx = x + this.innerW / 2;
    if (lx < -0.02 || lx > this.innerW + 0.02) return -1;
    return THREE.MathUtils.clamp(Math.floor(lx / (BOX.compInnerW + BOX.wallT)), 0, N - 1);
  }
  isInside(p: THREE.Vector3, margin = 0.05) {
    return (
      Math.abs(p.x) < this.innerW / 2 + margin &&
      p.z < this.frontInnerZ + margin &&
      p.z > this.frontInnerZ - this.targetDepth - margin &&
      p.y < this.wallTopY + CARD.H * 1.6
    );
  }

  /** Pose d'une carte rangée : idx 0 = devant. */
  slot(i: number, idx: number, raised: boolean, out = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() }) {
    const z = this.frontInnerZ - BOX.margin * 0.55 - idx * BOX.spacing;
    const y = this.floorY + (CARD.H / 2) * Math.cos(BOX.lean) + (raised ? BOX.dueRaise : 0) + 0.002;
    out.pos.set(this.compX(i), y, z + Math.sin(BOX.lean) * (CARD.H / 2) * -0.5);
    out.quat.setFromEuler(new THREE.Euler(BOX.lean, 0, 0));
    return out;
  }

  setCounts(counts: number[], due: number[]) {
    const changed = counts.some((c, i) => c !== this.counts[i]) || due.some((c, i) => c !== this.dueCounts[i]);
    this.counts = counts.slice();
    this.dueCounts = due.slice();
    const maxC = Math.max(...counts, 0);
    const td = Math.max(BOX.minDepth, BOX.margin * 1.6 + maxC * BOX.spacing + 0.15);
    if (Math.abs(td - this.targetDepth) > 1e-4) {
      this.targetDepth = td;
      this.rebuildColliders();
    }
    if (changed) for (let i = 0; i < N; i++) this.drawLabel(i);
    this.rebuildStacks();
    this.layoutOverflow();
  }

  highlight(i: number) {
    this.glows.forEach((g, k) => (g.target = k === i ? 1 : 0));
  }
  pop(i: number) {
    if (this.labels[i]) this.labels[i].pop = 1;
  }

  private drawLabel(i: number) {
    const L = this.labels[i];
    const c = L.tex.image as HTMLCanvasElement;
    const ctx = c.getContext('2d')!;
    const w = c.width;
    const h = c.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = COMPARTMENTS[i].color;
    ctx.beginPath();
    ctx.roundRect(8, 8, w - 16, h - 16, 34);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#5a4560';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 70px Nunito, sans-serif';
    ctx.fillText(COMPARTMENTS[i].label, w * 0.3, h * 0.5);
    ctx.font = '700 38px Nunito, sans-serif';
    ctx.fillText(String(this.counts[i]), w * 0.7, h * 0.38);
    ctx.font = '600 24px Nunito, sans-serif';
    const due = this.dueCounts[i];
    ctx.fillStyle = due ? '#c4456a' : 'rgba(90,69,96,0.6)';
    ctx.fillText(due ? `${due} à voir` : this.counts[i] > 1 ? 'cartes' : 'carte', w * 0.7, h * 0.7);
    L.tex.needsUpdate = true;
  }

  private rebuild(physicsToo: boolean) {
    const d = this.depth;
    this.walls.clear();
    const { wallT, wallH, floorT, frontZ } = BOX;
    const outerD = d + 2 * wallT;
    const cz = frontZ - outerD / 2;
    const add = (w: number, h: number, dd: number, x: number, y: number, z: number, mat: THREE.Material, r = 0.02) => {
      const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, dd, 2, Math.min(r, w / 2.2, h / 2.2, dd / 2.2)), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.receiveShadow = true;
      this.walls.add(m);
    };
    add(this.outerW, floorT, outerD, 0, floorT / 2, cz, this.matOuter, 0.03);
    add(this.innerW, 0.004, d, 0, floorT + 0.002, cz, this.matInner, 0.001);
    add(this.outerW, wallH + floorT, wallT, 0, (wallH + floorT) / 2, frontZ - wallT / 2, this.matOuter);
    add(this.outerW, wallH + floorT, wallT, 0, (wallH + floorT) / 2, frontZ - outerD + wallT / 2, this.matOuter);
    add(wallT, wallH + floorT, outerD, -this.outerW / 2 + wallT / 2, (wallH + floorT) / 2, cz, this.matOuter);
    add(wallT, wallH + floorT, outerD, this.outerW / 2 - wallT / 2, (wallH + floorT) / 2, cz, this.matOuter);
    for (let i = 0; i < N - 1; i++) {
      const x = -this.innerW / 2 + (i + 1) * BOX.compInnerW + i * wallT + wallT / 2;
      add(wallT * 0.8, wallH * 0.92, d, x, floorT + (wallH * 0.92) / 2, cz, this.matDivider, 0.012);
    }
    for (let i = 0; i < N; i++) {
      const g = this.glows[i];
      g.mesh.scale.y = d * 0.96;
      g.mesh.position.set(this.compX(i), floorT + 0.006, cz);
    }
    this.builtDepth = d;
    if (physicsToo) this.rebuildColliders();
  }

  private rebuildColliders() {
    for (const c of this.wallColliders) this.physics.removeCollider(c);
    this.wallColliders = [];
    const d = this.targetDepth;
    const { wallT, wallH, floorT, frontZ } = BOX;
    const outerD = d + 2 * wallT;
    const cz = frontZ - outerD / 2;
    const P = this.physics;
    const hy = (wallH + floorT) / 2;
    this.wallColliders.push(
      P.fixedBox(this.outerW / 2, floorT / 2, outerD / 2, { x: 0, y: floorT / 2, z: cz }),
      P.fixedBox(this.outerW / 2, hy, wallT / 2, { x: 0, y: hy, z: frontZ - wallT / 2 }),
      P.fixedBox(this.outerW / 2, hy, wallT / 2, { x: 0, y: hy, z: frontZ - outerD + wallT / 2 }),
      P.fixedBox(wallT / 2, hy, outerD / 2, { x: -this.outerW / 2 + wallT / 2, y: hy, z: cz }),
      P.fixedBox(wallT / 2, hy, outerD / 2, { x: this.outerW / 2 - wallT / 2, y: hy, z: cz }),
    );
    for (let i = 0; i < N - 1; i++) {
      const x = -this.innerW / 2 + (i + 1) * BOX.compInnerW + i * wallT + wallT / 2;
      this.wallColliders.push(P.fixedBox(wallT * 0.4, (wallH * 0.92) / 2, d / 2, { x, y: floorT + (wallH * 0.92) / 2, z: cz }));
    }
  }

  /** Volume approximatif des cartes rangées, pour que les cartes lâchées s'y posent. */
  private rebuildStacks() {
    for (const c of this.stackColliders) this.physics.removeCollider(c);
    this.stackColliders = [];
    for (let i = 0; i < N; i++) {
      const n = this.counts[i];
      if (!n) continue;
      const z0 = this.frontInnerZ - BOX.margin * 0.55 + 0.02;
      const z1 = z0 - (n - 1) * BOX.spacing - 0.04;
      const hz = Math.max(0.02, (z0 - z1) / 2);
      const hy = (CARD.H * Math.cos(BOX.lean)) / 2;
      this.stackColliders.push(this.physics.fixedBox(BOX.compInnerW / 2 - 0.02, hy, hz, { x: this.compX(i), y: this.floorY + hy, z: (z0 + z1) / 2 }, undefined, 0.9));
    }
  }

  private layoutOverflow() {
    for (let i = 0; i < N; i++) {
      const extra = this.counts[i] - BOX.maxVisiblePerComp;
      const ov = this.overflow[i];
      ov.visible = extra > 0;
      if (!ov.visible) continue;
      const s0 = this.slot(i, BOX.maxVisiblePerComp, false);
      const len = extra * BOX.spacing;
      ov.scale.set(CARD.W, CARD.H * 0.985, len);
      ov.position.set(s0.pos.x, this.floorY + (CARD.H * 0.985) / 2, s0.pos.z - len / 2 + BOX.spacing / 2);
    }
  }

  update(dt: number) {
    if (Math.abs(this.targetDepth - this.depth) > 0.0005) {
      this.depth += (this.targetDepth - this.depth) * Math.min(1, dt * 4);
      if (Math.abs(this.targetDepth - this.depth) < 0.002) this.depth = this.targetDepth;
      this.rebuild(false);
      this.onResize?.();
    }
    for (const g of this.glows) {
      g.level += (g.target - g.level) * Math.min(1, dt * 8);
      (g.mesh.material as THREE.MeshBasicMaterial).opacity = g.level * 0.75;
    }
    for (const L of this.labels) {
      L.pop = Math.max(0, L.pop - dt * 2.5);
      const s = 1 + Math.sin(L.pop * Math.PI) * 0.18;
      L.mesh.scale.setScalar(s);
    }
  }
}
