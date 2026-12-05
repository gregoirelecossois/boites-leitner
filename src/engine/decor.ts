// Décor cosy minimaliste : table, bonsaï en fleurs, chat endormi, café fumant, galets, pétales.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { matte, woodTexture } from './materials';
import { Physics, RAPIER } from './physics';
import { Mug, Pebbles } from './toys';
export const TABLE = { halfW: 8.5, front: 4.2, back: -9, top: 0 };
export class Decor {
  group = new THREE.Group();
  back = new THREE.Group(); // éléments placés derrière la boîte (suivent sa croissance)
  cat: THREE.Group;
  private catBody!: THREE.Mesh;
  private neck!: THREE.Mesh;
  private catHead!: THREE.Group;
  private tail!: THREE.Mesh;
  private bonsaiFoliage: THREE.Object3D[] = [];
  private petals!: THREE.InstancedMesh;
  private petalData: {
    p: THREE.Vector3;
    v: THREE.Vector3;
    r: THREE.Euler;
    s: number;
    w: number;
  }[] = [];
  private hearts: {
    s: THREE.Sprite;
    t: number;
  }[] = [];
  private matrix = new THREE.Matrix4();
  private rotation = new THREE.Quaternion();
  private size = new THREE.Vector3();
  private follow = .1;
  private t = 0;
  mug: Mug;
  pebbles: Pebbles;
  catPet = 0;
  bonsai!: THREE.Group;
  private shake = 0;
  private ears: THREE.Mesh[] = [];
  private eyes: ReturnType<typeof makeEye>[] = [];
  private mood: {
    kind: string;
    t: number;
  } | null = null;
  private paws: THREE.Group[] = [];
  private tip!: THREE.Mesh;
  private nextNap = 40 + Math.random() * 55;
  private gesture = -1;
  private elapsed = 100;
  private animateCat(dt: number) {
    const t = this.t;
    this.elapsed += dt;
    this.nextNap -= dt;
    if (this.nextNap <= 0 && !this.mood) {
      this.gesture = Math.floor(Math.random() * 4);
      this.elapsed = 0;
      this.nextNap = 40 + Math.random() * 55;
    }
    const pulse = (s: number, d: number) => Math.sin(Math.PI * THREE.MathUtils.clamp(s / d, 0, 1)) ** 2;
    const a = this.elapsed, br = .5 - .5 * Math.cos(1.48 * t + .13 * Math.sin(.49 * t));
    const stretch = this.gesture === 3 ? pulse(a, 5.4) : 0;
    const wake = this.gesture === 2 ? pulse(a, 3.9) : 0;
    const flick = this.gesture === 1 ? pulse(a, 3.2) * (.65 - .35 * Math.cos(6 * a)) : 0;
    let twitch = this.gesture === 0 ? pulse(a, 1.15) * Math.sin(14 * a) * .24 : 0;
    let lift = wake + .32 * stretch, purr = 0;
    if (this.mood) {
      const m = this.mood;
      m.t += dt;
      const k = pulse(m.t, 2.9);
      if (m.kind === 'purr')
        purr = .004 * k * Math.sin(t * 36);
      else
        lift = Math.max(lift, THREE.MathUtils.smoothstep(m.t, 0, .32) * (1 - THREE.MathUtils.smoothstep(m.t, 1.35, 2.55)));
      twitch += .23 * pulse(m.t, .7) * Math.sin(22 * m.t);
      if (m.t >= 3)
        this.mood = null;
    }
    this.catPet = Math.max(0, this.catPet - dt * .6);
    this.catBody.scale.set(.59 + .024 * stretch, .29 + .014 * br + .025 * stretch + purr, .42 + .006 * br);
    this.catBody.position.y = .395 + .006 * br + .025 * stretch;
    // En s'étirant, le menton avance au-dessus des pattes, loin de l'épaule.
    const hx = .443 - .023 * stretch - .012 * lift;
    const hy = .492 + .005 * br + .103 * lift - .035 * stretch + purr;
    const hz = .267 + .098 * stretch - .011 * lift;
    this.catHead.position.set(hx, hy, hz);
    const neck = this.neck;
    neck.position.set(.28 + (hx - .28) * .45, .338 + (hy - .358) * .42, .045 + (hz - .045) * .45);
    neck.scale.set(.169, .152, .245 + .045 * lift + .035 * stretch);
    neck.rotation.order = 'YXZ';
    neck.rotation.y = Math.atan2(hx - .28, hz - .045);
    neck.rotation.x = -Math.atan2(hy - .358, Math.hypot(hx - .28, hz - .045));
    this.catHead.rotation.set(-.27 - .27 * lift + .16 * stretch, -.52 + .15 * wake, .12 - .13 * lift);
    this.ears[0].rotation.z = .32 + twitch;
    this.ears[1].rotation.z = -.32 - .42 * twitch;
    // Ouverture rapide au toucher, regard de côté puis fermeture douce.
    const smooth = THREE.MathUtils.smoothstep;
    const m = this.mood, age = m ? m.t : 0;
    const response = m ? smooth(age, 0, .16) * (1 - smooth(age, 1.4, 2.35)) : 0;
    const curiosity = m && m.kind === 'purr' ? .28 : m && m.kind === 'mew' ? .73 : 1;
    const blink = m ? pulse(age - .77, .18) : pulse(a - 1.84, .22);
    const gaze = m ? -.45 + .86 * smooth(age, .36, .51) - .41 * smooth(age, 1.1, 1.45) : .56 * Math.sin(a * 2.1);
    const open = Math.max(response * curiosity, smooth(wake, .11, .63), stretch * .19) * (1 - blink);
    this.eyes.forEach((draw, i) => draw(open * (1 - (i ? .05 : 0)), gaze));
    this.paws.forEach((p, i) => { const k = stretch * (i ? .72 : 1); p.position.set(.33 + i * .19 - .145 * k, .244, .38 + i * .037 + .16 * k); p.userData.leg.morphTargetInfluences[0] = k; });
    const curl = Math.min(1, flick + .32 * lift + .46 * stretch);
    this.tail.morphTargetInfluences![0] = curl;
    this.tip.position.set(.105, .287 + .14 * curl, .425 + .07 * curl);
  }
  private leaves!: THREE.InstancedMesh;
  private blossoms!: THREE.InstancedMesh;
  private flying: {
    p: THREE.Vector3;
    v: THREE.Vector3;
    r: THREE.Euler;
    spin: THREE.Vector3;
    life: number;
    leaf: boolean;
    slot: number;
    w: number;
  }[] = [];
  private bubbles: {
    s: THREE.Sprite;
    t: number;
    base: number;
  }[] = [];
  private backColliders: {
    c: RAPIER.Collider;
    z: number;
  }[] = [];
  constructor(private physics: Physics) {
    this.group.add(this.back);
    this.buildTable();
    this.buildBonsai();
    this.cat = this.buildCat();
    // galets et tasse : assez près de la boîte pour rester à l'écran
    this.pebbles = new Pebbles(physics, new THREE.Vector3(-0.95, 0.02, 2.55));
    this.mug = new Mug(physics, new THREE.Vector3(2.15, 0.02, 2.5));
    this.group.add(this.pebbles.group, this.mug.group);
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
    // le tapis a son épaisseur : sans lui, une carte posée (1,4 cm) se couchait sur la table, sous la feutrine
    this.physics.fixedBox(4.6, 0.01, 2.1, { x: 0, y: 0.01, z: 0.6 }, undefined, 0.8);
  }
  private buildBonsai() {
    const g = new THREE.Group();
    const pot = matte('#c4d3cb', { roughness: .6 });
    const potMesh = part(g, lathe([[0, .012], [.39, .012], [.39, .058], [.49, .08], [.605, .31], [.65, .325], [.65, .373], [.59, .38], [.58, .31], [0, .31]]), pot, undefined, [1, 1, .62], true);
    part(g, ball, matte('#8a6e5e'), [0, .343, 0], [.59, .048, .355]);
    const moss = matte('#b2bd90');
    for (const x of [-.36, .27, .41])
      part(g, ball, moss, [x, .378, .035], [.155, .045, .127]);
    const bark = cloth('bois');
    const limb = (p: P[], a: number, b: number, n = 8, sides = 7) => part(g, taper(p, a, b, n, sides), bark, undefined, undefined, true);
    // Tronc : plus de faces que les rameaux, il est vu de près et porte l'arbre.
    const trunk: P[] = [[.07, .35, 0], [.105, .6, 0], [-.16, .985, .035], [-.12, 1.18, 0], [.15, 1.42, -.04], [.32, 1.64, 0]];
    limb(trunk, .125, .014, 32, 12);
    for (let i = 0; i < 5; i++) {
      const a = i * tau / 5;
      limb([[.08, .52, 0], [.08 + .14 * Math.cos(a), .401, .12 * Math.sin(a)], [.37 * Math.cos(a), .365, .23 * Math.sin(a)]], .067, .009, 5);
    }
    let seed = 847;
    const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
    const foliage = matte('white', { vertexColors: true, side: THREE.DoubleSide });
    // Chaque plateau regroupe ses rameaux fins, feuilles pliées et fleurs à cinq pétales.
    const crowns: [
      P,
      P,
      number
    ][] = [
      [[-.14, .97, .03], [-.69, 1.13, .055], .34], [[.02, .84, 0], [.48, 1.07, -.16], .29],
      [[-.11, 1.18, 0], [-.34, 1.39, -.16], .28], [[.1, 1.38, -.04], [.64, 1.42, .065], .29],
      [[.21, 1.49, -.02], [.26, 1.66, 0], .37], [[.11, 1.39, 0], [.005, 1.45, .27], .2]
    ];
    for (const [root, end, r] of crowns) {
      limb([root, [(root[0] + end[0]) / 2, (root[1] + end[1]) / 2 - .046, end[2] * .6], end], .047, .012);
      const xyz: number[] = [], colors: number[] = [];
      const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color) => {
        for (const p of [a, b, c]) {
          xyz.push(p.x, p.y, p.z);
          colors.push(col.r, col.g, col.b);
        }
      };
      const wood = new THREE.Color('#9c7864');
      for (let j = 0; j < 19; j++) {
        const angle = j * 2.4, dist = Math.sqrt((j + .3) / 19), dx = Math.cos(angle), dz = Math.sin(angle);
        const endTwig = new V(dx * r * dist, r * (.46 - .52 * dist * dist + .14 * rand()), dz * r * dist * .81);
        const side = new V(-dz * .009, 0, dx * .009);
        tri(side, side.clone().negate(), endTwig, wood);
        tri(new V(0, -.009, 0), new V(0, .009, 0), endTwig, wood);
        for (let h = 0; h < 8; h++) {
          const a = angle + h * 2.4, L = .068 + rand() * .071, w = L * (.22 + rand() * .14);
          const base = endTwig.clone().multiplyScalar(.27 + .73 * h / 7);
          const dir = new V(Math.cos(a), rand() * 1.4 - .46, Math.sin(a)).normalize().multiplyScalar(L);
          const cross = new V(-Math.sin(a) * w, (rand() - .5) * w, Math.cos(a) * w);
          const mid = base.clone().addScaledVector(dir, .48), tip = base.clone().add(dir);
          tip.y -= .018;
          const ridge = mid.clone();
          ridge.y += w * .39;
          // Quelques jeunes feuilles sauge parmi les tons de cerisier en fleurs.
          const tint = rand();
          const col = new THREE.Color(tint < .025 ? '#95a187'
            : tint < .20 ? '#e2b3c1' : tint < .46 ? '#eec3cf'
            : tint < .70 ? '#f7d6de' : tint < .90 ? '#f2cad4' : '#fbe8ec');
          for (const sign of [-1, 1]) {
            const edge = mid.clone().addScaledVector(cross, sign);
            tri(base, ridge, edge, col);
            tri(ridge, tip, edge, col);
            col.multiplyScalar(.88);
          }
        }
        if (j % 6 === 0)
          continue;
        const center = endTwig.clone();
        center.y += .023;
        const normal = new V(dx * .55, .38 + rand(), dz * .6 + .36).normalize();
        const u = new V().crossVectors(normal, new V(0, 0, 1)).normalize(), v = new V().crossVectors(normal, u);
        const radial = (a: number, l: number, h: number) => center.clone().addScaledVector(u, l * Math.cos(a)).addScaledVector(v, l * Math.sin(a)).addScaledVector(normal, h);
        const pink = new THREE.Color(j % 2 ? '#fcedf1' : '#e6a9bb');
        for (let k = 0; k < 5; k++) {
          const a = k * tau / 5 + angle, b = radial(a - .54, .042, .014), c = radial(a + .54, .042, .014), tip = radial(a, .058, .018);
          tri(center, b, c, pink);
          tri(b, tip, c, pink);
          tri(radial(a, .009, .004), radial(a + tau / 5, .009, .004), radial(0, 0, .007), new THREE.Color('#f1d797'));
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(xyz, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const crown = part(g, geo, foliage, end, undefined, true);
      crown.userData.base = crown.position.clone();
      this.bonsaiFoliage.push(crown);
    }
    g.position.set(-3.1, 0, -0.9);
    g.rotation.y = 0.25;
    g.traverse((o) => (o.userData.bonsai = true));
    this.bonsai = g;
    this.back.add(g);
    // feuilles et pétales qui s'envolent quand on touche l'arbre
    const leafGeo = new THREE.CircleGeometry(0.055, 6);
    leafGeo.scale(0.55, 1.2, 1);
    this.leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: '#f0c2cf', side: THREE.DoubleSide, roughness: 0.7 }), 40);
    const petalGeo = new THREE.CircleGeometry(0.05, 5);
    petalGeo.scale(1, 0.7, 1);
    this.blossoms = new THREE.InstancedMesh(petalGeo, new THREE.MeshStandardMaterial({ color: '#f6cfd9', side: THREE.DoubleSide, roughness: 0.7 }), 80);
    for (const im of [this.leaves, this.blossoms]) {
      im.count = 0;
      im.frustumCulled = false;
      this.group.add(im);
    }
    // Physique : le pot épouse sa vraie forme, et le tronc arrête crayons et cartes.
    const hull = (potMesh.geometry.attributes.position.array as Float32Array).slice();
    for (let i = 2; i < hull.length; i += 3) hull[i] *= .62;
    const rot = { x: g.quaternion.x, y: g.quaternion.y, z: g.quaternion.z, w: g.quaternion.w };
    const potCol = RAPIER.ColliderDesc.convexHull(hull)!.setTranslation(-3.1, 0, -0.9).setRotation(rot).setFriction(0.7).setRestitution(0.1);
    this.backColliders.push({ c: this.physics.world.createCollider(potCol), z: -0.9 });
    // Dalle de terre : une fois entrée dans l'enveloppe du pot (poussée par le tronc), la gomme
    // n'en ressortait plus. Une simple boîte, que Rapier sait repousser, porte la surface du terreau.
    const soil = RAPIER.ColliderDesc.cuboid(.56, .05, .33).setTranslation(-3.1, .34, -0.9).setRotation(rot).setFriction(0.7).setRestitution(0.1);
    this.backColliders.push({ c: this.physics.world.createCollider(soil), z: -0.9 });
    this.limbColliders(g, trunk, .125, .014);
  }
  /** Chapelet de capsules qui suit la courbe d'une branche, rayon effilé comme le modèle. */
  private limbColliders(g: THREE.Group, pts: P[], a: number, b: number, n = 7) {
    g.updateWorldMatrix(true, false);
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new V(...p)));
    const up = new V(0, 1, 0), q = new THREE.Quaternion();
    let prev = g.localToWorld(curve.getPointAt(0));
    for (let i = 1; i <= n; i++) {
      const next = g.localToWorld(curve.getPointAt(i / n));
      const dir = next.clone().sub(prev), len = dir.length();
      const mid = prev.clone().add(next).multiplyScalar(.5);
      // rayon pris au milieu du tronçon, jamais trop fin pour ne pas être traversé
      const r = Math.max(.03, a + (b - a) * (i - .5) / n);
      q.setFromUnitVectors(up, dir.normalize());
      const desc = RAPIER.ColliderDesc.capsule(len / 2, r)
        .setTranslation(mid.x, mid.y, mid.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setFriction(0.6)
        .setRestitution(0.2);
      this.backColliders.push({ c: this.physics.world.createCollider(desc), z: mid.z });
      prev = next;
    }
  }
  private buildCat(): THREE.Group {
    const g = new THREE.Group();
    // Coussin bombé, creusé sous le poids du chat, avec un passepoil continu.
    const pad = lathe([[0, .012], [.8, .014], [.96, .048], [1, .102], [.99, .15], [.92, .19], [.78, .209], [.54, .171], [0, .15]], 40);
    const edge = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), .72);
    const pos = pad.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), r = Math.hypot(x, z) || 1;
      pos.setXYZ(i, .86 * r * edge(x / r), pos.getY(i) + .009 * r * Math.cos(12 * Math.atan2(z, x)), .65 * r * edge(z / r));
    }
    pad.computeVertexNormals();
    part(g, pad, cloth('lin'), undefined, undefined, true);
    const seam = Array.from({ length: 80 }, (_, i) => { const a = tau * i / 80; return new V(.86 * edge(Math.cos(a)), .102 + .009 * Math.cos(12 * a), .65 * edge(Math.sin(a))); });
    part(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seam, true), 80, .012, 5, true), matte('#f3cbd7'));
    const milk = matte('#f4f2ef'), ivory = matte('#e3e4e9'), ink = matte('#493036'), pink = matte('#e79ca2');
    this.catBody = part(g, shoulders(), cloth('dos'), [-.115, .395, -.09], [.59, .29, .42], true);
    // Le cou relie le poitrail à la base du crâne dans toutes les poses.
    const collar = new THREE.SphereGeometry(1, 16, 10);
    const points = collar.attributes.position;
    for (let i = 0; i < points.count; i++) {
      const z = points.getZ(i);
      const width = 1 - .32 * z;
      points.setXYZ(i, points.getX(i) * width, points.getY(i) * width, z);
    }
    collar.computeVertexNormals();
    this.neck = part(g, collar, ivory, undefined, undefined, true);
    // Cuisse repliée et extrémité de la patte arrière sous le flanc.
    part(g, ball, ivory, [-.408, .355, .138], [.225, .183, .168], true);
    part(g, ball, milk, [-.248, .243, .279], [.149, .067, .081], true);
    const head = this.catHead = new THREE.Group();
    g.add(head);
    part(head, faceShape(), cloth('tête'), [0, 0, 0], [.305, .255, .255], true);
    for (const d of [-1, 1]) {
      const paw = new THREE.Group();
      g.add(paw);
      this.paws.push(paw);
      paw.rotation.y = -.45;
      const leg = part(paw, foreleg(d), matte('white', { vertexColors: true }), undefined, undefined, true);
      paw.userData.leg = leg;
      for (const x of [-.029, .029])
        part(paw, ball, matte('#b6a9ae'), [x, .026, .119], [.003, .018, .004]);
      const ear = part(head, lathe([[.055, -.095], [.104, -.035], [.115, 0], [.101, .065], [.03, .187], [.009, .2], [0, .201]], 12), ivory, [d * .158, .137, .038], [1, 1, .62], true);
      ear.rotation.z = -d * .32;
      this.ears.push(ear);
      part(ear, lathe([[.069, .035], [.056, .083], [0, .175]], 10), pink, [0, 0, .058], [1, 1, .55]);
      this.eyes.push(makeEye(head, d));
      part(head, ball, milk, [d * .044, -.068, .247], [.072, .049, .052]);
      part(head, taper([[0, -.065, .299], [d * .023, -.09, .296], [d * .049, -.087, .296]], .004, .0015, 6, 4), ink);
      for (let i = 0; i < 3; i++)
        part(head, taper([[d * .083, -.061 - i * .014, .276], [d * .19, -.052 - i * .026, .283], [d * (.33 - i * .018), -.044 - i * .048, .244]], .0027, .0006, 5, 3), ink);
    }
    part(head, lathe([[0, -.022], [.031, .009], [.023, .016], [0, .016]], 10), pink, [0, -.044, .299], [1, 1, .6]);
    // La racine reste solidaire de la hanche. Seul le dernier tiers se soulève.
    const tail = taper([[-.51, .34, -.12], [-.67, .29, .11], [-.54, .277, .38], [-.22, .266, .49], [.048, .277, .45], [.105, .287, .425]], .096, .042, 32, 9);
    const tailMesh = part(g, tail, cloth('queue'), undefined, undefined, true);
    this.tail = tailMesh;
    tail.morphAttributes.position = [tail.attributes.position.clone()];
    const tip = tail.morphAttributes.position[0];
    for (let i = 0; i < tip.count; i++) {
      const k = Math.max(0, (tail.attributes.uv.getX(i) - .54) / .46) ** 2;
      tip.setXYZ(i, tip.getX(i), tip.getY(i) + .14 * k, tip.getZ(i) + .07 * k);
    }
    tailMesh.updateMorphTargets();
    this.tip = part(g, ball, milk, [.105, .287, .425], [.043, .043, .043]);
    this.animateCat(0);
    g.traverse(o => {
      if (o instanceof THREE.Mesh)
        o.userData.cat = true;
    });
    g.position.set(3.2, 0, -0.95);
    g.rotation.y = -0.35;
    g.scale.setScalar(0.95);
    this.back.add(g);
    this.backColliders.push({ c: this.physics.fixedBox(0.85, 0.35, 0.65, { x: 3.2, y: 0.35, z: -0.95 }), z: -0.95 });
    return g;
  }
  private buildPetals() {
    const geo = new THREE.CircleGeometry(0.05, 5);
    geo.scale(1, 0.65, 1);
    const mat = new THREE.MeshStandardMaterial({ color: '#f6cfd9', side: THREE.DoubleSide, roughness: 0.7 });
    const n = 36;
    this.petals = new THREE.InstancedMesh(geo, mat, n);
    this.petals.frustumCulled = false;
    this.petals.castShadow = false;
    for (let i = 0; i < n; i++)
      this.petalData.push(this.newPetal(true));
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
    this.elapsed = 100;
    this.nextNap = 40 + Math.random() * 55;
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
      while (used.has((leaf ? 'l' : 'p') + slot) && slot < cap)
        slot++;
      if (slot >= cap)
        continue;
      used.add((leaf ? 'l' : 'p') + slot);
      if (leaf)
        slotL = slot + 1;
      else
        slotP = slot + 1;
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
    const z = this.back.position.z + (target - this.back.position.z) * this.follow;
    if (Math.abs(z - this.back.position.z) < 1e-4)
      return;
    this.back.position.z = z;
    for (const b of this.backColliders) {
      const t = b.c.translation();
      b.c.setTranslation({ x: t.x, y: t.y, z: b.z + z });
    }
  }
  private updateFlying(dt: number) {
    const m = this.matrix;
    const q = this.rotation;
    const sc = this.size;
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
      }
      else {
        f.p.y = 0.012;
        f.r.set(-Math.PI / 2, 0, f.r.z);
      }
      if (f.life > 9)
        return false;
      const fade = f.life > 7.5 ? 1 - (f.life - 7.5) / 1.5 : 1;
      q.setFromEuler(f.r);
      sc.setScalar(fade);
      m.compose(f.p, q, sc);
      if (f.leaf)
        this.leaves.setMatrixAt(nl++, m);
      else
        this.blossoms.setMatrixAt(np++, m);
      return true;
    });
    this.leaves.count = nl;
    this.blossoms.count = np;
    this.leaves.instanceMatrix.needsUpdate = true;
    this.blossoms.instanceMatrix.needsUpdate = true;
  }
  update(dt: number) {
    this.follow = 1 - Math.pow(.9, 60 * dt);
    this.t += dt;
    const t = this.t;
    this.animateCat(dt);
    // secousse du bonsaï (ressort amorti)
    if (this.shake > 0.001) {
      this.shake = Math.max(0, this.shake - dt * 0.9);
      const a = this.shake * this.shake;
      this.bonsai.rotation.z = Math.sin(t * 17) * 0.05 * a;
      this.bonsai.rotation.x = Math.sin(t * 13 + 1) * 0.03 * a;
    }
    if (this.shake <= .001)
      this.bonsai.rotation.set(0, .25, 0);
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
        b.s.material.dispose();
        (b.s.material as THREE.SpriteMaterial).map?.dispose();
        return false;
      }
      return true;
    });
    this.mug.update(dt);
    this.pebbles.update(dt);
    // pétales
    const m = this.matrix;
    const q = this.rotation;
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
        if (d.w > 30)
          this.petalData[i] = this.newPetal(false);
      }
      else if (d.p.x > 9)
        this.petalData[i] = this.newPetal(false);
      q.setFromEuler(d.r);
      m.compose(d.p, q, this.size.setScalar(d.s));
      this.petals.setMatrixAt(i, m);
    }
    this.petals.instanceMatrix.needsUpdate = true;
    // cœurs
    this.hearts = this.hearts.filter((h) => {
      h.t += dt;
      h.s.visible = h.t > 0;
      if (h.t < 0)
        return true;
      h.s.position.y += dt * 0.4;
      (h.s.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - h.t / 1.6);
      if (h.t > 1.6) {
        h.s.removeFromParent();
        h.s.material.dispose();
        return false;
      }
      return true;
    });
  }
}
let heartTex: THREE.Texture | null = null;
function heartTexture() {
  if (heartTex)
    return heartTex;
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
  c.width = 256;
  c.height = 109;
  const ctx = c.getContext('2d')!;
  ctx.scale(.8, .8);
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
type P = [
  number,
  number,
  number
];
const V = THREE.Vector3;
const tau = Math.PI * 2;
const ball = new THREE.SphereGeometry(1, 10, 7);
function part(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, p: P = [0, 0, 0], scale: P = [1, 1, 1], shadow = false) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...p);
  m.scale.set(...scale);
  m.castShadow = m.receiveShadow = shadow;
  parent.add(m);
  return m;
}
// Le rayon varie le long de la courbe, notamment à la naissance des branches.
function taper(points: P[], a: number, b: number, n = 10, sides = 6) {
  const path = new THREE.CatmullRomCurve3(points.map(p => new V(...p)));
  const geo = new THREE.TubeGeometry(path, n, 1, sides);
  const pos = geo.attributes.position, v = new V();
  for (let i = 0; i <= n; i++) {
    const center = path.getPointAt(i / n);
    for (let j = 0; j <= sides; j++) {
      const k = i * (sides + 1) + j;
      v.fromBufferAttribute(pos, k).sub(center).multiplyScalar(a + (b - a) * i / n).add(center);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  geo.computeVertexNormals();
  return geo;
}
// Motifs peints dans les coordonnées de la sphère, sans couture sur le dos.
function cloth(kind: 'dos' | 'tête' | 'queue' | 'lin' | 'bois') {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!, im = ctx.createImageData(256, 256);
  for (let j = 0; j < 256; j++)
    for (let i = 0; i < 256; i++) {
      const u=i/256, v=j/256;
      let rgb:number[], grain=(Math.random()-.5)*19;
      if(kind==='dos'||kind==='tête'||kind==='queue'){
        // Blanc doux, avec une nuance froide dans les creux et un museau ivoire.
        const y=Math.cos(Math.PI*v),z=Math.sin(tau*u)*Math.sin(Math.PI*v);
        const light=kind==='queue' ? .45+.35*u : .43+.34*y;
        const muzzle=kind==='tête' ? Math.max(0,z)*Math.max(0,.4-y) : 0;
        rgb=[220+19*light+14*muzzle,221+17*light+9*muzzle,227+12*light+3*muzzle];
        grain*=.62;
      }
      else if (kind === 'lin') {
        rgb = [202, 156, 185];
        grain += 6 * Math.sin(i * 2) + 6 * Math.sin(j * 2);
      }
      else {
        rgb = [152, 116, 95];
        grain += 14 * Math.sin(82 * v + 3 * Math.sin(12 * u + v * 9)) + 8 * Math.cos(190 * v + u * 19);
      }
      const k = (j * 256 + i) * 4;
      for (let h = 0; h < 3; h++)
        im.data[k + h] = rgb[h] + grain;
      im.data[k + 3] = 255;
    }
  ctx.putImageData(im, 0, 0);
  if (kind === 'dos' || kind === 'tête' || kind === 'queue') {
    ctx.filter = 'blur(.85px)';
    ctx.drawImage(c, 0, 0);
    ctx.filter = 'none';
    // Poils fins dans le sens du pelage, surtout visibles de près.
    for (let i = 0; i < 12000; i++) {
      const x = Math.random() * 256, y = Math.random() * 256;
      ctx.strokeStyle = i % 2 ? 'rgba(255,255,255,.23)' : 'rgba(105,99,128,.08)';
      ctx.lineWidth = .46;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + .7 * Math.sin(x * .1), y + 1 + Math.random() * 3);
      ctx.stroke();
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  return matte('white', { map });
}
function lathe(profile: number[][], n = 32) { return new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), n); }
// Pommettes, menton resserré, chanfrein et léger creux des orbites.
function faceShape() {
  const geo = new THREE.SphereGeometry(1, 32, 20), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const cheek = Math.exp(-((y + .27) ** 2 / .082));
    const bridge = Math.exp(-(x * x / .047 + (y + .16) ** 2 / .19));
    const socket = Math.exp(-((Math.abs(x) - .4) ** 2 / .042 + (y - .055) ** 2 / .032));
    p.setXYZ(i, x * (.95 + .072 * cheek - .24 * Math.max(0, -y - .29)), y, z + Math.max(0, z) * (.126 * bridge + .045 * cheek - .042 * socket));
  }
  geo.computeVertexNormals();
  return geo;
}
// Une petite surface transparente suit la courbure de chaque joue.
// La texture est réutilisée et ne change que pendant les réveils.
function makeEye(parent: THREE.Group, side: number) {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 112;
  const ctx = canvas.getContext('2d')!, map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  const geo = new THREE.PlaneGeometry(.146, .102, 8, 4), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    p.setZ(i, .006 - 1.6 * x * x - 2 * y * y);
  }
  const mesh = part(parent, geo, new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, toneMapped: false }), [side * .11, .01, .237]);
  mesh.rotation.y = side * .39;
  let previous = -1;
  return (amount: number, look: number) => {
    const n = Math.round(amount * 32), q = n ? Math.round(look * 8) : 0, key = n * 100 + q;
    if (key === previous)
      return;
    previous = key;
    const k = n / 32, x = 80 + q * 1.7;
    ctx.clearRect(0, 0, 160, 112);
    ctx.save();
    ctx.translate(80, 56);
    ctx.rotate(-side * .095);
    ctx.translate(-80, -56);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#382325';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(17, 57);
    ctx.bezierCurveTo(47, 79 - 86 * k, 114, 78 - 85 * k, 143, 54);
    if (n > 0) {
      ctx.bezierCurveTo(116, 78 + 24 * k, 49, 79 + 24 * k, 17, 57);
      ctx.closePath();
      ctx.save();
      ctx.clip();
      const iris = ctx.createRadialGradient(x, 55, 13, x, 56, 61);
      iris.addColorStop(0, '#e6ae42');
      iris.addColorStop(.58, '#c3ad58');
      iris.addColorStop(.88, '#758653');
      iris.addColorStop(1, '#3c4935');
      ctx.fillStyle = iris;
      ctx.fillRect(0, 0, 160, 112);
      ctx.fillStyle = '#231e22';
      ctx.beginPath();
      ctx.ellipse(x, 55, 16 + 6 * k, 42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fffdf0';
      for (const [dx, dy, r] of [[-12, -13, 8], [12, 11, 3]]) {
        ctx.beginPath();
        ctx.arc(x + dx, 56 + dy, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(17, 57);
      ctx.bezierCurveTo(47, 79 - 86 * k, 114, 78 - 85 * k, 143, 54);
    }
    ctx.stroke();
    ctx.restore();
    map.needsUpdate = true;
  };
}
// Du bout des doigts à l'épaule, une seule peau. Pendant l'étirement,
// les sections proches du poitrail compensent le déplacement des doigts.
function foreleg(side: number) {
  const rings = [
    [.129, 0, .004, .005, 0], [.12, 0, .047, .031, 0], [.088, 0, .083, .053, 0],
    [.041, .003, .092, .062, 0], [.008, .008, .084, .066, 0], [-.018, .012, .078, .066, 0],
    [-.059, .017, .075, .071, -.005], [-.14, .03, .083, .083, -.025],
    [-.216, .059, .097, .104, -.076], [-.285, .101, .113, .126, -.146],
    [-.347, .124, .079, .087, -.215], [-.36, .13, .001, .001, -.23]
  ];
  const pos: number[] = [], extended: number[] = [], colors: number[] = [], indices: number[] = [];
  const cream = new THREE.Color('#f4f2ef'), fur = new THREE.Color('#dfdfe6');
  rings.forEach(([z, y, w, h, x], i) => {
    const k = THREE.MathUtils.smoothstep(i, 3, 11);
    for (let j = 0; j < 16; j++) {
      const a = tau * j / 16, px = x - (side > 0 ? .075 : 0) * k + w * Math.cos(a), py = y + h * Math.sin(a), pz = z - .006 * Math.cos(6 * a) * Math.max(0, 1 - i / 3);
      pos.push(px, py, pz);
      extended.push(px + .061 * k, py, pz - .205 * k);
      const c = cream.clone().lerp(fur, THREE.MathUtils.smoothstep(i + .23 * Math.sin(3 * a), 4, 5.4));
      colors.push(c.r, c.g, c.b);
      if (i) {
        const b = i * 16 + j, n = i * 16 + (j + 1) % 16;
        indices.push(b - 16, b, n, n, n - 16, b - 16);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setIndex(indices);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.morphAttributes.position = [new THREE.Float32BufferAttribute(extended, 3)];
  geo.computeVertexNormals();
  return geo;
}

// Garder le dos rond et dégager seulement le haut de l'épaule côté tête.
// Cette forme est calculée une fois, sans simulation physique supplémentaire.
function shoulders() {
  const geo = new THREE.SphereGeometry(1, 32, 20);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const near = THREE.MathUtils.smoothstep(.74*x + .67*z, .38, 1);
    const upper = THREE.MathUtils.smoothstep(y, -.15, .82);
    p.setXYZ(i, x - .065*near*upper, y - .45*near*upper, z - .14*near*upper);
  }
  geo.computeVertexNormals();
  return geo;
}

