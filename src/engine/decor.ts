// Décor cosy minimaliste : table, bonsaï en fleurs, chat endormi, thé fumant, pétales.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { matte, softDotTexture, woodTexture } from './materials';
import { Physics } from './physics';

export const TABLE = { halfW: 8.5, front: 4.2, back: -9, top: 0 };

export class Decor {
  group = new THREE.Group();
  back = new THREE.Group(); // éléments placés derrière la boîte (suivent sa croissance)
  cat: THREE.Group;
  private catBody!: THREE.Mesh;
  private catHead!: THREE.Group;
  private tail!: THREE.Mesh;
  private bonsaiFoliage: THREE.Object3D[] = [];
  private steam: THREE.Sprite[] = [];
  private petals!: THREE.InstancedMesh;
  private petalData: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; s: number; w: number }[] = [];
  private hearts: { s: THREE.Sprite; t: number }[] = [];
  private t = 0;
  mug: THREE.Group;
  catPet = 0;
  bonsai!: THREE.Group;
  private shake = 0;
  private ears: THREE.Mesh[] = [];
  private eyesClosed: THREE.Object3D[] = [];
  private eyesOpen: THREE.Object3D[] = [];
  private mood: { kind: string; t: number } | null = null;
  private headLift = 0;
  private leaves!: THREE.InstancedMesh;
  private blossoms!: THREE.InstancedMesh;
  private flying: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; spin: THREE.Vector3; life: number; leaf: boolean; slot: number; w: number }[] = [];
  private bubbles: { s: THREE.Sprite; t: number; base: number }[] = [];
  private backColliders: { c: import('./physics').RAPIER.Collider; z: number }[] = [];

  constructor(private physics: Physics) {
    this.group.add(this.back);
    this.buildTable();
    this.buildBonsai();
    this.cat = this.buildCat();
    this.mug = this.buildMug();
    this.buildPebbles();
    this.buildPetals();
  }

  private buildTable() {
    const wood = woodTexture('#f0d6bd', '#b98463', 40);
    wood.repeat.set(3, 2);
    const d = TABLE.front - TABLE.back;
    const top = new THREE.Mesh(new RoundedBoxGeometry(TABLE.halfW * 2, 0.4, d, 3, 0.12), matte('#efd3bb', { map: wood }));
    top.position.set(0, -0.2, (TABLE.front + TABLE.back) / 2);
    top.receiveShadow = true;
    this.group.add(top);
    this.physics.fixedBox(TABLE.halfW, 0.2, d / 2, { x: 0, y: -0.2, z: (TABLE.front + TABLE.back) / 2 }, undefined, 0.8);
    // tapis de bureau (feutrine rose) sous la boîte
    const mat = new THREE.Mesh(new RoundedBoxGeometry(9.2, 0.02, 4.2, 2, 0.01), matte('#f6d0d4'));
    mat.position.set(0, 0.01, 0.6);
    mat.receiveShadow = true;
    this.group.add(mat);
  }

  private buildBonsai() {
    const g = new THREE.Group();
    // pot en céramique bleu pâle
    const pot = new THREE.Mesh(new RoundedBoxGeometry(1.3, 0.38, 0.8, 3, 0.08), matte('#b9d3e9', { roughness: 0.5 }));
    pot.position.y = 0.19;
    const soil = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.04, 0.66), matte('#8f6f5c'));
    soil.position.y = 0.37;
    const moss = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 6), matte('#a9cf9b', { flatShading: true }));
    moss.scale.set(1.4, 0.35, 1);
    moss.position.set(0.25, 0.39, 0.1);
    g.add(pot, soil, moss);
    const pts = [
      new THREE.Vector3(0, 0.36, 0),
      new THREE.Vector3(0.12, 0.7, 0.02),
      new THREE.Vector3(-0.2, 1.05, 0),
      new THREE.Vector3(0.05, 1.35, -0.05),
      new THREE.Vector3(0.35, 1.55, 0),
    ];
    const trunkMat = matte('#8c6a5a');
    const trunk = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.075, 8), trunkMat);
    const branch = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(-0.15, 1.0, 0), new THREE.Vector3(-0.5, 1.15, 0.05), new THREE.Vector3(-0.75, 1.12, 0)]), 12, 0.035, 6),
      trunkMat,
    );
    g.add(trunk, branch);
    const pinks = ['#f7c3d0', '#f4a9bd', '#fbd6e0', '#f9b8c8'];
    const clusters: Array<[number, number, number, number]> = [
      [0.4, 1.62, 0, 0.32],
      [0.05, 1.5, -0.1, 0.28],
      [-0.75, 1.2, 0, 0.26],
      [0.65, 1.45, 0.08, 0.22],
      [-0.3, 1.4, 0.12, 0.2],
    ];
    clusters.forEach(([x, y, z, r], i) => {
      const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), matte(pinks[i % pinks.length], { flatShading: true }));
      m.scale.set(1.35, 0.7, 1.05);
      m.position.set(x, y, z);
      m.castShadow = true;
      m.userData.base = m.position.clone();
      this.bonsaiFoliage.push(m);
      g.add(m);
    });
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
    g.position.set(-3.1, 0, -0.9);
    g.rotation.y = 0.25;
    g.traverse((o) => (o.userData.bonsai = true));
    this.bonsai = g;
    this.back.add(g);
    // feuilles et pétales qui s'envolent quand on touche l'arbre
    const leafGeo = new THREE.CircleGeometry(0.055, 6);
    leafGeo.scale(0.55, 1.2, 1);
    this.leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: '#9fcf8f', side: THREE.DoubleSide, roughness: 0.7 }), 40);
    const petalGeo = new THREE.CircleGeometry(0.05, 5);
    petalGeo.scale(1, 0.7, 1);
    this.blossoms = new THREE.InstancedMesh(petalGeo, new THREE.MeshStandardMaterial({ color: '#f7b3c6', side: THREE.DoubleSide, roughness: 0.7 }), 80);
    for (const im of [this.leaves, this.blossoms]) {
      im.count = 0;
      im.frustumCulled = false;
      this.group.add(im);
    }
    this.backColliders.push({ c: this.physics.fixedBox(0.65, 0.2, 0.4, { x: -3.1, y: 0.2, z: -0.9 }), z: -0.9 });
  }

  private buildCat(): THREE.Group {
    const g = new THREE.Group();
    const fur = matte('#f6dcc0');
    const fur2 = matte('#eebf94');
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), fur);
    body.scale.set(1.25, 0.62, 0.95);
    body.position.y = 0.3;
    this.catBody = body;
    const head = new THREE.Group();
    const skull = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 14), fur);
    skull.scale.set(1.1, 0.9, 1);
    const earGeo = new THREE.ConeGeometry(0.09, 0.16, 4);
    const e1 = new THREE.Mesh(earGeo, fur2);
    e1.position.set(-0.15, 0.22, 0);
    e1.rotation.z = 0.35;
    const e2 = e1.clone();
    e2.position.x = 0.15;
    e2.rotation.z = -0.35;
    this.ears = [e1, e2];
    const eyeMat = matte('#6b5563');
    const eyeGeo = new THREE.TorusGeometry(0.045, 0.012, 6, 12, Math.PI);
    const eye1 = new THREE.Mesh(eyeGeo, eyeMat);
    eye1.position.set(-0.1, 0.0, 0.25);
    eye1.rotation.z = Math.PI;
    const eye2 = eye1.clone();
    eye2.position.x = 0.1;
    this.eyesClosed = [eye1, eye2];
    // yeux ouverts (quand il miaule)
    for (const x of [-0.1, 0.1]) {
      const e = new THREE.Group();
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), eyeMat);
      ball.scale.set(1, 1.15, 0.5);
      const shine = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), matte('#ffffff'));
      shine.position.set(0.016, 0.02, 0.022);
      e.add(ball, shine);
      e.position.set(x, 0.01, 0.245);
      e.visible = false;
      this.eyesOpen.push(e);
      head.add(e);
    }
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), matte('#f29bb0'));
    nose.position.set(0, -0.06, 0.27);
    const blush = matte('#f7b5c4');
    const b1 = new THREE.Mesh(new THREE.CircleGeometry(0.04, 12), blush);
    b1.position.set(-0.17, -0.06, 0.235);
    b1.rotation.y = -0.4;
    const b2 = b1.clone();
    b2.position.x = 0.17;
    b2.rotation.y = 0.4;
    head.add(skull, e1, e2, eye1, eye2, nose, b1, b2);
    head.position.set(0.52, 0.3, 0.22);
    head.rotation.set(0.1, -0.5, 0.25);
    this.catHead = head;
    const tail = new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3([new THREE.Vector3(-0.55, 0.15, 0), new THREE.Vector3(-0.6, 0.1, 0.35), new THREE.Vector3(-0.2, 0.07, 0.55), new THREE.Vector3(0.25, 0.07, 0.5)]),
        20,
        0.07,
        8,
      ),
      fur2,
    );
    this.tail = tail;
    const stripe = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 8, 0, Math.PI * 2, 0, 0.6), fur2);
    stripe.scale.set(1.0, 0.5, 0.8);
    stripe.position.y = 0.33;
    body.add(stripe);
    stripe.position.set(0, 0.06, 0);
    stripe.scale.set(0.85, 0.85, 0.85);
    // coussin
    const cushion = new THREE.Mesh(new RoundedBoxGeometry(1.7, 0.16, 1.3, 4, 0.08), matte('#e8c7e6'));
    cushion.position.y = 0.08;
    g.add(cushion, body, head, tail);
    body.position.y = 0.34;
    head.position.y = 0.36;
    tail.position.y = 0.12;
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = o.receiveShadow = true;
        o.userData.cat = true;
      }
    });
    g.position.set(3.2, 0, -0.95);
    g.rotation.y = -0.35;
    g.scale.setScalar(0.95);
    this.back.add(g);
    this.backColliders.push({ c: this.physics.fixedBox(0.85, 0.35, 0.65, { x: 3.2, y: 0.35, z: -0.95 }), z: -0.95 });
    return g;
  }

  private buildMug(): THREE.Group {
    const g = new THREE.Group();
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.42, 24, 1, true), matte('#fbe3b5', { side: THREE.DoubleSide, roughness: 0.45 }));
    mug.position.y = 0.21;
    const bottom = new THREE.Mesh(new THREE.CircleGeometry(0.2, 24), matte('#fbe3b5'));
    bottom.rotation.x = -Math.PI / 2;
    bottom.position.y = 0.005;
    const tea = new THREE.Mesh(new THREE.CircleGeometry(0.205, 24), matte('#d9a86c', { roughness: 0.2 }));
    tea.rotation.x = -Math.PI / 2;
    tea.position.y = 0.34;
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 8, 16), matte('#fbe3b5'));
    handle.position.set(0.24, 0.22, 0);
    const saucer = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.3, 0.04, 28), matte('#f6c8d2'));
    saucer.position.y = 0.02;
    g.add(mug, bottom, tea, handle, saucer);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
    });
    for (let i = 0; i < 7; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      s.userData.phase = i / 7;
      g.add(s);
      this.steam.push(s);
    }
    g.position.set(4.6, 0, 1.6);
    this.group.add(g);
    this.physics.fixedBox(0.3, 0.2, 0.3, { x: 4.6, y: 0.2, z: 1.6 });
    return g;
  }

  private buildPebbles() {
    const cols = ['#d9d4e6', '#cfe3d6', '#efe1d1'];
    const g = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.18 - i * 0.035, 16, 10), matte(cols[i], { roughness: 0.6 }));
      p.scale.y = 0.45;
      p.position.set(i * 0.05, 0.06 + i * 0.12 - i * i * 0.01, 0);
      p.castShadow = p.receiveShadow = true;
      g.add(p);
    }
    g.position.set(-4.7, 0, 1.7);
    this.group.add(g);
  }

  private buildPetals() {
    const geo = new THREE.CircleGeometry(0.05, 5);
    geo.scale(1, 0.65, 1);
    const mat = new THREE.MeshStandardMaterial({ color: '#f8bfd0', side: THREE.DoubleSide, roughness: 0.7 });
    const n = 36;
    this.petals = new THREE.InstancedMesh(geo, mat, n);
    this.petals.castShadow = false;
    for (let i = 0; i < n; i++) this.petalData.push(this.newPetal(true));
    this.group.add(this.petals);
  }

  private newPetal(initial: boolean) {
    return {
      p: new THREE.Vector3((Math.random() - 0.5) * 14, initial ? Math.random() * 6 : 5 + Math.random() * 2, -4 + Math.random() * 7),
      v: new THREE.Vector3(0.15 + Math.random() * 0.2, -0.22 - Math.random() * 0.15, 0.05),
      r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
      s: 0.7 + Math.random() * 0.6,
      w: Math.random() * 10,
    };
  }

  /** Le chat a été caressé : il réagit selon le son joué. */
  petCat(kind: string) {
    this.catPet = 1;
    this.mood = { kind, t: 0 };
    const wp = new THREE.Vector3();
    this.catHead.getWorldPosition(wp);
    const label = { miaou: 'Miaou !', mew: 'mew ♪', mrrp: 'Mrrp ?', mraow: 'Mraaow~', purr: 'rrrr… ♥' }[kind] ?? '♥';
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: bubbleTexture(label), transparent: true, depthWrite: false, depthTest: false }));
    s.renderOrder = 10;
    s.scale.set(0.95, 0.4, 1);
    s.position.copy(wp).add(new THREE.Vector3(0.1, 0.55, 0.1));
    this.group.add(s);
    this.bubbles.push({ s, t: 0, base: s.position.y });
    const hearts = kind === 'purr' ? 4 : 1;
    for (let i = 0; i < hearts; i++) {
      const h = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTexture(), transparent: true, depthWrite: false }));
      h.scale.setScalar(0.22 + Math.random() * 0.12);
      h.position.copy(wp).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.25 + Math.random() * 0.2, 0));
      this.group.add(h);
      this.hearts.push({ s: h, t: -i * 0.35 });
    }
  }

  /** On a touché le bonsaï : il se secoue et lâche feuilles et pétales au vent. */
  shakeBonsai() {
    this.shake = 1;
    let slotL = 0;
    let slotP = 0;
    const used = new Set(this.flying.map((f) => (f.leaf ? 'l' : 'p') + f.slot));
    const n = 14 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      const leaf = Math.random() < 0.35;
      const cap = leaf ? 40 : 80;
      let slot = leaf ? slotL : slotP;
      while (used.has((leaf ? 'l' : 'p') + slot) && slot < cap) slot++;
      if (slot >= cap) continue;
      used.add((leaf ? 'l' : 'p') + slot);
      if (leaf) slotL = slot + 1;
      else slotP = slot + 1;
      const f = this.bonsaiFoliage[Math.floor(Math.random() * this.bonsaiFoliage.length)];
      const p = f.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.3) * 0.25, (Math.random() - 0.5) * 0.4));
      this.flying.push({
        p,
        v: new THREE.Vector3(0.3 + Math.random() * 0.6, 0.3 + Math.random() * 0.5, 0.1 + Math.random() * 0.4),
        r: new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6),
        spin: new THREE.Vector3(Math.random() * 4 - 2, Math.random() * 4 - 2, Math.random() * 2),
        life: 0,
        leaf,
        slot,
        w: Math.random() * 10,
      });
    }
  }

  /** Les éléments de fond reculent avec la boîte. */
  setBackZ(backZ: number) {
    const target = Math.min(0, backZ + 1.6);
    const z = this.back.position.z + (target - this.back.position.z) * 0.1;
    if (Math.abs(z - this.back.position.z) < 1e-4) return;
    this.back.position.z = z;
    for (const b of this.backColliders) {
      const t = b.c.translation();
      b.c.setTranslation({ x: t.x, y: t.y, z: b.z + z });
    }
  }

  private updateFlying(dt: number) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const sc = new THREE.Vector3();
    let nl = 0;
    let np = 0;
    const gust = 0.55 + Math.sin(this.t * 0.7) * 0.25;
    this.flying = this.flying.filter((f) => {
      f.life += dt;
      f.w += dt;
      if (f.p.y > 0.012) {
        // vent + flottement : la feuille plane en zigzag
        f.v.x += (gust - f.v.x) * dt * 1.2;
        f.v.y += (-0.32 - f.v.y) * dt * 2.2;
        f.v.z += (0.15 - f.v.z) * dt * 0.8;
        f.p.addScaledVector(f.v, dt);
        f.p.x += Math.sin(f.w * 3.1) * dt * 0.35;
        f.p.y += Math.cos(f.w * 4.3) * dt * 0.12;
        f.r.x += f.spin.x * dt;
        f.r.y += f.spin.y * dt;
        f.r.z += f.spin.z * dt;
      } else {
        f.p.y = 0.012;
        f.r.set(-Math.PI / 2, 0, f.r.z);
      }
      if (f.life > 9) return false;
      const fade = f.life > 7.5 ? 1 - (f.life - 7.5) / 1.5 : 1;
      q.setFromEuler(f.r);
      sc.setScalar(fade);
      m.compose(f.p, q, sc);
      if (f.leaf) this.leaves.setMatrixAt(nl++, m);
      else this.blossoms.setMatrixAt(np++, m);
      return true;
    });
    this.leaves.count = nl;
    this.blossoms.count = np;
    this.leaves.instanceMatrix.needsUpdate = true;
    this.blossoms.instanceMatrix.needsUpdate = true;
  }

  update(dt: number) {
    this.t += dt;
    const t = this.t;
    // respiration du chat
    const br = Math.sin(t * 1.6) * 0.5 + 0.5;
    this.catBody.scale.set(1.25 + br * 0.02, 0.62 + br * 0.035, 0.95 + br * 0.015);
    this.catHead.rotation.z = 0.25 + Math.sin(t * 0.8) * 0.02 + this.catPet * Math.sin(t * 14) * 0.05;
    this.catPet = Math.max(0, this.catPet - dt * 0.6);
    // réaction du chat
    let awake = false;
    if (this.mood) {
      this.mood.t += dt;
      const m = this.mood;
      awake = m.kind !== 'purr' && m.t < 2.2;
      if (m.kind === 'purr') {
        // le ronron fait vibrer tout le corps
        const v = m.t < 2.6 ? Math.sin(t * 160) * 0.006 : 0;
        this.catBody.scale.y += v;
      }
      const tw = m.t < 0.5 ? Math.sin(m.t * 40) * 0.25 * (1 - m.t / 0.5) : 0;
      this.ears[0].rotation.z = 0.35 + tw;
      this.ears[1].rotation.z = -0.35 - tw;
      if (m.t > 3) this.mood = null;
    }
    this.headLift += ((awake ? 1 : 0) - this.headLift) * Math.min(1, dt * 6);
    this.catHead.rotation.x = 0.1 - this.headLift * 0.35;
    this.catHead.position.y = 0.36 + this.headLift * 0.08;
    for (const e of this.eyesOpen) e.visible = this.headLift > 0.5;
    for (const e of this.eyesClosed) e.visible = this.headLift <= 0.5;
    this.tail.rotation.y += this.headLift * Math.sin(t * 6) * 0.05;
    // secousse du bonsaï (ressort amorti)
    if (this.shake > 0.001) {
      this.shake = Math.max(0, this.shake - dt * 0.9);
      const a = this.shake * this.shake;
      this.bonsai.rotation.z = Math.sin(t * 17) * 0.05 * a;
      this.bonsai.rotation.x = Math.sin(t * 13 + 1) * 0.03 * a;
    }
    this.tail.rotation.y = Math.sin(t * 0.7) * 0.06;
    // feuillage qui ondule
    this.bonsaiFoliage.forEach((f, i) => {
      const b = f.userData.base as THREE.Vector3;
      f.position.set(b.x + Math.sin(t * 0.9 + i) * 0.012, b.y + Math.sin(t * 1.1 + i * 2) * 0.008, b.z);
    });
    if (this.shake > 0.001)
      this.bonsaiFoliage.forEach((f, i) => {
        f.position.x += Math.sin(t * 23 + i * 1.7) * 0.03 * this.shake;
        f.position.y += Math.sin(t * 19 + i) * 0.02 * this.shake;
      });
    // feuilles au vent
    this.updateFlying(dt);
    this.bubbles = this.bubbles.filter((b) => {
      b.t += dt;
      const k = b.t / 1.8;
      b.s.position.y = b.base + Math.min(1, b.t * 3) * 0.15 + b.t * 0.08;
      const pop = Math.min(1, b.t * 6);
      b.s.scale.set(0.95 * (0.6 + 0.4 * pop), 0.4 * (0.6 + 0.4 * pop), 1);
      (b.s.material as THREE.SpriteMaterial).opacity = k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.3);
      if (k >= 1) {
        b.s.removeFromParent();
        (b.s.material as THREE.SpriteMaterial).map?.dispose();
        return false;
      }
      return true;
    });
    // vapeur
    for (const s of this.steam) {
      const ph = (t * 0.25 + s.userData.phase) % 1;
      s.position.set(Math.sin(ph * 6 + s.userData.phase * 9) * 0.06, 0.4 + ph * 0.9, Math.cos(ph * 5) * 0.04);
      s.scale.setScalar(0.12 + ph * 0.35);
      (s.material as THREE.SpriteMaterial).opacity = Math.sin(ph * Math.PI) * 0.35;
    }
    // pétales
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (let i = 0; i < this.petalData.length; i++) {
      const d = this.petalData[i];
      d.w += dt;
      d.p.addScaledVector(d.v, dt);
      d.p.x += Math.sin(d.w * 1.3) * dt * 0.2;
      d.r.x += dt * 1.1;
      d.r.y += dt * 0.7;
      if (d.p.y < 0.01) {
        d.p.y = 0.01;
        d.v.set(0, 0, 0);
        d.r.set(-Math.PI / 2, 0, d.r.z);
        if (d.w > 30) this.petalData[i] = this.newPetal(false);
      } else if (d.p.x > 9) this.petalData[i] = this.newPetal(false);
      q.setFromEuler(d.r);
      m.compose(d.p, q, new THREE.Vector3(d.s, d.s, d.s));
      this.petals.setMatrixAt(i, m);
    }
    this.petals.instanceMatrix.needsUpdate = true;
    // cœurs
    this.hearts = this.hearts.filter((h) => {
      h.t += dt;
      h.s.visible = h.t > 0;
      if (h.t < 0) return true;
      h.s.position.y += dt * 0.4;
      (h.s.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - h.t / 1.6);
      if (h.t > 1.6) {
        h.s.removeFromParent();
        return false;
      }
      return true;
    });
  }
}

let heartTex: THREE.Texture | null = null;
function heartTexture() {
  if (heartTex) return heartTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f28aa6';
  ctx.font = '52px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('♥', 32, 36);
  heartTex = new THREE.CanvasTexture(c);
  heartTex.colorSpace = THREE.SRGBColorSpace;
  return heartTex;
}

function bubbleTexture(text: string) {
  const c = document.createElement('canvas');
  c.width = 320;
  c.height = 136;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.beginPath();
  ctx.roundRect(8, 8, 304, 96, 48);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(130, 100);
  ctx.lineTo(150, 130);
  ctx.lineTo(165, 100);
  ctx.fill();
  ctx.fillStyle = '#7a5a74';
  ctx.font = '800 50px Nunito, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 160, 58);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
