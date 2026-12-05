// Chef d'orchestre : scène, physique, boîte, cartes, interactions.
import * as THREE from 'three';
import { ACQUIS, BOX, CARD, COMPARTMENTS } from '../config';
import { dueAtFor, dueLabel, isDue, resolveMove } from '../data/leitner';
import { repo } from '../data/repo';
import type { CardContent, CardState, User } from '../data/types';
import { sfx } from './audio';
import { LeitnerBox } from './box';
import { CardObject } from './cardObject';
import { Decor, TABLE } from './decor';
import { Dust, Sparkles } from './effects';
import { onCardFont, onImageLoaded } from './faceRenderer';
import { driveBody, Physics } from './physics';
import { Prop, Props } from './props';
import { Stage } from './stage';

export interface GameHooks {
  onZoom?(card: CardObject | null): void;
  onFlip?(card: CardObject): void;
  onCounts?(): void;
  onToast?(msg: string): void;
  onCreateRequest?(color?: string): void;
  onReview?(ok: boolean, card: CardObject): void;
}

interface Press {
  x: number;
  y: number;
  t: number;
  card?: CardObject;
  prop?: Prop;
  pile?: boolean;
  cat?: boolean;
  bonsai?: boolean;
  pebble?: number;
  mug?: boolean;
  corner?: boolean;
  moved: boolean;
}

const HOLD_Y = 1.28;
const HOLD_TILT = -0.42;
const MAX_TEXTURED = 64;

export class Game {
  stage: Stage;
  physics!: Physics;
  box!: LeitnerBox;
  decor!: Decor;
  props!: Props;
  sparkles = new Sparkles();
  dust = new Dust();
  cards = new Map<string, CardObject>();
  /** cartes hors de la boîte (en cours de création, envoyées…) */
  floating = new Set<CardObject>();
  cardLayer = new THREE.Group();
  owner: User | null = null;
  rule: 'reset' | 'back' = 'reset';
  readOnly = false;
  hooks: GameHooks = {};
  zoomed: CardObject | null = null;
  /** objet tenu en main (carte ou outil) */
  held: { card?: CardObject; prop?: Prop; target: THREE.Vector3; vel: THREE.Vector3; last: THREE.Vector3 } | null = null;
  hovered: CardObject | null = null;
  /** l'éditeur prend la main sur les pointeurs quand il est ouvert */
  pointerDelegate: null | {
    down(e: PointerEvent): boolean;
    move(e: PointerEvent): void;
    up(e: PointerEvent): void;
  } = null;
  updaters: Array<(dt: number) => void> = [];
  private backdrop: THREE.Mesh;
  private backdropLevel = 0;
  backdropTarget = 0;
  private press: Press | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private panning = false;
  private panVel = 0; // vitesse du glissé (unités/s), pour l'élan
  private panT = 0;
  private edgeDir = 0; // -1 / 0 / 1 : carte tenue au bord de l'écran
  private clock = new THREE.Clock();
  private needsTextures = true;
  private lastPointer = { x: 0, y: 0 };

  private constructor(canvas: HTMLCanvasElement) {
    this.stage = new Stage(canvas);
    const bd = new THREE.Mesh(
      new THREE.PlaneGeometry(60, 60),
      new THREE.MeshBasicMaterial({ color: '#fbeef2', transparent: true, opacity: 0, depthWrite: false }),
    );
    bd.renderOrder = 5;
    bd.visible = false;
    this.backdrop = bd;
    this.stage.camera.add(bd);
  }

  static async create(canvas: HTMLCanvasElement): Promise<Game> {
    const g = new Game(canvas);
    g.physics = await Physics.create();
    g.box = new LeitnerBox(g.physics);
    g.decor = new Decor(g.physics);
    g.props = new Props(g.physics);
    const sc = g.stage.scene;
    sc.add(g.decor.group, g.box.group, g.props.group, g.cardLayer, g.sparkles.group, g.dust.points);
    const burst = g.sparkles.burst.bind(g.sparkles);
    g.decor.mug.burst = burst;
    g.decor.pebbles.burst = burst;
    g.bindInput();
    onImageLoaded(() => {
      for (const c of g.cards.values()) c.redraw();
    });
    document.fonts?.ready.then(() => {
      for (const c of g.cards.values()) c.redraw();
    });
    // mode Dys : toutes les cartes sont redessinées avec la nouvelle police
    onCardFont(() => {
      for (const c of g.cards.values()) c.redraw();
    });
    g.loop();
    return g;
  }

