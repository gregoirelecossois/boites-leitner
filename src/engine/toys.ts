// Objets du décor qui réagissent quand on clique dessus (un peu comme les plateaux de jeux de cartes) :
// chaque clic rapproché va un cran plus loin, et quand c'est trop, tout finit par revenir à la normale.
import * as THREE from 'three';
import { sfx } from './audio';
import { matte, softDotTexture } from './materials';
import { Physics, RAPIER } from './physics';
export type Burst = (at: THREE.Vector3, color: THREE.ColorRepresentation, n?: number, spread?: number, up?: number, grav?: number, size?: number, life?: number) => void;
/** délai au-delà duquel les clics ne s'enchaînent plus */
const COMBO = 2.5;
const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Anneau d'onde (eau, thé). */
let ringTex: THREE.Texture | null = null;
function ringTexture() {
  ringTex ??= canvasTexture(128, 128, (g) => {
    const grad = g.createRadialGradient(64, 64, 40, 64, 64, 63);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  });
  return ringTex;
}
const heartTex: Record<string, THREE.Texture> = {};
function heartTexture(color: string) {
  heartTex[color] ??= canvasTexture(64, 64, (g) => {
    g.fillStyle = color;
    g.font = '52px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('♥', 32, 36);
  });
  return heartTex[color];
}
function ripple(parent: THREE.Object3D, list: {
  m: THREE.Mesh;
  t: number;
  life: number;
  size: number;
}[], at: THREE.Vector3, size: number, life = 1.1, opacity = 0.7) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: ringTexture(), transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  m.position.copy(at);
  m.renderOrder = 2;
  m.userData.o = opacity;
  m.raycast = () => { };
  parent.add(m);
  list.push({ m, t: 0, life, size });
}
function updateRipples(list: {
  m: THREE.Mesh;
  t: number;
  life: number;
  size: number;
}[], dt: number) {
  return list.filter((r) => {
    r.t += dt;
    const k = r.t / r.life;
    const s = r.size * (0.15 + 0.85 * (1 - Math.pow(1 - Math.min(1, k), 2)));
    r.m.scale.set(s, s, 1);
    (r.m.material as THREE.MeshBasicMaterial).opacity = r.m.userData.o * Math.max(0, 1 - k);
    if (k >= 1) {
      r.m.removeFromParent();
      r.m.geometry.dispose();
      (r.m.material as THREE.Material).dispose();
      return false;
    }
    return true;
  });
}
// ===========================================================================
// Galets empilés
// 1 clic : la pile vacille · 2 : le galet du haut fait un saut périlleux
// 3 : les galets s'illuminent · 4 : la pile s'écroule… puis se reconstruit toute seule.
interface Stone {
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  home: THREE.Vector3;
  body: RAPIER.RigidBody | null;
  from: THREE.Vector3;
  fromQ: THREE.Quaternion;
  lastV: THREE.Vector3;
}
export class Pebbles {
  group = new THREE.Group();
  burst: Burst = () => { };
  private stones: Stone[] = [];
  private collider: RAPIER.Collider | null = null;
  private t = 0;
  private clicks = 0;
  private lastClick = -99;
  private wobble = 0;
  private hopT = -1;
  private glow = 0;
  private phase: 'stack' | 'fallen' | 'return' = 'stack';
  private phaseT = 0;
  private ripples: {
    m: THREE.Mesh;
    t: number;
    life: number;
    size: number;
  }[] = [];
  constructor(private physics: Physics, pos: THREE.Vector3) {
    const cols = ['#968eaa', '#91afa3', '#d6b79a'];
    for (let i = 0; i < 3; i++) {
      const geo = stoneShape(i);
      const mat = matte("white", { map: mineral(i, cols[i]), roughness: .49 });
      const mesh = new THREE.Mesh(geo, mat);
      const home = new THREE.Vector3(i * 0.05, [.073, .203, .305][i], 0);
      mesh.position.copy(home);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.userData.pebble = i;
      this.group.add(mesh);
      this.stones.push({ mesh, mat, home, body: null, from: new THREE.Vector3(), fromQ: new THREE.Quaternion(), lastV: new THREE.Vector3() });
    }
    this.group.position.copy(pos);
    this.addCollider();
  }
  private addCollider() {
    const p = this.group.position;
    this.collider = this.physics.world.createCollider(RAPIER.ColliderDesc.cylinder(.175, .19).setTranslation(p.x + .035, p.y + .175, p.z).setFriction(0.7));
  }
  private get top() {
    return this.group.localToWorld(new THREE.Vector3(0.1, 0.32, 0));
  }
  /** stone : galet touché (quand ils sont éparpillés, on peut les pichenetter). */
  poke(stone = -1) {
    if (this.phase === 'return')
      return;
    if (this.phase === 'fallen') {
      const s = this.stones[stone] ?? this.stones[Math.floor(Math.random() * 3)];
      if (s.body) {
        s.body.wakeUp();
        s.body.setLinvel({ x: (Math.random() - 0.5) * 1.6, y: 1.3, z: (Math.random() - 0.5) * 1.2 }, true);
        s.body.setAngvel({ x: (Math.random() - 0.5) * 8, y: (Math.random() - 0.5) * 8, z: (Math.random() - 0.5) * 8 }, true);
      }
      sfx.stone(0.6);
      return;
    }
    if (this.t - this.lastClick > COMBO)
      this.clicks = 0;
    this.lastClick = this.t;
    this.clicks++;
    sfx.stone(0.5);
    this.wobble = Math.min(1.3, this.wobble + 0.7);
    ripple(this.group, this.ripples, new THREE.Vector3(0.05, 0.03, 0), 1.3);
    if (this.clicks === 2)
      this.hopT = 0;
    if (this.clicks === 3) {
      this.glow = 1;
      sfx.chime(3);
      this.burst(this.top, '#e7dcff', 12, 0.5, 0.7, -0.3, 0.07, 1.4);
      this.burst(this.top, '#d8f3e0', 8, 0.5, 0.7, -0.3, 0.06, 1.4);
    }
    if (this.clicks >= 4)
      this.topple();
  }
  private topple() {
    this.phase = 'fallen';
    this.phaseT = 0;
    this.hopT = -1;
    if (this.collider)
      this.physics.removeCollider(this.collider);
    this.collider = null;
    sfx.tumble();
    this.stones.forEach((s, i) => {
      const p = this.group.localToWorld(s.mesh.position.clone());
      const q = s.mesh.quaternion;
      const hull = stoneShape(i, true);
      const verts = hull.attributes.position.array as Float32Array;
      hull.dispose();
      const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.x, p.y + 0.03, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.3)
        .setAngularDamping(1.4)
        .setCcdEnabled(true));
      const col = RAPIER.ColliderDesc.convexHull(verts)!
        .setDensity(2.5)
        .setFriction(0.7)
        .setRestitution(0.3)
        // les galets se traversent entre eux (ils sont imbriqués au départ)
        .setCollisionGroups((0x0004 << 16) | 0xfffb);
      this.physics.world.createCollider(col, body);
      const k = i / 2;
      const a = Math.random() * Math.PI * 2;
      const sp = 0.5 + k * 1.1;
      body.setLinvel({ x: Math.cos(a) * sp, y: 0.6 + k * 1.4, z: Math.sin(a) * sp * 0.7 }, true);
      body.setAngvel({ x: (Math.random() - 0.5) * 7, y: (Math.random() - 0.5) * 7, z: (Math.random() - 0.5) * 7 }, true);
      s.body = body;
      s.lastV.set(0, 0, 0);
    });
  }
  private startReturn() {
    this.phase = 'return';
    this.phaseT = 0;
    for (const s of this.stones) {
      if (s.body)
        this.physics.world.removeRigidBody(s.body);
      s.body = null;
      s.from.copy(s.mesh.position);
      s.fromQ.copy(s.mesh.quaternion);
    }
    sfx.appear();
  }
  update(dt: number) {
    this.t += dt;
    this.ripples = updateRipples(this.ripples, dt);
    if (this.phase === 'stack') {
      this.wobble = Math.max(0, this.wobble - dt * 1.1);
      this.stones.forEach((s, i) => {
        const a = Math.sin(this.t * 10 + i * 0.8) * this.wobble;
        s.mesh.position.copy(s.home);
        s.mesh.position.x += a * 0.014 * i;
        s.mesh.rotation.set(a * 0.035 * (i + 1), 0, a * 0.07 * (i + 1));
      });
      if (this.hopT >= 0) {
        // le galet du haut saute et fait un tour sur lui-même
        this.hopT += dt;
        const k = Math.min(1, this.hopT / 0.7);
        const s = this.stones[2];
        s.mesh.position.y += Math.sin(k * Math.PI) * 0.32;
        s.mesh.rotation.x += ease(k) * Math.PI * 2;
        if (k >= 1) {
          this.hopT = -1;
          sfx.stone(0.8);
          this.wobble = Math.min(1.3, this.wobble + 0.5);
          ripple(this.group, this.ripples, new THREE.Vector3(0.05, 0.03, 0), 1.0);
        }
      }
    }
    else if (this.phase === 'fallen') {
      this.phaseT += dt;
      for (const s of this.stones) {
        if (!s.body)
          continue;
        const p = s.body.translation();
        const r = s.body.rotation();
        s.mesh.position.copy(this.group.worldToLocal(new THREE.Vector3(p.x, p.y, p.z)));
        s.mesh.quaternion.set(r.x, r.y, r.z, r.w);
        // toc ! à chaque choc
        const v = s.body.linvel();
        const nv = new THREE.Vector3(v.x, v.y, v.z);
        const dv = nv.distanceTo(s.lastV);
        if (dv > 0.7 && s.lastV.length() > 0.3)
          sfx.stone(Math.min(1, dv / 3));
        s.lastV.copy(nv);
      }
      if (this.phaseT > 3.3)
        this.startReturn();
    }
    else {
      // les galets s'envolent doucement et se rempilent, le plus gros d'abord
      this.phaseT += dt;
      let done = true;
      this.stones.forEach((s, i) => {
        const k = Math.max(0, Math.min(1, (this.phaseT - i * 0.25) / 1.1));
        if (k < 1)
          done = false;
        const e = ease(k);
        s.mesh.position.lerpVectors(s.from, s.home, e);
        s.mesh.position.y += Math.sin(k * Math.PI) * 0.45;
        s.mesh.quaternion.slerpQuaternions(s.fromQ, new THREE.Quaternion(), e);
        if (k > 0 && k < 1 && Math.random() < 1 - Math.pow(.6, 60 * dt))
          this.burst(this.group.localToWorld(s.mesh.position.clone()), '#fbe7ff', 1, 0.2, 0.2, 0, 0.05, 0.8);
      });
      if (done) {
        this.phase = 'stack';
        this.clicks = 0;
        this.wobble = 0.5;
        this.addCollider();
        sfx.chime(4);
        sfx.stone(0.4);
        ripple(this.group, this.ripples, new THREE.Vector3(0.05, 0.03, 0), 1.6, 1.4);
        this.burst(this.top, '#ffffff', 10, 0.5, 0.6, -0.3, 0.06, 1.2);
      }
    }
    // Reflet très discret de la même teinte que la pierre.
    this.glow = Math.max(0, this.glow - dt * 1.6);
    for (const stone of this.stones) {
      stone.mat.emissive.setRGB(.028, .028, .028);
      stone.mat.emissiveIntensity = this.glow;
    }
  }
}
// ===========================================================================
// Tasse de café au lait
// 1 clic : « tink », une onde sur le café, un nuage de vapeur · 2 : un des six dessins dans la mousse
// 3 : la vapeur fait des cœurs · 4 : ça bouillonne et la tasse tremble
// 5 : ça déborde ! flaque sur la table… qui s'évapore, et tout redevient calme.
export class Mug {
  group = new THREE.Group();
  burst: Burst = () => { };
  private cup = new THREE.Group();
  private tea: THREE.Mesh;
  private art: THREE.Mesh;
  private puddle: THREE.Mesh;
  private steam: THREE.Sprite[] = [];
  private ripples: {
    m: THREE.Mesh;
    t: number;
    life: number;
    size: number;
  }[] = [];
  private bubbles: {
    s: THREE.Sprite;
    t: number;
    max: number;
  }[] = [];
  private drops: {
    s: THREE.Sprite;
    t: number;
    a: number;
  }[] = [];
  private hearts: {
    s: THREE.Sprite;
    t: number;
    x: number;
  }[] = [];
  private t = 0;
  private clicks = 0;
  private lastClick = -99;
  private bounce = 0;
  private steamBoost = 0;
  private designs = Array.from({ length: 6 }, (_, i) => latteArtTexture(i));
  private remaining: number[] = [];
  private lastDesign = -1;
  private changeDesign() {
    if (!this.remaining.length)
      this.remaining = [0, 1, 2, 3, 4, 5];
    const choices = this.remaining.filter(i => i !== this.lastDesign);
    const index = choices[Math.floor(Math.random() * choices.length)];
    this.remaining.splice(this.remaining.indexOf(index), 1);
    this.lastDesign = index;
    (this.art.material as THREE.MeshStandardMaterial).map = this.designs[index];
    this.artK = 0;
  }
  private artK = 0;
  private artUntil = -1;
  private boil = 0;
  private boilUntil = -1;
  private level = 0;
  private puddleK = 0;
  private phase: 'calm' | 'overflow' | 'recover' = 'calm';
  private phaseT = 0;
  private bubbleSound = 0;
  static readonly TEA_Y = 0.34;
  constructor(physics: Physics, pos: THREE.Vector3) {
    const g = this.group;
    const glaze = matte('white', { roughness: .29, map: canvasTexture(256, 256, g => {
        const wash = g.createLinearGradient(0, 0, 0, 256);
        wash.addColorStop(0, '#fff2d8');
        wash.addColorStop(.82, '#f4d4a1');
        wash.addColorStop(1, '#b97951');
        g.fillStyle = wash;
        g.fillRect(0, 0, 256, 256);
        specks(g, 1800);
      }) });
    const mug = porcelain([[0, .042], [.145, .042], [.164, .053], [.19, .079], [.202, .12], [.214, .24], [.221, .404], [.22, .417], [.215, .422], [.208, .421], [.204, .414], [.203, .32], [.189, .13], [0, .09]], glaze);
    const handle = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      new THREE.Vector3(.203, .334, 0), new THREE.Vector3(.312, .33, 0), new THREE.Vector3(.356, .266, 0), new THREE.Vector3(.319, .172, 0), new THREE.Vector3(.193, .12, 0)
    ]), 22, .029, 10), matte('#f6d9aa', { roughness: .3 }));
    const saucer = porcelain([[0, .001], [.215, .001], [.29, .018], [.352, .046], [.36, .056], [.355, .064], [.33, .062], [.24, .044], [.2, .04], [0, .042]], matte('#e7b5b4', { roughness: .34 }));
    this.tea = new THREE.Mesh(new THREE.CircleGeometry(.205, 40), matte('white', { map: crema(), roughness: .21 }));
    this.tea.rotation.x = -Math.PI / 2;
    this.tea.position.y = Mug.TEA_Y;
    // dessin dans la mousse (latte art)
    this.art = new THREE.Mesh(new THREE.CircleGeometry(0.2, 32), new THREE.MeshStandardMaterial({ map: this.designs[0], transparent: true, opacity: 0, depthWrite: false, roughness: 0.5 }));
    this.art.rotation.x = -Math.PI / 2;
    this.art.position.y = Mug.TEA_Y + .003;
    this.art.renderOrder = 1;
    this.cup.add(mug, this.tea, this.art, handle);
    g.add(saucer, this.cup);
    // flaque quand ça déborde
    this.puddle = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), new THREE.MeshStandardMaterial({ map: puddleTexture(), transparent: true, opacity: 0, depthWrite: false, roughness: 0.15, color: '#d4a276' }));
    this.puddle.rotation.x = -Math.PI / 2;
    this.puddle.position.y = 0.006;
    this.puddle.visible = false;
    this.puddle.renderOrder = 1;
    this.puddle.raycast = () => { };
    g.add(this.puddle);
    g.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = o !== this.puddle && o !== this.art;
        o.receiveShadow = true;
        o.userData.mug = true;
      }
    });
    const vapor = mist();
    for (let i = 0; i < 7; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: vapor, color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }));
      s.userData.phase = i / 7;
      g.add(s);
      s.raycast = () => { };
      this.steam.push(s);
    }
    g.position.copy(pos);
    physics.fixedBox(0.3, 0.2, 0.3, { x: pos.x, y: 0.2, z: pos.z });
  }
  private get surface() {
    return this.cup.localToWorld(new THREE.Vector3(0, this.tea.position.y + 0.02, 0));
  }
  poke() {
    sfx.clink();
    if (this.phase !== 'calm') {
      this.bounce = Math.max(this.bounce, 0.5);
      return;
    }
    if (this.t - this.lastClick > COMBO)
      this.clicks = 0;
    this.lastClick = this.t;
    this.clicks++;
    const c = this.clicks;
    this.bounce = 1;
    this.steamBoost = Math.min(1.6, this.steamBoost + 0.7);
    ripple(this.cup, this.ripples, new THREE.Vector3(0, this.tea.position.y + 0.004, 0), 0.4, 0.9, 0.8);
    if (c >= 2)
      this.artUntil = this.t + 10;
    if (c === 2) {
      this.changeDesign();
      sfx.steamPuff();
    }
    if (c === 3 || c === 4) {
      for (let i = 0; i < 3; i++)
        this.hearts.push(this.makeHeart(-i * 0.3));
      sfx.chime(2);
    }
    if (c === 4) {
      this.boilUntil = this.t + 3;
      this.boil = Math.max(this.boil, 0.7);
      sfx.bubbles(6);
    }
    if (c >= 5) {
      this.phase = 'overflow';
      this.phaseT = 0;
      this.boil = 1;
      this.steamBoost = 2.6;
      sfx.bubbles(10);
      sfx.splash();
      this.burst(this.surface, '#fff3e2', 14, 0.35, 1.4, -2.2, 0.06, 0.9);
    }
  }
  private makeHeart(delay: number) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: heartTexture('#ffffff'), transparent: true, opacity: 0, depthWrite: false }));
    s.scale.setScalar(0.14 + Math.random() * 0.06);
    s.visible = false;
    this.group.add(s);
    s.raycast = () => { };
    return { s, t: delay, x: (Math.random() - 0.5) * 0.25 };
  }
  update(dt: number) {
    this.t += dt;
    const t = this.t;
    // phases
    if (this.phase === 'overflow') {
      this.phaseT += dt;
      this.boil = 1;
      this.level += (1 - this.level) * Math.min(1, dt * 3);
      this.puddleK = Math.min(1, this.puddleK + dt * 0.45);
      this.steamBoost = Math.max(this.steamBoost, 2);
      this.artUntil = Math.max(this.artUntil, t + 1);
      if (Math.random() < dt * 14)
        this.spawnDrop();
      if (this.phaseT > 3.5) {
        this.phase = 'recover';
        this.phaseT = 0;
        sfx.steamPuff();
      }
    }
    else if (this.phase === 'recover') {
      // tout se calme : la flaque s'évapore en vapeur, le café redescend
      this.phaseT += dt;
      this.boil = Math.max(0, this.boil - dt * 0.7);
      this.level = Math.max(0, this.level - dt * 0.5);
      this.puddleK = Math.max(0, this.puddleK - dt * 0.33);
      if (this.puddleK > 0.05 && Math.random() < dt * 10) {
        const a = Math.random() * Math.PI * 2;
        const r = 0.3 + Math.random() * 0.35 * this.puddleK;
        this.burst(this.group.localToWorld(new THREE.Vector3(Math.cos(a) * r, 0.05, Math.sin(a) * r)), '#ffffff', 1, 0.1, 0.5, 0.1, 0.08, 1.2);
      }
      if (this.phaseT > 3.3 && this.puddleK <= 0 && this.level <= 0) {
        this.phase = 'calm';
        this.clicks = 0;
        this.artUntil = -1;
        sfx.chime(3);
        this.burst(this.surface, '#fff6e8', 10, 0.4, 0.6, -0.3, 0.06, 1.2);
      }
    }
    else {
      if (t > this.boilUntil)
        this.boil = Math.max(0, this.boil - dt * 0.8);
      else
        this.boil = Math.min(1, this.boil + dt);
      this.level = Math.max(0, this.level - dt * 0.5);
      this.puddleK = Math.max(0, this.puddleK - dt * 0.5);
    }
    // rebond (écrasé puis étiré) et tremblement quand ça bouillonne
    this.bounce = Math.max(0, this.bounce - dt * 2.2);
    const sy = 1 + Math.sin((1 - this.bounce) * Math.PI * 3) * this.bounce * 0.12;
    this.cup.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy));
    const shake = this.boil * (this.phase === 'overflow' ? 1.6 : 1);
    this.cup.position.set(Math.sin(t * 57) * 0.007 * shake, 0, Math.cos(t * 49) * 0.005 * shake);
    this.cup.rotation.z = Math.sin(t * 41) * 0.035 * shake;
    // niveau du café (il dépasse du bord quand ça déborde)
    this.tea.position.y = Mug.TEA_Y + this.level * 0.088;
    const ts = 1 + this.level * 0.11;
    this.tea.scale.set(ts, ts, 1);
    this.art.position.y = this.tea.position.y + 0.003;
    this.art.scale.set(ts, ts, 1);
    this.artK += ((t < this.artUntil ? 1 : 0) - this.artK) * Math.min(1, dt * 2);
    (this.art.material as THREE.MeshStandardMaterial).opacity = this.artK * (1 - this.boil * 0.6);
    this.art.visible = this.artK > 0.01;
    this.art.rotation.z += dt * (0.25 + this.boil * 2);
    // flaque
    this.puddle.visible = this.puddleK > 0.005;
    const ps = 0.25 + this.puddleK * 0.75;
    this.puddle.scale.set(ps, ps, 1);
    (this.puddle.material as THREE.MeshStandardMaterial).opacity = Math.min(1, this.puddleK * 1.6) * 0.85;
    // bulles
    if (this.boil > 0.05 && Math.random() < dt * 16 * this.boil) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: '#fff1dc', transparent: true, depthWrite: false }));
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.16 * ts;
      s.position.set(Math.cos(a) * r, this.tea.position.y + 0.01, Math.sin(a) * r);
      s.scale.setScalar(0.001);
      this.cup.add(s);
      s.raycast = () => { };
      this.bubbles.push({ s, t: 0, max: 0.35 + Math.random() * 0.4 });
    }
    this.bubbles = this.bubbles.filter((b) => {
      b.t += dt;
      const k = b.t / b.max;
      b.s.scale.setScalar(0.012 + k * 0.045);
      b.s.position.y = this.tea.position.y + 0.01 + k * 0.015;
      if (k >= 1) {
        b.s.removeFromParent();
        b.s.material.dispose();
        if (Math.random() < 0.3)
          ripple(this.cup, this.ripples, new THREE.Vector3(b.s.position.x, this.tea.position.y + 0.004, b.s.position.z), 0.12, 0.5, 0.5);
        return false;
      }
      return true;
    });
    if (this.boil > 0.3) {
      this.bubbleSound -= dt;
      if (this.bubbleSound <= 0) {
        sfx.bubbles(2);
        this.bubbleSound = 0.3 + Math.random() * 0.3;
      }
    }
    // gouttes qui coulent le long de la tasse
    this.drops = this.drops.filter((d) => {
      d.t += dt;
      const k = d.t / 0.7;
      const f = ease(Math.min(1, k));
      const r = .227 - .024 * f - .034 * Math.pow(f, 10);
      d.s.position.set(Math.cos(d.a) * r, 0.43 - ease(Math.min(1, k)) * 0.38, Math.sin(d.a) * r);
      if (k >= 1) {
        d.s.removeFromParent();
        d.s.material.dispose();
        return false;
      }
      return true;
    });
    this.ripples = updateRipples(this.ripples, dt);
    // vapeur (plus forte juste après un clic)
    this.steamBoost = Math.max(0, this.steamBoost - dt * 0.45);
    const boost = this.steamBoost;
    for (const s of this.steam) {
      const ph = s.userData.phase = (s.userData.phase + dt * (.21 + boost * .12)) % 1;
      s.position.set(Math.sin(ph * 6 + s.userData.phase * 9) * (0.06 + boost * 0.03), 0.4 + ph * (.65 + boost * .35), Math.cos(ph * 5) * 0.04);
      s.scale.set(.19 + ph * .18, .43 + ph * .22 + boost * .13, 1);
      s.material.rotation = .17 * Math.sin(t + ph * 5);
      (s.material as THREE.SpriteMaterial).opacity = Math.sin(ph * Math.PI) * Math.min(0.85, 0.19 * (1 + boost * 0.8));
    }
    // cœurs de vapeur
    this.hearts = this.hearts.filter((h) => {
      h.t += dt;
      h.s.visible = h.t > 0;
      if (h.t < 0)
        return true;
      const k = h.t / 2.2;
      h.s.position.set(h.x + Math.sin(h.t * 3) * 0.05, 0.5 + k * 1.0, 0);
      (h.s.material as THREE.SpriteMaterial).opacity = Math.sin(Math.min(1, k) * Math.PI) * 0.9;
      if (k >= 1) {
        h.s.removeFromParent();
        h.s.material.dispose();
        return false;
      }
      return true;
    });
  }
  private spawnDrop() {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softDotTexture(), color: '#d4a276', transparent: true, depthWrite: false }));
    s.scale.setScalar(0.045);
    this.cup.add(s);
    s.raycast = () => { };
    this.drops.push({ s, t: 0, a: Math.random() * Math.PI * 2 });
  }
}
function latteArtTexture(pattern: number) {
  return canvasTexture(256, 256, (g) => {
    g.translate(128, 128);
    g.fillStyle = '#fff0cf';
    const oval = (x: number, y: number, a: number, b: number, r = 0) => {
      g.beginPath();
      g.ellipse(x, y, a, b, r, 0, Math.PI * 2);
      g.fill();
    };
    const heart = (y: number, s: number) => {
      g.save();
      g.translate(0, y);
      g.scale(s, s);
      g.beginPath();
      g.moveTo(0, 69);
      g.bezierCurveTo(-122, -7, -59, -93, 0, -41);
      g.bezierCurveTo(59, -93, 122, -7, 0, 69);
      g.fill();
      g.restore();
    };
    const clear = () => { g.globalCompositeOperation = 'destination-out'; };
    const milk = () => { g.globalCompositeOperation = 'source-over'; };
    if (pattern === 1) {
      heart(0, 1.27);
      clear();
      heart(-2, 1.04);
      milk();
      heart(-4, .85);
      clear();
      heart(-6, .63);
      milk();
      heart(-7, .46);
      return;
    }
    if (pattern === 2) {
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        oval(53 * Math.cos(a), 53 * Math.sin(a), 35, 17, a);
      }
      clear();
      oval(0, 0, 27, 27);
      milk();
      oval(0, 0, 19, 19);
      return;
    }
    if (pattern === 3) {
      oval(0, 8, 73, 59);
      for (const d of [-1, 1]) {
        g.beginPath();
        g.moveTo(d * 68, -10);
        g.lineTo(d * 61, -78);
        g.lineTo(d * 16, -42);
        g.fill();
        clear();
        oval(d * 28, 3, 8, 11);
        milk();
      }
      clear();
      oval(0, 20, 7, 5);
      g.strokeStyle = '#fff';
      g.lineWidth = 4;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-21, 30);
      g.quadraticCurveTo(-11, 41, 0, 25);
      g.quadraticCurveTo(11, 41, 21, 30);
      g.stroke();
      milk();
      for (const d of [-1, 1])
        for (let j = 0; j < 2; j++)
          oval(d * 80, 21 + j * 13, 19, 2, d * (j - .5) * .28);
      return;
    }
    if (pattern === 4) {
      oval(-14, -6, 72, 72);
      clear();
      oval(12, -27, 66, 66);
      milk();
      for (const [x, y, r] of [[43, -19, 23], [14, 9, 10], [65, 22, 9], [9, -62, 8]]) {
        g.beginPath();
        for (let j = 0; j < 8; j++) {
          const a = j * Math.PI / 4, l = j % 2 ? r * .28 : r;
          g.lineTo(x + l * Math.cos(a), y + l * Math.sin(a));
        }
        g.closePath();
        g.fill();
      }
      return;
    }
    if (pattern === 5) {
      for (let i = 0; i < 4; i++) {
        heart(28 - i * 27, 1.14 - i * .18);
        clear();
        heart(13 - i * 27, 1.03 - i * .18);
        milk();
      }
      heart(-57, .38);
      g.beginPath();
      g.moveTo(-6, -40);
      g.lineTo(0, 101);
      g.lineTo(6, -40);
      g.fill();
      return;
    }
    // Rosace versée en éventail, terminée par un cœur et un trait de lait.
    for (let i = 0; i < 6; i++)
      for (const d of [-1, 1]) {
        const y = -28 + i * 16, w = 85 - i * 7;
        g.beginPath();
        g.moveTo(0, y + 22);
        g.bezierCurveTo(d * w * .62, y + 10, d * w * .79, y - 42, d * w, y - 30);
        g.bezierCurveTo(d * w * 1.1, y - 9, d * w * .52, y + 21, 0, y + 27);
        g.fill();
      }
    g.beginPath();
    g.moveTo(0, 2);
    g.bezierCurveTo(-83, -57, -23, -96, 0, -59);
    g.bezierCurveTo(23, -96, 83, -57, 0, 2);
    g.fill();
    g.beginPath();
    g.moveTo(-5, -20);
    g.lineTo(1, 97);
    g.lineTo(5, -20);
    g.fill();
  });
}
function puddleTexture() {
  return canvasTexture(256, 256, (g) => {
    g.fillStyle = '#ffffff';
    g.filter = 'blur(4px)';
    // forme irrégulière : quelques disques qui se chevauchent
    const blobs: Array<[
      number,
      number,
      number
    ]> = [
      [128, 128, 84],
      [70, 140, 46],
      [180, 100, 50],
      [150, 186, 40],
      [96, 82, 38],
      [200, 160, 30],
    ];
    for (const [x, y, r] of blobs) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }
  });
}
// Même déformation pour le rendu et l'enveloppe physique allégée.
function stoneShape(i: number, low = false) {
  const geo = new THREE.SphereGeometry(1, low ? 8 : 22, low ? 5 : 12), p = geo.attributes.position;
  const r = .18 - i * .035;
  for (let k = 0; k < p.count; k++) {
    const x = p.getX(k), y = p.getY(k), z = p.getZ(k);
    const f = 1 + .08 * Math.sin(3 * x + 2 * z + i * 3) + .045 * Math.cos(5 * z - 2 * y + i);
    p.setXYZ(k, r * (x * f + .09 * y), r * .41 * y * (1.24 - .24 * y * y), r * .88 * z * f);
  }
  geo.computeVertexNormals();
  return geo;
}
function mineral(i: number, base: string) {
  return canvasTexture(256, 256, g => {
    g.fillStyle = base;
    g.fillRect(0, 0, 256, 256);
    for (let j = 0; j < 3; j++) {
      g.beginPath();
      for (let x = 0; x <= 256; x++) {
        const a = x * Math.PI / 128;
        g.lineTo(x, 85 + i * 24 + j * 6 + 27 * Math.sin(a + i) + 6 * Math.sin(3 * a) + 2 * Math.sin(8 * a + j * .2));
      }
      g.strokeStyle = 'rgba(255,248,225,.72)';
      g.lineWidth = j === 0 ? 5 : 1;
      g.stroke();
    }
    specks(g, 6200);
  });
}
function specks(g: CanvasRenderingContext2D, n: number) {
  for (let j = 0; j < n; j++) {
    g.fillStyle = j % 2 ? 'rgba(69,42,30,.19)' : 'rgba(255,252,222,.29)';
    const r = .35 + Math.random() ** 6 * 1.8;
    g.fillRect(Math.random() * 256, Math.random() * 256, r, r);
  }
}
function porcelain(profile: number[][], mat: THREE.Material) {
  return new THREE.Mesh(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 32), mat);
}
function crema() {
  return canvasTexture(256, 256, g => {
    const grad = g.createRadialGradient(120, 116, 4, 128, 128, 128);
    for (const [r, c] of [[0, '#d9aa7c'], [.62, '#c99061'], [.83, '#c18657'], [.94, '#edbe88'], [.975, '#f6d59f'], [1, '#96603c']] as const)
      grad.addColorStop(r, c);
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    specks(g, 1600);
    for (let j = 0; j < 380; j++) {
      const a = Math.random() * 6.283, r = 109 + Math.random() * 16;
      g.beginPath();
      g.arc(128 + r * Math.cos(a), 128 + r * Math.sin(a), .4 + Math.random() ** 4 * 2.7, 0, Math.PI * 2);
      g.fillStyle = '#92593473';
      g.fill();
      g.strokeStyle = '#fff0cdad';
      g.stroke();
    }
    g.strokeStyle = '#fff4dc99';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(128, 128, 102, 3.65, 4.29);
    g.stroke();
  });
}
function mist() {
  return canvasTexture(128, 256, g => {
    g.filter = 'blur(9px)';
    g.lineWidth = 14;
    g.strokeStyle = 'white';
    g.beginPath();
    g.moveTo(58, 231);
    g.bezierCurveTo(136, 156, -21, 137, 86, 25);
    g.stroke();
  });
}