  // =============== Chargement ===============
  loadOwner(user: User, opts: { readOnly?: boolean } = {}) {
    this.closeZoom(true);
    for (const c of this.cards.values()) c.dispose(this.physics);
    this.cards.clear();
    this.owner = user;
    this.readOnly = !!opts.readOnly;
    this.rule = repo.classOf(user)?.errorRule ?? 'reset';
    const fresh = opts.readOnly ? [] : repo.syncAssignments(user);
    const freshIds = new Set(fresh.map((s) => s.id));
    for (const s of repo.statesOf(user.id)) {
      if (freshIds.has(s.id)) continue;
      this.spawnCard(s);
    }
    this.layout(false);
    // sur un écran étroit, la vue commence sur la boîte 1
    this.stage.update(0.016);
    this.stage.panTo(-this.stage.maxPan);
    // les nouvelles cartes du prof tombent du ciel dans le compartiment 1
    fresh.forEach((s, i) => setTimeout(() => this.dropFromSky(s), 600 + i * 260));
    if (fresh.length) this.hooks.onToast?.(`✉ ${fresh.length} nouvelle${fresh.length > 1 ? 's' : ''} carte${fresh.length > 1 ? 's' : ''} de ton enseignant·e !`);
  }

  private spawnCard(s: CardState): CardObject | null {
    const content = repo.contents.get(s.contentId);
    if (!content) return null;
    const c = new CardObject(s, content);
    this.cards.set(s.id, c);
    this.cardLayer.add(c.group);
    return c;
  }

  dropFromSky(s: CardState) {
    const c = this.spawnCard(s);
    if (!c) return;
    const x = this.box.compX(s.box) + (Math.random() - 0.5) * 0.2;
    c.group.position.set(x, 3.2, this.box.frontInnerZ - 0.4 - Math.random() * 0.3);
    c.group.quaternion.setFromEuler(new THREE.Euler(-0.9 + Math.random() * 0.4, (Math.random() - 0.5) * 0.6, (Math.random() - 0.5) * 0.5));
    c.mode = 'free';
    c.originBox = s.box;
    c.forceBox = s.box;
    c.setTexLevel(1);
    c.makeDynamic(this.physics);
    this.needsTextures = true;
  }

  // =============== Mise en page de la boîte ===============
  inLayout(c: CardObject) {
    return c.mode === 'filed' || c.mode === 'zoom';
  }

  layout(animate = true) {
    const groups: CardObject[][] = COMPARTMENTS.map(() => []);
    for (const c of this.cards.values()) if (this.inLayout(c)) groups[c.state.box].push(c);
    const now = Date.now();
    const counts: number[] = [];
    const due: number[] = [];
    groups.forEach((list, i) => {
      list.sort((a, b) => a.state.order - b.state.order);
      counts.push(list.length);
      due.push(list.filter((c) => isDue(c.state, now)).length);
      list.forEach((c, k) => {
        c.slotIndex = k;
        c.raised = isDue(c.state, now) && !this.readOnly;
        this.box.slot(i, k, c.raised, { pos: c.restPos, quat: c.restQuat });
        if (c.mode !== 'filed') return;
        c.group.visible = k < BOX.maxVisiblePerComp || !!c.tween;
        if (!animate) {
          c.tween = null;
          c.group.position.copy(c.restPos);
          c.group.quaternion.copy(c.restQuat);
        } else if (!c.tween && c.group.position.distanceToSquared(c.restPos) > 1e-6) {
          c.tweenTo(() => c.restPos, () => c.restQuat, 0.35, 0);
        }
      });
    });
    // les cartes en vol comptent aussi pour la taille de la boîte
    for (const c of this.cards.values()) if (!this.inLayout(c)) counts[c.state.box]++;
    this.box.setCounts(counts, due);
    this.needsTextures = true;
    this.hooks.onCounts?.();
  }

  private maxOrder(box: number) {
    let m = 0;
    for (const c of this.cards.values()) if (c.state.box === box) m = Math.max(m, c.state.order);
    return m;
  }

  /** Choisit quelles cartes méritent une vraie texture (mémoire GPU limitée). */
  private updateTextures() {
    this.needsTextures = false;
    const scored: Array<[CardObject, number, 0 | 1 | 2]> = [];
    for (const c of this.cards.values()) {
      if (c.mode === 'zoom' || c.mode === 'edit') scored.push([c, 1000, 2]);
      else if (c.mode !== 'filed') scored.push([c, 500, 1]);
      else if (!c.group.visible) scored.push([c, -1, 0]);
      else scored.push([c, (c.raised ? 50 : 0) + Math.max(0, 40 - c.slotIndex * 8), 1]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    scored.forEach(([c, score, lvl], i) => {
      const keep = i < MAX_TEXTURED && score > 0 && (score >= 8 || i < 24);
      c.setTexLevel(keep ? lvl : 0);
    });
  }

  // =============== Saisie / dépôt ===============
  private startHoldCard(c: CardObject) {
    if (this.readOnly) return;
    if (c.mode === 'zoom') this.closeZoom(false);
    if (c.mode === 'filed') c.originBox = c.state.box;
    if (c.mode === 'filed' || c.mode === 'free' || c.mode === 'zoom') {
      c.mode = 'held';
      c.tween = null;
      c.hoverTarget = 0;
      c.forceBox = undefined;
      c.makeDynamic(this.physics);
      this.held = { card: c, target: c.group.position.clone(), vel: new THREE.Vector3(), last: c.group.position.clone() };
      c.comp = this.box.compAt(c.group.position.x);
      sfx.pickup();
      this.layout();
    }
  }

  private startHoldProp(p: Prop) {
    if (p.phase !== 'live') return;
    p.held = true;
    p.body.wakeUp();
    const pos = p.group.position.clone();
    this.held = { prop: p, target: pos.clone(), vel: new THREE.Vector3(), last: pos.clone() };
    sfx.tool();
  }

  private holdTargetFromPointer(x: number, y: number): THREE.Vector3 | null {
    const ray = this.stage.ray(x, y).ray;
    // on vise au niveau de la boîte, la carte flotte au-dessus (le doigt ne la cache pas)
    const aim = this.held?.prop ? 0.3 : 0.62;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -aim);
    const p = new THREE.Vector3();
    if (!ray.intersectPlane(plane, p)) return null;
    p.y = this.held?.prop ? 0.55 : HOLD_Y;
    p.x = THREE.MathUtils.clamp(p.x, -TABLE.halfW + 0.6, TABLE.halfW - 0.6);
    p.z = THREE.MathUtils.clamp(p.z, TABLE.back + 0.6, TABLE.front - 0.3);
    return p;
  }

  private release() {
    const h = this.held;
    if (!h) return;
    this.held = null;
    if (h.card) {
      const c = h.card;
      c.mode = 'free';
      c.settle = 0;
      c.freeTime = 0;
      c.body!.wakeUp();
      const v = c.body!.linvel();
      const s = Math.hypot(v.x, v.y, v.z);
      if (s > 7) c.body!.setLinvel({ x: (v.x / s) * 7, y: (v.y / s) * 7, z: (v.z / s) * 7 }, true);
      sfx.paperSlide();
    }
    if (h.prop) {
      const b = h.prop.body;
      h.prop.held = false;
      h.prop.sinceActive = 0;
      b.wakeUp();
      // un lancer reste doux
      const v = b.linvel();
      const s = Math.hypot(v.x, v.y, v.z);
      if (s > 6) b.setLinvel({ x: (v.x / s) * 6, y: (v.y / s) * 6, z: (v.z / s) * 6 }, true);
    }
  }

  /** Applique la règle de Leitner et range la carte. */
  fileCard(c: CardObject, dropped: number, opts: { review?: boolean } = {}) {
    const from = c.originBox;
    const s = c.state;
    let to = dropped;
    let review: null | { ok: boolean } = null;
    if (c.forceBox !== undefined) to = c.forceBox;
    else if (opts.review !== false) {
      const r = resolveMove(from, dropped, this.rule, isDue(s));
      to = r.to;
      review = r.review;
      if (r.corrected && !review) this.tooEarly(s.dueAt);
      if (r.corrected && review?.ok) this.hooks.onToast?.(`🌱 Une boîte à la fois : direction la boîte ${COMPARTMENTS[to].label}`);
      if (r.corrected && review && !review.ok) this.hooks.onToast?.(`↺ Retour en boîte ${COMPARTMENTS[to].label} pour la revoir bientôt`);
    }
    c.forceBox = undefined;
    if (review) this.recordReview(c, from, to, review.ok);
    else if (to !== s.box) s.box = to;
    s.order = this.maxOrder(to) + 1;
    s.box = to;
    if (!this.readOnly) repo.put('state', s);
    c.removeBody(this.physics);
    c.mode = 'filed';
    c.setFlipped(false);
    c.comp = -1;
    this.box.highlight(-1);
    this.layout();
    c.group.visible = true;
    c.tweenTo(() => c.restPos, () => c.restQuat, 0.6, 0.28, () => {
      sfx.file();
      this.box.pop(to);
      this.celebrate(c);
      this.layout();
    });
  }

  recordReview(c: CardObject, from: number, to: number, ok: boolean) {
    const s = c.state;
    s.box = to;
    s.seen++;
    ok ? s.ok++ : s.ko++;
    s.lastAt = Date.now();
    s.dueAt = dueAtFor(to);
    repo.logReview(s, from, to, ok);
    repo.put('state', s);
    if (ok) {
      sfx.success();
      c.celebrate = to === ACQUIS ? 2 : 1;
      if (to === ACQUIS) this.hooks.onToast?.(from === ACQUIS ? '✿ Toujours acquise ! Elle reviendra dans 45 jours' : '✿ Carte acquise ! Bravo !');
    } else sfx.retry();
    this.hooks.onReview?.(ok, c);
  }

  /** Petites étincelles pastel quand une carte réussie arrive dans sa boîte. */
  private celebrate(c: CardObject) {
    if (!c.celebrate) return;
    const top = c.group.position.clone().add(new THREE.Vector3(0, CARD.H * 0.55, 0));
    const col = COMPARTMENTS[c.state.box].color;
    this.sparkles.burst(top, col, c.celebrate > 1 ? 30 : 14, 0.5, 0.9, -1.2, 0.07, 1.1);
    this.sparkles.burst(top, '#ffffff', c.celebrate > 1 ? 14 : 6, 0.4, 0.8, -1.2, 0.05, 1.0);
    c.celebrate = 0;
  }

  private evaporate(c: CardObject) {
    c.removeBody(this.physics);
    c.mode = 'evap';
    c.evapT = 0;
    c.comp = -1;
    this.box.highlight(-1);
    if (c.texLevel === 0) c.setTexLevel(1);
    c.startDissolve();
    sfx.evaporate();
  }

  private returnHome(c: CardObject) {
    // revient doucement dans le compartiment d'où elle vient
    c.state.box = c.originBox;
    c.mode = 'filed';
    c.setFlipped(false);
    c.state.order = this.maxOrder(c.originBox) + 1;
    this.layout();
    c.group.position.copy(c.restPos).add(new THREE.Vector3(0, 0.9, 0));
    c.group.quaternion.copy(c.restQuat);
    c.group.visible = true;
    c.dissolve.value = 1;
    c.materialize = true;
    c.tweenTo(() => c.restPos, () => c.restQuat, 1.1, 0, () => sfx.file());
    sfx.appear();
  }

  // =============== Zoom ===============
  openZoom(c: CardObject) {
    if (this.zoomed === c) return;
    if (this.zoomed) this.closeZoom(false);
    if (c.mode === 'free' || c.mode === 'held') {
      if (this.held?.card === c) this.held = null;
      c.removeBody(this.physics);
    }
    if (c.mode !== 'filed' && c.mode !== 'free' && c.mode !== 'held') return;
    if (c.mode !== 'filed') {
      c.state.box = c.originBox;
    } else c.originBox = c.state.box;
    c.mode = 'zoom';
    c.hoverTarget = 0;
    c.group.visible = true;
    this.zoomed = c;
    this.backdropTarget = 1;
    c.tweenTo(() => this.zoomPose().pos, () => this.zoomPose().quat, 0.55, 0.15);
    sfx.select();
    this.needsTextures = true;
    this.layout();
    this.hooks.onZoom?.(c);
  }

  // =============== Séance de révision ===============
  /** vrai pendant « Réviser » : après chaque réponse, la carte suivante s'ouvre seule */
  reviewing = false;

  /** Cartes à revoir, de la boîte 1 vers les suivantes, celles de devant d'abord. */
  dueCards(): CardObject[] {
    return [...this.cards.values()]
      .filter((c) => c.raised && c.mode === 'filed')
      .sort((a, b) => a.state.box - b.state.box || a.slotIndex - b.slotIndex);
  }

  startReview(): boolean {
    if (this.readOnly) return false;
    const next = this.dueCards()[0];
    if (!next) return false;
    this.stage.panTo(this.box.compX(next.state.box));
    this.openZoom(next);
    this.reviewing = true;
    return true;
  }

  zoomPose() {
    return window.innerWidth < 700
      ? this.stage.frontPose(CARD.W, CARD.H, 0.48, 0.06, 0.8)
      : this.stage.frontPose(CARD.W, CARD.H, 0.57, 0.06, 0.8);
  }

  closeZoom(instant = false) {
    this.reviewing = false;
    const c = this.zoomed;
    if (!c) return;
    this.zoomed = null;
    this.backdropTarget = 0;
    if (c.mode === 'zoom') {
      c.mode = 'filed';
      c.setFlipped(false);
      this.layout();
      if (instant) {
        c.tween = null;
        c.group.position.copy(c.restPos);
        c.group.quaternion.copy(c.restQuat);
      } else c.tweenTo(() => c.restPos, () => c.restQuat, 0.5, 0.1, () => sfx.file());
    }
    this.needsTextures = true;
    this.hooks.onZoom?.(null);
  }

  /** Message quand on veut faire avancer une carte avant son jour de révision. */
  private tooEarly(dueAt: number) {
    this.hooks.onToast?.(`⏳ Pas si vite ! Cette carte se révise ${dueLabel(dueAt)}`);
  }

  /** Réponse donnée avec les boutons (ou les flèches du clavier). */
  answerZoomed(ok: boolean) {
    const c = this.zoomed;
    if (!c || this.readOnly) return;
    // « Je savais » n'est possible que le jour de la révision : sinon on sauterait les étapes
    if (ok && !isDue(c.state)) {
      this.tooEarly(c.state.dueAt);
      return;
    }
    this.zoomed = null;
    this.backdropTarget = 0;
    const from = c.state.box;
    c.originBox = from;
    const to = ok ? Math.min(from + 1, ACQUIS) : this.rule === 'reset' ? 0 : Math.max(0, from - 1);
    this.recordReview(c, from, to, ok);
    c.state.order = this.maxOrder(to) + 1;
    c.mode = 'filed';
    c.setFlipped(false);
    this.layout();
    c.tweenTo(() => c.restPos, () => c.restQuat, 0.85, 0.7, () => {
      sfx.file();
      this.box.pop(to);
      this.celebrate(c);
    });
    this.hooks.onZoom?.(null);
    if (this.reviewing) {
      window.setTimeout(() => {
        if (!this.reviewing || this.zoomed) return;
        const next = this.dueCards()[0];
        if (next) {
          this.stage.panTo(this.box.compX(next.state.box));
          this.openZoom(next);
        } else {
          this.reviewing = false;
          sfx.success();
          this.hooks.onToast?.('🌸 Toutes les cartes du jour sont revues. Bravo !');
        }
      }, 650);
    }
  }

  flip(c?: CardObject | null) {
    c = c ?? this.zoomed ?? this.held?.card ?? this.hovered;
    if (!c) return;
    c.setFlipped(!c.flipped);
    if (c.texLevel === 0) c.setTexLevel(1);
    sfx.flip();
    this.hooks.onFlip?.(c);
  }

  // =============== Création de cartes ===============
  /** Ajoute une carte nouvellement créée : elle vole jusqu'au compartiment 1. */
  addCreatedCard(c: CardObject, content: CardContent) {
    if (!this.owner) return;
    repo.put('content', content);
    const s = repo.addCardTo(this.owner.id, content.id, 0);
    c.state = s;
    c.content = content;
    this.cards.set(s.id, c);
    this.cardLayer.attach(c.group);
    c.originBox = 0;
    c.mode = 'filed';
    c.setFlipped(false);
    this.layout();
    c.tweenTo(() => c.restPos, () => c.restQuat, 1.0, 0.9, () => {
      sfx.file();
      this.box.pop(0);
      c.celebrate = 1;
      this.celebrate(c);
    });
  }

  removeCard(c: CardObject) {
    this.cards.delete(c.id);
    c.dispose(this.physics);
    this.layout();
  }

  // =============== Entrées ===============
  private pick(x: number, y: number) {
    const rc = this.stage.ray(x, y);
    const targets: THREE.Object3D[] = [this.cardLayer, this.props.group, this.decor.cat, this.decor.bonsai, this.decor.pebbles.group, this.decor.mug.group];
    const hits = rc.intersectObjects(targets, true);
    for (const h of hits) {
      const o = h.object;
      if (!o.visible) continue;
      const card = o.userData.card as CardObject | undefined;
      if (card) {
        if (!card.group.visible || card.mode === 'evap' || card.mode === 'edit') continue;
        const isFace = o === card.front || o === card.back;
        const corner = isFace && !!h.uv && h.uv.x > 0.82 && h.uv.y < 0.24;
        return { card, corner, point: h.point };
      }
      if (o.userData.prop) {
        if ((o.userData.prop as Prop).phase !== 'live') continue;
        return { prop: o.userData.prop as Prop, point: h.point };
      }
      if (o.userData.pile) return { pile: true, point: h.point };
      if (o.userData.cat) return { cat: true, point: h.point };
      if (o.userData.bonsai) return { bonsai: true, point: h.point };
      if (o.userData.pebble !== undefined) return { pebble: o.userData.pebble as number, point: h.point };
      if (o.userData.mug) return { mug: true, point: h.point };
    }
    return null;
  }

  private bindInput() {
    const el = this.stage.canvas;
    el.addEventListener('pointerdown', (e) => this.onDown(e));
    el.addEventListener('pointermove', (e) => this.onMove(e));
    el.addEventListener('pointerup', (e) => this.onUp(e));
    el.addEventListener('pointercancel', (e) => this.onUp(e));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.pointerDelegate || this.zoomed) return;
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) this.stage.panBy(e.deltaX * 0.018);
        else this.stage.zoomBy(Math.exp(e.deltaY * 0.0012));
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  private onDown(e: PointerEvent) {
    sfx.unlock();
    try {
      this.stage.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* évènement synthétique */
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointerDelegate && this.pointerDelegate.down(e)) return;
    if (this.pointers.size === 2) {
      // pincement : zoom de la vue
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.press = null;
      if (this.held) this.release();
      return;
    }
    const hit = this.pick(e.clientX, e.clientY);
    this.press = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false, ...(hit ?? {}) } as Press;
    this.lastPointer = { x: e.clientX, y: e.clientY };
  }

  private onMove(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (prev) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointerDelegate) {
      this.pointerDelegate.move(e);
      return;
    }
    const r = this.stage.canvas.getBoundingClientRect();
    this.stage.setPointerParallax((e.clientX / r.width) * 2 - 1, (e.clientY / r.height) * 2 - 1);
    if (this.pointers.size === 2 && this.pinchDist > 0) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      this.stage.zoomBy(this.pinchDist / d);
      this.pinchDist = d;
      return;
    }
    const p = this.press;
    if (p && !p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) {
      p.moved = true;
      if (p.card) this.startHoldCard(p.card);
      else if (p.prop) this.startHoldProp(p.prop);
      else if (!this.zoomed) this.panning = true;
    }
    if (this.held) {
      const t = this.holdTargetFromPointer(e.clientX, e.clientY);
      if (t) this.held.target.copy(t);
      // bords de l'écran : la vue suit (utile en portrait)
      const ex = e.clientX / r.width;
      this.edgeDir = ex < 0.1 ? -1 : ex > 0.9 ? 1 : 0;
    } else if (this.panning) {
      const dx = e.clientX - this.lastPointer.x;
      const d = (-dx / r.width) * this.stage.visibleHalfW * 2 * 1.6;
      this.stage.panBy(d);
      const now = performance.now();
      const dts = Math.max(0.008, (now - this.panT) / 1000);
      this.panVel = this.panVel * 0.4 + (d / dts) * 0.6;
      this.panT = now;
    } else if (!p && e.pointerType === 'mouse') this.updateHover(e.clientX, e.clientY);
    this.lastPointer = { x: e.clientX, y: e.clientY };
  }

  private onUp(e: PointerEvent) {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    if (this.pointerDelegate) {
      this.pointerDelegate.up(e);
      return;
    }
    const p = this.press;
    this.press = null;
    if (this.panning && performance.now() - this.panT < 90) {
      // élan : la vue continue un peu dans le sens du glissé
      this.stage.panBy(THREE.MathUtils.clamp(this.panVel * 0.22, -3, 3));
    }
    this.panning = false;
    this.panVel = 0;
    this.edgeDir = 0;
    if (this.held) {
      this.release();
      return;
    }
    if (!p || p.moved || e.type === 'pointercancel') return;
    this.tap(p);
  }

  private tap(p: Press) {
    if (p.card) {
      const c = p.card;
      if (c.mode === 'zoom') this.flip(c);
      else if (p.corner && c.mode === 'filed') this.flip(c);
      else this.openZoom(c);
    } else if (this.zoomed) this.closeZoom();
    else if (p.prop) {
      if (p.prop.kind === 'pencil' && !this.readOnly) {
        sfx.tool();
        this.hooks.onCreateRequest?.(p.prop.color);
      } else {
        sfx.wood();
        p.prop.sinceActive = 0;
        p.prop.body.applyImpulse({ x: 0, y: 0.05, z: 0 }, true);
        p.prop.body.applyTorqueImpulse({ x: 0, y: 0.004, z: 0 }, true);
      }
    } else if (p.pile && !this.readOnly) {
      this.props.bouncePile();
      sfx.paperSlide();
      this.hooks.onCreateRequest?.();
    } else if (p.cat) {
      this.decor.petCat(sfx.cat());
    } else if (p.bonsai) {
      this.decor.shakeBonsai();
      sfx.rustle();
    } else if (p.pebble !== undefined) {
      this.decor.pebbles.poke(p.pebble);
    } else if (p.mug) {
      this.decor.mug.poke();
    }
  }

  private updateHover(x: number, y: number) {
    const hit = this.pick(x, y);
    const c = hit?.card && hit.card.mode === 'filed' ? hit.card : null;
    if (c !== this.hovered) {
      if (this.hovered) this.hovered.hoverTarget = 0;
      this.hovered = c;
      if (c) {
        c.hoverTarget = 1;
        sfx.hover();
        if (c.texLevel === 0) c.setTexLevel(1);
      }
    }
    this.stage.canvas.style.cursor = hit?.card || hit?.prop ? 'grab' : hit?.pile || hit?.cat || hit?.bonsai || hit?.pebble !== undefined || hit?.mug ? 'pointer' : 'default';
  }

  private onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return;
    if (this.pointerDelegate) return;
    if (e.key === 'f' || e.key === 'F' || e.key === ' ') {
      e.preventDefault();
      this.flip();
    } else if (e.key === 'Escape') this.closeZoom();
    else if (this.zoomed && (e.key === 'ArrowRight' || e.key === 'Enter')) this.answerZoomed(true);
    else if (this.zoomed && e.key === 'ArrowLeft') this.answerZoomed(false);
    else if (!this.zoomed && e.key === 'ArrowLeft') this.stage.panBy(-1.6);
    else if (!this.zoomed && e.key === 'ArrowRight') this.stage.panBy(1.6);
  }

  // =============== Boucle ===============
  private beforeStep = (dt: number) => {
    const h = this.held;
    if (!h) return;
    const cur = h.card ? h.card.group.position : h.prop!.group.position;
    h.vel.subVectors(h.target, h.last).divideScalar(dt);
    h.last.copy(h.target);
    if (h.card && h.card.body) {
      const v = h.card.body.linvel();
      const q = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(HOLD_TILT + THREE.MathUtils.clamp(v.z * 0.05, -0.4, 0.4), 0, THREE.MathUtils.clamp(-v.x * 0.06, -0.5, 0.5)),
      );
      driveBody(h.card.body, h.target, q, 14, 20, 10);
    } else if (h.prop) {
      // l'outil suit le doigt avec un peu de retard et penche dans le sens du mouvement
      const b = h.prop.body;
      driveBody(b, h.target, h.prop.holdQuat(b.linvel()), 12, 14, 6);
    }
    void cur;
  };

  private afterStep = (dt: number) => {
    for (const c of this.cards.values()) {
      if (!c.body) continue;
      c.syncFromBody();
      if (c.mode !== 'free' && c.mode !== 'held') continue;
      const v = c.body.linvel();
      const vel = new THREE.Vector3(v.x, v.y, v.z);
      const dv = vel.distanceTo(c.lastVel);
      if (c.mode === 'free' && dv > 1.0 && c.lastVel.length() > 0.6) sfx.thud(dv / 7);
      c.lastVel.copy(vel);
      // passage d'une séparation
      const pos = c.group.position;
      const inZ = pos.z < this.box.frontInnerZ + 0.4 && pos.z > this.box.backInnerZ - 0.4;
      const comp = inZ ? this.box.compAt(pos.x) : -1;
      if (comp !== c.comp) {
        if (comp >= 0 && c.comp >= 0) sfx.divider();
        c.comp = comp;
        this.box.highlight(comp);
      }
      if (c.mode !== 'free') continue;
      c.freeTime += dt;
      const w = c.body.angvel();
      const still = vel.length() < 0.12 && Math.hypot(w.x, w.y, w.z) < 0.6;
      c.settle = still ? c.settle + dt : 0;
      const inside = this.box.isInside(pos);
      if (inside && (c.settle > 0.15 || c.freeTime > 3.5 || (c.body.isSleeping() && c.freeTime > 0.2))) {
        this.fileCard(c, THREE.MathUtils.clamp(this.box.compAt(pos.x), 0, ACQUIS));
      } else if (!inside && (c.settle > 0.45 || c.freeTime > 7 || pos.y < -2)) {
        this.evaporate(c);
      }
    }
  };

  private loop = () => {
    requestAnimationFrame(this.loop);
    this.tick(Math.min(this.clock.getDelta(), 0.05));
  };

  /** Une image : physique + animations + rendu (appelable à la main pour les tests). */
  tick(dt: number, render = true) {
    this.physics.step(dt, this.beforeStep, this.afterStep);
    for (const c of this.cards.values()) {
      c.update(dt);
      if (c.mode === 'evap') {
        // la carte se défait en poussière, du haut vers le bas, emportée par le vent
        c.evapT += dt;
        const k = Math.min(1, c.evapT / 2.0);
        c.dissolve.value = 0.02 + (k * (2 - k)) * 1.0;
        c.group.position.y += dt * 0.05;
        c.emitDust((p, col, n) => this.dust.emit(p, col, n));
        if (c.evapT > 2.6) this.returnHome(c);
      } else if (c.materialize) {
        // retour : la carte se recompose dans son compartiment
        c.dissolve.value = Math.max(0, c.dissolve.value - dt * 1.1);
        if (Math.random() < 0.5) this.sparkles.burst(c.group.position.clone().add(new THREE.Vector3(0, 0.1, 0)), '#fbd3df', 1, 0.6, 0.2, 0, 0.04, 0.8);
        if (c.dissolve.value <= 0) {
          c.materialize = false;
          c.endDissolve();
        }
      }
      if (c.mode === 'zoom' && !c.tween) {
        const z = this.zoomPose();
        c.zoomBob += dt;
        c.group.position.copy(z.pos).add(new THREE.Vector3(0, Math.sin(c.zoomBob * 1.3) * 0.006, 0));
        c.group.quaternion.copy(z.quat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.sin(c.zoomBob) * 0.02, Math.sin(c.zoomBob * 0.8) * 0.03, 0)));
      }
    }
    for (const c of this.floating) {
      if (!c.group.parent || this.cards.has(c.id)) this.floating.delete(c);
      else c.update(dt);
    }
    if (this.needsTextures) this.updateTextures();
    this.box.update(dt);
    this.decor.update(dt);
    this.decor.setBackZ(this.box.backInnerZ);
    this.props.update(dt, (p) => this.isOffScreen(p), this.propFx);
    this.sparkles.update(dt);
    this.dust.setViewportHeight((this.stage.canvas.clientHeight || window.innerHeight) * this.stage.renderer.getPixelRatio());
    this.dust.update(dt);
    for (const u of this.updaters) u(dt);
    // voile derrière la carte agrandie
    this.backdropLevel += (this.backdropTarget - this.backdropLevel) * Math.min(1, dt * 6);
    const bm = this.backdrop.material as THREE.MeshBasicMaterial;
    bm.opacity = this.backdropLevel * 0.55;
    this.backdrop.visible = this.backdropLevel > 0.01;
    const zd = this.zoomPose().dist;
    this.backdrop.position.set(0, 0, -(zd + 0.35));
    this.stage.frame.width = this.box.outerW;
    this.stage.frame.depth = this.box.depth;
    this.stage.frame.centerZ = BOX.frontZ - this.box.depth / 2;
    if (this.held && this.edgeDir) this.stage.panBy(this.edgeDir * dt * 3.2);
    else this.edgeDir = 0;
    this.stage.update(dt);
    if (render) this.stage.render();
  }

  /** Vrai si le point sort du cadre de l'écran (avec une petite marge). */
  isOffScreen(p: THREE.Vector3) {
    const v = p.clone().project(this.stage.camera);
    return v.z > 1 || Math.abs(v.x) > 0.97 || Math.abs(v.y) > 0.97;
  }

  private propFx = {
    emit: (p: THREE.Vector3, c: THREE.Color, n: THREE.Vector3) => this.dust.emit(p, c, n),
    sparkle: (p: THREE.Vector3) => this.sparkles.burst(p, '#fbd3df', 1, 0.4, 0.2, 0, 0.04, 0.8),
    onEvaporate: () => sfx.evaporate(),
    onHome: () => sfx.appear(),
  };

  // =============== Infos pour l'interface ===============
  stats() {
    const now = Date.now();
    let due = 0;
    let total = 0;
    let acquired = 0;
    for (const c of this.cards.values()) {
      total++;
      if (isDue(c.state, now)) due++;
      if (c.state.box === ACQUIS) acquired++;
    }
    return { due, total, acquired };
  }
}
