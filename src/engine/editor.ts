// Éditeur de cartes en 3D : crayons, surligneur, gomme, texte, photos.
// Les outils sont de petits objets 3D qui suivent le doigt / la souris
// avec un peu d'inertie (ils s'inclinent, la gomme s'écrase et perd des miettes).
import * as THREE from 'three';
import { CARD, PENCIL_COLORS } from '../config';
import { fileToDataUrl, pickFile, prepareImage } from '../data/images';
import { ASPECT, textFace } from '../data/repo';
import { mainText, uid, type CardContent, type Face, type FaceEl, type ImageEl, type StrokeEl, type TextEl } from '../data/types';
import { sfx } from './audio';
import { CardObject, TEX_HIGH } from './cardObject';
import { drawElements, drawPaper, drawStroke, eraseFromCard, layoutText, tmpCanvas } from './faceRenderer';
import type { Game } from './game';
import { buildEraser, buildPencil, ERASER } from './props';

type Tool = 'pencil' | 'marker' | 'eraser' | 'move';
type Side = 'front' | 'back';

const SIZES = { s: 0.006, m: 0.012, l: 0.022 };
/** La gomme efface un trait 4,5 fois plus large que le crayon. */
const ERASER_SIZE = 4.5;
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);
const PAPERS = ['#fffaf2', '#fde8ee', '#e6f4ea', '#e5effb', '#efe8fb', '#fdf5d8'];

export interface EditorOpenOptions {
  content?: CardContent; // carte existante (sinon nouvelle)
  card?: CardObject; // objet 3D existant (carte déjà dans la boîte)
  color?: string;
  authorLabel: string;
  saveLabel: string;
  onSave: (content: CardContent, card: CardObject, isNew: boolean) => void;
  onCancel?: () => void;
  newContent: () => CardContent;
}

export class Editor {
  active = false;
  card!: CardObject;
  content!: CardContent;
  private original: { front: Face; back: Face } | null = null;
  /** carte sortie de la pioche pour l'occasion (nouvelle, ou carte du serveur sans place dans une boîte) */
  private horsBoite = false;
  private isNew = true;
  side: Side = 'front';
  tool: Tool = 'pencil';
  color = PENCIL_COLORS[0].value;
  size: keyof typeof SIZES = 'm';
  private layers: Record<Side, HTMLCanvasElement> = { front: document.createElement('canvas'), back: document.createElement('canvas') };
  private stroke: StrokeEl | null = null;
  private dirty = false;
  private undoStack: Array<{ front: FaceEl[]; back: FaceEl[]; bgF: string; bgB: string }> = [];
  private redoStack: typeof this.undoStack = [];
  private ui!: HTMLElement;
  private opts!: EditorOpenOptions;
  // outil 3D
  private toolRoot = new THREE.Group();
  private pencilMesh: THREE.Group | null = null;
  private pencilColor = '';
  private eraserMesh = buildEraser();
  /** Cercle posé sur la carte sous le coin de la gomme : la zone exacte qui sera effacée. */
  private eraseZone = buildEraseZone();
  private toolVisible = 0;
  private toolTarget = new THREE.Vector3();
  private toolPos = new THREE.Vector3();
  private lean = new THREE.Vector2();
  private leanVel = new THREE.Vector2();
  private pointerVel = new THREE.Vector2();
  private lastHit: { x: number; y: number; t: number } | null = null;
  private pressing = false;
  private pointerInside = false;
  private pointerType = 'mouse';
  private wobble = 0;
  private crumbs: { m: THREE.Mesh; v: THREE.Vector3; life: number }[] = [];
  private crumbPool: THREE.Mesh[] = [];
  private selected: TextEl | ImageEl | null = null;
  private dragOffset = new THREE.Vector2();
  private pinch: { d: number; ids: number[] } | null = null;
  private touches = new Map<number, { x: number; y: number }>();
  private textSnap = false;
  private closing = false;

  constructor(private game: Game) {
    this.toolRoot.add(this.eraserMesh, this.eraseZone);
    this.toolRoot.visible = false;
    game.stage.scene.add(this.toolRoot);
    game.updaters.push((dt) => this.update(dt));
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('paste', (e) => this.onPaste(e));
    window.addEventListener('dragover', (e) => this.active && e.preventDefault());
    window.addEventListener('drop', (e) => this.onDrop(e));
  }

  // ================= Ouverture / fermeture =================
  open(opts: EditorOpenOptions) {
    if (this.active) return;
    this.opts = opts;
    this.active = true;
    this.closing = false;
    this.isNew = !opts.content;
    this.horsBoite = !opts.card;
    this.content = opts.content ?? opts.newContent();
    this.original = opts.content ? { front: structuredCloneFace(opts.content.front), back: structuredCloneFace(opts.content.back) } : null;
    this.side = 'front';
    this.undoStack = [];
    this.redoStack = [];
    this.selected = null;
    if (opts.color) {
      this.color = opts.color;
      this.tool = 'pencil';
    }
    const g = this.game;
    g.closeZoom(true);
    if (opts.card) {
      this.card = opts.card;
      this.card.mode = 'edit';
      this.card.tween = null;
      g.layout();
    } else {
      // une carte vierge glisse de la pioche
      this.card = new CardObject(
        { id: 'tmp', ownerId: '', contentId: this.content.id, box: 0, dueAt: 0, order: 0, seen: 0, ok: 0, ko: 0, createdAt: 0 },
        this.content,
      );
      this.card.mode = 'edit';
      g.cardLayer.add(this.card.group);
      g.floating.add(this.card);
      this.card.group.position.copy(g.props.pileTopWorld).add(new THREE.Vector3(0, 0.03, 0));
      this.card.group.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, -0.12));
    }
    this.card.setFlipped(false);
    this.card.setTexLevel(2);
    this.card.tweenTo(() => this.pose().pos, () => this.pose().quat, 0.7, 0.4);
    g.backdropTarget = 1;
    g.pointerDelegate = this;
    this.rebuildLayers();
    this.buildUi();
    sfx.pickup();
  }

  private pose() {
    const narrow = window.innerWidth < 700;
    // grande carte : presque toute la largeur sur téléphone
    return narrow
      ? this.game.stage.frontPose(CARD.W, CARD.H, 0.4, 0.16, 0.96)
      : this.game.stage.frontPose(CARD.W, CARD.H, 0.57, 0.11, 0.8);
  }

  private finish(saved: boolean) {
    if (!this.active || this.closing) return;
    this.closing = true;
    this.active = false;
    this.game.pointerDelegate = null;
    this.game.backdropTarget = 0;
    this.toolRoot.visible = false;
    sfx.stopLoops();
    this.ui?.remove();
    document.body.classList.remove('editing');
    const c = this.card;
    c.setFlipped(false);
    if (saved) {
      this.content.updatedAt = Date.now();
      c.content = this.content;
      c.setTexLevel(1);
      c.redraw();
      this.opts.onSave(this.content, c, this.isNew);
    } else {
      if (this.original) {
        this.content.front = this.original.front;
        this.content.back = this.original.back;
        c.redraw();
      }
      if (this.horsBoite) {
        // la carte retourne sur la pioche
        c.tweenTo(this.game.props.pileTopWorld.add(new THREE.Vector3(0, 0.02, 0)), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, -0.12)), 0.5, 0.2, () => {
          c.dispose(this.game.physics);
          sfx.paperSlide();
        });
      } else {
        c.mode = 'filed';
        this.game.layout();
        c.tweenTo(() => c.restPos, () => c.restQuat, 0.6, 0.3, () => sfx.file());
      }
      this.opts.onCancel?.();
    }
  }

  // ================= Calques et rendu =================
  private faceOf(side: Side = this.side) {
    return this.content[side];
  }

  private rebuildLayers() {
    const h = Math.round(TEX_HIGH * ASPECT);
    for (const side of ['front', 'back'] as Side[]) {
      const L = this.layers[side];
      L.width = TEX_HIGH;
      L.height = h;
      const ctx = L.getContext('2d')!;
      ctx.clearRect(0, 0, L.width, L.height);
      drawElements(ctx, this.content[side].els, TEX_HIGH);
      this.composite(side);
    }
  }

  private composite(side: Side, live?: StrokeEl | null) {
    const c = this.card.canvasOf(side);
    const w = TEX_HIGH;
    const h = Math.round(w * ASPECT);
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    const ctx = c.getContext('2d')!;
    drawPaper(ctx, w, h, this.content[side].bg, side);
    if (live) {
      const tmp = tmpCanvas(w, h);
      const t = tmp.getContext('2d')!;
      t.clearRect(0, 0, w, h);
      t.drawImage(this.layers[side], 0, 0);
      drawStroke(t, live, w);
      ctx.drawImage(tmp, 0, 0);
    } else ctx.drawImage(this.layers[side], 0, 0);
    if (side === this.side && this.selected && this.tool === 'move') {
      const b = this.bounds(this.selected);
      ctx.save();
      ctx.strokeStyle = 'rgba(224,96,126,0.8)';
      ctx.setLineDash([12, 8]);
      ctx.lineWidth = 3;
      ctx.strokeRect(b.x * w, b.y * w, b.w * w, b.h * w);
      ctx.restore();
    }
    const tex = this.card.textureOf(side);
    if (tex) tex.needsUpdate = true;
  }

  private snapshot() {
    this.undoStack.push({
      front: this.content.front.els.map((e) => ({ ...e })),
      back: this.content.back.els.map((e) => ({ ...e })),
      bgF: this.content.front.bg,
      bgB: this.content.back.bg,
    });
    if (this.undoStack.length > 60) this.undoStack.shift();
    this.redoStack = [];
    this.refreshUndoButtons();
  }

  private restore(s: (typeof this.undoStack)[number]) {
    this.content.front.els = s.front;
    this.content.back.els = s.back;
    this.content.front.bg = s.bgF;
    this.content.back.bg = s.bgB;
    this.selected = null;
    this.rebuildLayers();
    this.syncTextField();
  }

  undo() {
    const s = this.undoStack.pop();
    if (!s) return;
    this.redoStack.push({ front: this.content.front.els, back: this.content.back.els, bgF: this.content.front.bg, bgB: this.content.back.bg });
    this.restore(s);
    sfx.tool();
    this.refreshUndoButtons();
  }

  redo() {
    const s = this.redoStack.pop();
    if (!s) return;
    this.undoStack.push({ front: this.content.front.els, back: this.content.back.els, bgF: this.content.front.bg, bgB: this.content.back.bg });
    this.restore(s);
    sfx.tool();
    this.refreshUndoButtons();
  }

  // ================= Pointeurs =================
  /** Coordonnées « carte » (largeurs de carte) sous le pointeur. */
  private cardCoords(x: number, y: number): { x: number; y: number; on: boolean } | null {
    const ray = this.game.stage.ray(x, y).ray;
    const inner = this.card.inner;
    inner.updateWorldMatrix(true, false);
    const normal = new THREE.Vector3(0, 0, 1).applyQuaternion(inner.getWorldQuaternion(new THREE.Quaternion()));
    const origin = inner.getWorldPosition(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin);
    const p = new THREE.Vector3();
    if (!ray.intersectPlane(plane, p)) return null;
    const l = inner.worldToLocal(p.clone());
    const u = this.side === 'front' ? (l.x + CARD.W / 2) / CARD.W : (CARD.W / 2 - l.x) / CARD.W;
    const vt = (CARD.H / 2 - l.y) / CARD.H;
    return { x: u, y: vt * ASPECT, on: u >= 0 && u <= 1 && vt >= 0 && vt <= 1 };
  }

  private surfacePoint(cx: number, cy: number) {
    // point 3D sur la face visible, à partir des coordonnées carte
    const lx = this.side === 'front' ? cx * CARD.W - CARD.W / 2 : CARD.W / 2 - cx * CARD.W;
    const ly = CARD.H / 2 - (cy / ASPECT) * CARD.H;
    const lz = (this.side === 'front' ? 1 : -1) * (CARD.T / 2 + 0.001);
    return this.card.inner.localToWorld(new THREE.Vector3(lx, ly, lz));
  }

  down(e: PointerEvent): boolean {
    if (!this.active || this.card.tween) return true;
    this.pointerType = e.pointerType;
    this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.touches.size === 2) {
      // pincement : redimensionner l'élément sélectionné
      this.endStroke();
      const [a, b] = [...this.touches.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), ids: [...this.touches.keys()] };
      if (this.selected) this.snapshot();
      return true;
    }
    const c = this.cardCoords(e.clientX, e.clientY);
    if (!c) return true;
    if (!c.on) {
      // clic hors de la carte : rien (on ne ferme pas par erreur)
      return true;
    }
    (document.activeElement as HTMLElement)?.blur?.();
    if (this.tool === 'move') {
      const el = this.hitElement(c.x, c.y);
      this.selected = el;
      if (el) {
        this.snapshot();
        this.dragOffset.set(c.x - el.x, c.y - el.y);
        this.pressing = true;
        sfx.select();
      }
      this.refreshSelectionUi();
      this.composite(this.side);
      return true;
    }
    this.snapshot();
    this.pressing = true;
    const pr = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.7;
    this.stroke = {
      kind: 'stroke',
      id: uid('k'),
      tool: this.tool as StrokeEl['tool'],
      color: this.color,
      size: SIZES[this.size] * (this.tool === 'eraser' ? ERASER_SIZE : this.tool === 'marker' ? 2.6 : 1),
      pts: [c.x, c.y, pr],
    };
    this.lastHit = { x: c.x, y: c.y, t: performance.now() };
    this.dirty = true;
    this.wobble = 1;
    return true;
  }

  move(e: PointerEvent) {
    if (!this.active) return;
    if (this.touches.has(e.pointerId)) this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.selected) this.scaleSelected(d / this.pinch.d);
      this.pinch.d = d;
      return;
    }
    const c = this.cardCoords(e.clientX, e.clientY);
    if (!c) return;
    this.pointerInside = c.on || this.pressing;
    const now = performance.now();
    if (this.lastHit) {
      const dt = Math.max(1, now - this.lastHit.t) / 1000;
      this.pointerVel.set((c.x - this.lastHit.x) / dt, (c.y - this.lastHit.y) / dt);
    }
    this.lastHit = { x: c.x, y: c.y, t: now };
    this.toolTarget.copy(this.surfacePoint(THREE.MathUtils.clamp(c.x, -0.1, 1.1), THREE.MathUtils.clamp(c.y, -0.1, ASPECT + 0.1)));
    if (this.tool === 'move') {
      if (this.pressing && this.selected) {
        this.selected.x = THREE.MathUtils.clamp(c.x - this.dragOffset.x, 0.02, 0.98);
        this.selected.y = THREE.MathUtils.clamp(c.y - this.dragOffset.y, 0.02, ASPECT - 0.02);
        this.redrawLayer(this.side);
      } else this.game.stage.canvas.style.cursor = this.hitElement(c.x, c.y) ? 'grab' : 'default';
      return;
    }
    this.game.stage.canvas.style.cursor = c.on ? 'none' : 'default';
    if (!this.stroke) return;
    const p = this.stroke.pts;
    const lx = p[p.length - 3];
    const ly = p[p.length - 2];
    const dist = Math.hypot(c.x - lx, c.y - ly);
    if (dist < 0.0025) return;
    const speed = this.pointerVel.length();
    const pr = e.pointerType === 'pen' ? e.pressure || 0.5 : THREE.MathUtils.clamp(1.05 - speed * 0.25, 0.35, 1);
    // les évènements groupés rendent le trait plus fluide
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    if (coalesced.length > 1) {
      for (const ce of coalesced.slice(0, -1)) {
        const cc = this.cardCoords(ce.clientX, ce.clientY);
        if (cc && Math.hypot(cc.x - p[p.length - 3], cc.y - p[p.length - 2]) > 0.0025) p.push(cc.x, cc.y, pr);
      }
    }
    p.push(c.x, c.y, pr);
    this.dirty = true;
    const loopName = this.tool === 'eraser' ? 'eraser' : this.tool === 'marker' ? 'marker' : 'pencil';
    sfx.loop(loopName, Math.min(1, speed * 0.9));
    if (this.tool === 'eraser' && speed > 0.4 && Math.random() < 0.5) this.spawnCrumb();
  }

  up(e: PointerEvent) {
    this.touches.delete(e.pointerId);
    if (this.touches.size < 2) this.pinch = null;
    if (!this.active) return;
    if (this.tool === 'move') {
      this.pressing = false;
      return;
    }
    this.endStroke();
    if (e.pointerType !== 'mouse') this.pointerInside = false;
  }

  private endStroke() {
    this.pressing = false;
    sfx.stopLoops();
    const s = this.stroke;
    this.stroke = null;
    if (!s) return;
    if (s.tool === 'eraser') {
      this.applyEraser(s);
      return;
    }
    this.faceOf().els.push(s);
    const ctx = this.layers[this.side].getContext('2d')!;
    drawStroke(ctx, s, TEX_HIGH);
    this.composite(this.side);
  }

  /**
   * Un coup de gomme s'attache aux textes et images qu'il touche : la partie
   * effacée reste effacée quand on les déplace. Sur les traits, il reste global.
   */
  private applyEraser(s: StrokeEl) {
    const face = this.faceOf();
    s.strokesOnly = true;
    const ctx = this.layers.front.getContext('2d')!;
    const r = s.size / 2;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < s.pts.length; i += 3) {
      minX = Math.min(minX, s.pts[i] - r);
      maxX = Math.max(maxX, s.pts[i] + r);
      minY = Math.min(minY, s.pts[i + 1] - r);
      maxY = Math.max(maxY, s.pts[i + 1] + r);
    }
    for (const el of face.els) {
      if (el.kind === 'stroke' || (el.kind === 'text' && !el.text)) continue;
      const b = this.bounds(el);
      if (maxX < b.x || minX > b.x + b.w || maxY < b.y || minY > b.y + b.h) continue;
      // la taille du texte est figée, pour que le trou garde sa place sur les lettres
      if (el.kind === 'text' && !el.size) el.size = layoutText(ctx, el, TEX_HIGH).px / TEX_HIGH;
      el.erase = [...(el.erase ?? []), eraseFromCard(ctx, el, s, TEX_HIGH)];
    }
    if (face.els.some((e) => e.kind === 'stroke' && e.tool !== 'eraser')) face.els.push(s);
    this.redrawLayer(this.side);
  }

  private redrawLayer(side: Side) {
    const L = this.layers[side];
    const ctx = L.getContext('2d')!;
    ctx.clearRect(0, 0, L.width, L.height);
    drawElements(ctx, this.content[side].els, TEX_HIGH);
    this.composite(side);
  }

  private bounds(el: TextEl | ImageEl) {
    if (el.kind === 'image') return { x: el.x - el.w / 2, y: el.y - el.h / 2, w: el.w, h: el.h };
    const ctx = this.layers.front.getContext('2d')!;
    const L = layoutText(ctx, el, TEX_HIGH);
    const w = L.w / TEX_HIGH + 0.02;
    const h = L.h / TEX_HIGH + 0.02;
    return { x: el.x - w / 2, y: el.y - h / 2, w, h };
  }

  private hitElement(x: number, y: number): TextEl | ImageEl | null {
    const els = this.faceOf().els;
    for (let i = els.length - 1; i >= 0; i--) {
      const el = els[i];
      if (el.kind === 'stroke') continue;
      if (el.kind === 'text' && !el.text) continue;
      const b = this.bounds(el);
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return el;
    }
    return null;
  }

  private scaleSelected(f: number) {
    const el = this.selected;
    if (!el) return;
    if (el.kind === 'image') {
      const nw = THREE.MathUtils.clamp(el.w * f, 0.08, 1.4);
      const k = nw / el.w;
      el.w *= k;
      el.h *= k;
    } else {
      if (!el.size) {
        const ctx = this.layers.front.getContext('2d')!;
        el.size = layoutText(ctx, el, TEX_HIGH).px / TEX_HIGH;
      }
      el.size = THREE.MathUtils.clamp(el.size * f, 0.02, 0.25);
    }
    this.redrawLayer(this.side);
  }

  // ================= Texte, images, fond =================
  private ensureMainText(): TextEl {
    const face = this.faceOf();
    let t = mainText(face);
    if (!t) {
      const hasImg = face.els.some((e) => e.kind === 'image');
      t = { kind: 'text', id: uid('t'), text: '', x: 0.5, y: hasImg ? ASPECT * 0.84 : ASPECT / 2, size: 0, color: '#4a3a4f', main: true };
      face.els.push(t);
    }
    return t;
  }

  private setText(v: string) {
    if (!this.textSnap) {
      this.snapshot();
      this.textSnap = true;
    }
    const t = this.ensureMainText();
    t.text = v;
    this.redrawLayer(this.side);
    if (Math.random() < 0.6) sfx.loop('pencil', 0.25);
    clearTimeout((this as any)._typeT);
    (this as any)._typeT = setTimeout(() => sfx.stopLoops(), 90);
  }

  private async addImage(src: string) {
    try {
      const img = await prepareImage(src);
      this.snapshot();
      const face = this.faceOf();
      const t = mainText(face);
      const hasText = !!t?.text;
      const maxW = 0.78;
      const maxH = ASPECT * (hasText ? 0.56 : 0.8);
      const k = Math.min(maxW / img.w, maxH / img.h);
      const el: ImageEl = { kind: 'image', id: uid('i'), src: img.ref, x: 0.5, y: hasText ? ASPECT * 0.37 : ASPECT / 2, w: img.w * k, h: img.h * k };
      // l'image passe sous les traits déjà dessinés
      face.els.unshift(el);
      if (t && hasText && Math.abs(t.y - ASPECT / 2) < 0.01) t.y = ASPECT * 0.84;
      this.selected = el;
      this.setTool('move');
      this.redrawLayer(this.side);
      sfx.file();
    } catch {
      this.game.hooks.onToast?.('Cette image n’a pas pu être ajoutée.');
    }
  }

  private async onPaste(e: ClipboardEvent) {
    if (!this.active) return;
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    const f = item.getAsFile();
    if (f) this.addImage(await fileToDataUrl(f));
  }

  private async onDrop(e: DragEvent) {
    if (!this.active) return;
    e.preventDefault();
    const f = [...(e.dataTransfer?.files ?? [])].find((f) => f.type.startsWith('image/'));
    if (f) this.addImage(await fileToDataUrl(f));
  }

  private setSide(side: Side) {
    if (side === this.side) return;
    this.endStroke();
    this.side = side;
    this.selected = null;
    this.card.setFlipped(side === 'back');
    sfx.flip();
    this.textSnap = false;
    this.syncTextField();
    this.ui.querySelectorAll<HTMLButtonElement>('[data-side]').forEach((b) => b.classList.toggle('on', b.dataset.side === side));
    this.refreshPaperUi();
    this.composite('front');
    this.composite('back');
  }

  setTool(t: Tool) {
    this.tool = t;
    if (t !== 'move') this.selected = null;
    this.ui?.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t && (t !== 'pencil' || b.dataset.color === this.color)));
    this.refreshSelectionUi();
    this.composite(this.side);
    this.game.stage.canvas.style.cursor = 'default';
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active) return;
    const inText = (e.target as HTMLElement)?.tagName === 'TEXTAREA';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inText) {
      e.preventDefault();
      e.shiftKey ? this.redo() : this.undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inText) {
      e.preventDefault();
      this.redo();
    } else if (e.key === 'Escape') {
      if (inText) (e.target as HTMLElement).blur();
      else this.finish(false);
    } else if (!inText && (e.key === 'f' || e.key === 'F' || e.key === 'Tab')) {
      e.preventDefault();
      this.setSide(this.side === 'front' ? 'back' : 'front');
    } else if (!inText && (e.key === 'Delete' || e.key === 'Backspace') && this.selected) {
      this.deleteSelected();
    } else if (!inText && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // taper directement au clavier écrit sur la carte
      const ta = this.ui.querySelector('textarea')!;
      ta.focus();
    }
  }

  private deleteSelected() {
    const el = this.selected;
    if (!el) return;
    this.snapshot();
    const face = this.faceOf();
    face.els = face.els.filter((e) => e !== el);
    this.selected = null;
    this.redrawLayer(this.side);
    this.syncTextField();
    this.refreshSelectionUi();
    sfx.paperSlide();
  }

  // ================= Interface (DOM) =================
  private buildUi() {
    document.body.classList.add('editing');
    const ui = document.createElement('div');
    ui.className = 'editor';
    const pencils = PENCIL_COLORS.map(
      (c) => `<button class="pencil-btn" data-tool="pencil" data-color="${c.value}" title="Crayon ${c.name}" style="--c:${c.value}"><span></span></button>`,
    ).join('');
    ui.innerHTML = `
      <div class="ed-top">
        <div class="seg">
          <button data-side="front" class="on">Recto <small>question</small></button>
          <button data-side="back">Verso <small>réponse</small></button>
        </div>
        <div class="papers">${PAPERS.map((p) => `<button class="paper" data-paper="${p}" style="--p:${p}" title="Couleur du papier"></button>`).join('')}</div>
      </div>
      <div class="ed-bottom">
        <textarea rows="1" placeholder="Écris ta question ici… (ou dessine sur la carte)"></textarea>
        <div class="toolbar">
          <div class="pencils">${pencils}</div>
          <button class="tool marker" data-tool="marker" title="Surligneur"><span>🖍</span></button>
          <button class="tool" data-tool="eraser" title="Gomme"><span class="ico-eraser"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><g transform="rotate(-35 12 12)"><rect x="2.5" y="8" width="19" height="9" rx="2.2" fill="#f29bb3" stroke="#6b4a5c" stroke-width="1.2"/><path d="M10.8 8 H4.7 A2.2 2.2 0 0 0 2.5 10.2 V14.8 A2.2 2.2 0 0 0 4.7 17 H10.8 Z" fill="#8fb8ea" stroke="#6b4a5c" stroke-width="1.2" stroke-linejoin="round"/><rect x="3.6" y="9.1" width="16.8" height="2.2" rx="1.1" fill="#fff" opacity=".45"/></g></svg></span></button>
          <button class="tool" data-tool="move" title="Déplacer / agrandir texte et images"><span class="ico-mouse"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M5 2.5 L5 19.5 L9.2 15.6 L12.1 22 L15 20.7 L12.2 14.4 L18 14.2 Z" fill="#fff" stroke="#3b2f3f" stroke-width="1.6" stroke-linejoin="round"/></svg></span><span class="ico-finger">☝️</span></button>
          <div class="sizes">
            <button data-size="s" title="Fin"><i style="--s:5px"></i></button>
            <button data-size="m" title="Moyen"><i style="--s:9px"></i></button>
            <button data-size="l" title="Épais"><i style="--s:14px"></i></button>
          </div>
          <button class="tool" data-act="photo" title="Ajouter une photo"><span>📷</span></button>
          <button class="tool" data-act="undo" title="Annuler (Ctrl+Z)"><span>↶</span></button>
          <button class="tool" data-act="redo" title="Rétablir"><span>↷</span></button>
          <span class="sel-tools">
            <button class="tool" data-act="smaller" title="Plus petit"><span>－</span></button>
            <button class="tool" data-act="bigger" title="Plus grand"><span>＋</span></button>
            <button class="tool" data-act="delete" title="Supprimer"><span>🗑</span></button>
          </span>
        </div>
        <div class="ed-actions">
          <button class="btn ghost" data-act="cancel">Annuler</button>
          <button class="btn ghost" data-act="flip">↻ Retourner <kbd>F</kbd></button>
          <button class="btn primary" data-act="save">${this.opts.saveLabel}</button>
        </div>
      </div>`;
    document.getElementById('ui')!.appendChild(ui);
    this.ui = ui;
    const ta = ui.querySelector('textarea')!;
    ta.addEventListener('input', () => {
      this.setText(ta.value);
      autoGrow(ta);
    });
    ta.addEventListener('focus', () => (this.textSnap = false));
    ui.addEventListener('pointerdown', (e) => e.stopPropagation());
    ui.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      sfx.unlock();
      if (b.dataset.side) this.setSide(b.dataset.side as Side);
      else if (b.dataset.paper) {
        this.snapshot();
        this.faceOf().bg = b.dataset.paper;
        this.composite(this.side);
        this.refreshPaperUi();
        sfx.paperSlide();
      } else if (b.dataset.tool) {
        if (b.dataset.color) this.color = b.dataset.color;
        this.setTool(b.dataset.tool as Tool);
        sfx.tool();
      } else if (b.dataset.size) {
        this.size = b.dataset.size as keyof typeof SIZES;
        ui.querySelectorAll<HTMLElement>('[data-size]').forEach((x) => x.classList.toggle('on', x === b));
        sfx.tool();
      } else {
        const act = b.dataset.act;
        if (act === 'undo') this.undo();
        else if (act === 'redo') this.redo();
        else if (act === 'photo') this.choosePhoto();
        else if (act === 'cancel') this.finish(false);
        else if (act === 'save') this.trySave();
        else if (act === 'flip') this.setSide(this.side === 'front' ? 'back' : 'front');
        else if (act === 'delete') this.deleteSelected();
        else if (act === 'bigger') {
          this.snapshot();
          this.scaleSelected(1.15);
        } else if (act === 'smaller') {
          this.snapshot();
          this.scaleSelected(1 / 1.15);
        }
      }
    });
    ui.querySelector<HTMLElement>(`[data-size="${this.size}"]`)?.classList.add('on');
    this.setTool(this.tool);
    this.syncTextField();
    this.refreshPaperUi();
    this.refreshUndoButtons();
  }

  private async choosePhoto() {
    const f = await pickFile('image/*');
    if (f) this.addImage(await fileToDataUrl(f));
  }

  private trySave() {
    const hasFront = this.content.front.els.some((e) => e.kind !== 'text' || e.text.trim());
    if (!hasFront) {
      this.game.hooks.onToast?.('✎ Écris ou dessine quelque chose sur le recto d’abord');
      return;
    }
    this.endStroke();
    this.finish(true);
  }

  private syncTextField() {
    if (!this.ui) return;
    const ta = this.ui.querySelector('textarea')!;
    ta.value = mainText(this.faceOf())?.text ?? '';
    ta.placeholder = this.side === 'front' ? 'Écris ta question ici… (ou dessine sur la carte)' : 'Écris la réponse ici…';
    autoGrow(ta);
  }

  private refreshPaperUi() {
    this.ui?.querySelectorAll<HTMLElement>('[data-paper]').forEach((b) => b.classList.toggle('on', b.dataset.paper === this.faceOf().bg));
  }

  private refreshUndoButtons() {
    if (!this.ui) return;
    this.ui.querySelector<HTMLButtonElement>('[data-act="undo"]')!.disabled = !this.undoStack.length;
    this.ui.querySelector<HTMLButtonElement>('[data-act="redo"]')!.disabled = !this.redoStack.length;
  }

  private refreshSelectionUi() {
    this.ui?.classList.toggle('has-sel', !!this.selected && this.tool === 'move');
  }

  // ================= Outil 3D et miettes =================
  private ensurePencil(color: string) {
    if (this.pencilMesh && this.pencilColor === color) return this.pencilMesh;
    this.pencilMesh?.removeFromParent();
    this.pencilMesh = buildPencil(color);
    this.pencilColor = color;
    this.toolRoot.add(this.pencilMesh);
    return this.pencilMesh;
  }

  private spawnCrumb() {
    let m = this.crumbPool.pop();
    if (!m) {
      m = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.008), new THREE.MeshStandardMaterial({ color: '#f2a9bb', roughness: 1, transparent: true }));
    }
    m.position.copy(this.toolPos);
    m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    const cam = this.game.stage.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const v = right.multiplyScalar((Math.random() - 0.5) * 0.8).add(new THREE.Vector3(0, 0.2 + Math.random() * 0.3, 0));
    v.add(new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion).multiplyScalar(0.2));
    this.game.stage.scene.add(m);
    this.crumbs.push({ m, v, life: 0 });
  }

  update(dt: number) {
    if (this.dirty && this.stroke) {
      this.dirty = false;
      this.composite(this.side, this.stroke);
    }
    // la carte suit la caméra (redimensionnement…)
    if (this.active && !this.card.tween) {
      const p = this.pose();
      this.card.group.position.lerp(p.pos, Math.min(1, dt * 10));
      this.card.group.quaternion.slerp(p.quat, Math.min(1, dt * 10));
    }
    // miettes de gomme
    this.crumbs = this.crumbs.filter((c) => {
      c.life += dt;
      c.v.y -= 2.2 * dt;
      c.m.position.addScaledVector(c.v, dt);
      c.m.rotation.x += dt * 6;
      (c.m.material as THREE.MeshStandardMaterial).opacity = Math.max(0, 1 - c.life / 1.3);
      if (c.life > 1.3) {
        c.m.removeFromParent();
        this.crumbPool.push(c.m);
        return false;
      }
      return true;
    });

    // ---- outil qui suit le pointeur, avec inertie ----
    const showTool = this.active && !this.card.tween && this.tool !== 'move' && (this.pointerInside || this.pressing) && (this.pointerType !== 'touch' || this.pressing);
    this.toolVisible += ((showTool ? 1 : 0) - this.toolVisible) * Math.min(1, dt * 12);
    this.toolRoot.visible = this.toolVisible > 0.02;
    if (!this.toolRoot.visible) return;
    const isEraser = this.tool === 'eraser';
    this.eraserMesh.visible = isEraser;
    this.eraseZone.visible = isEraser;
    const pencil = this.ensurePencil(this.tool === 'marker' ? '#f6e27a' : this.color);
    pencil.visible = !isEraser;
    pencil.scale.set(this.tool === 'marker' ? 1.7 : 0.9, 0.9, this.tool === 'marker' ? 1.7 : 0.9);

    const cam = this.game.stage.camera;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion);
    // ressort amorti : l'outil penche dans le sens inverse du mouvement
    const tgt = new THREE.Vector2(THREE.MathUtils.clamp(-this.pointerVel.x * 0.12, -0.5, 0.5), THREE.MathUtils.clamp(this.pointerVel.y * 0.12, -0.5, 0.5));
    this.pointerVel.multiplyScalar(Math.max(0, 1 - dt * 8));
    this.leanVel.addScaledVector(tgt.sub(this.lean), dt * 90);
    this.leanVel.multiplyScalar(Math.max(0, 1 - dt * 10));
    this.lean.addScaledVector(this.leanVel, dt);
    this.wobble = Math.max(0, this.wobble - dt * 4);

    const lift = this.pressing ? 0 : 0.06;
    const hoverOffset = back.clone().multiplyScalar(lift);
    const target = this.toolTarget.clone().add(hoverOffset);
    if (this.toolVisible < 0.1) this.toolPos.copy(target);
    this.toolPos.lerp(target, Math.min(1, dt * 30));

    if (isEraser) {
      // Tenue en biais, comme à la main : seul le coin bas-gauche frotte la carte,
      // le corps part vers le haut à droite et se soulève, la zone gommée reste visible.
      const em = this.eraserMesh;
      const squash = this.pressing ? 0.86 : 1;
      em.scale.set(0.6 / Math.sqrt(squash), 0.6 * squash, 0.6 / Math.sqrt(squash));
      const flat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, back, up.clone().negate()));
      const turn = 0.62 + this.lean.x * 0.5 + Math.sin(performance.now() / 60) * 0.06 * (this.pressing ? 1 : 0);
      const raise = (this.pressing ? 0.3 : 0.42) + this.lean.y * 0.25;
      em.quaternion
        .copy(flat)
        .multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_Y, turn))
        .multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_Z, raise))
        .multiply(new THREE.Quaternion().setFromAxisAngle(AXIS_X, 0.3));
      // Le coin (un peu rentré, la gomme est arrondie) touche le bord haut-droit du cercle :
      // la zone effacée, centrée sous le pointeur, reste entièrement visible.
      const radius = ((SIZES[this.size] * ERASER_SIZE) / 2) * CARD.W;
      const corner = new THREE.Vector3(-ERASER.w / 2 + 0.012, -ERASER.h / 2 + 0.006, ERASER.d / 2 - 0.012).multiply(em.scale).applyQuaternion(em.quaternion);
      const reach = right.clone().multiplyScalar(Math.cos(turn)).addScaledVector(up, Math.sin(turn)).multiplyScalar(radius * 0.75);
      em.position.copy(this.toolPos).add(reach).sub(corner);
      // le cercle suit le pointeur sans retard : c'est là que la gomme efface
      const zone = this.eraseZone;
      zone.quaternion.copy(this.card.inner.getWorldQuaternion(new THREE.Quaternion()));
      zone.position.copy(this.toolTarget).addScaledVector(back, 0.002);
      zone.scale.setScalar(radius);
      (zone.userData.setLevel as (k: number) => void)(this.toolVisible * (this.pressing ? 1 : 0.75));
      this.toolRoot.position.set(0, 0, 0);
    } else {
      // crayon tenu par une main imaginaire en bas à droite
      const hand = right
        .clone()
        .multiplyScalar(0.5 + this.lean.x)
        .add(up.clone().multiplyScalar(-0.62 + this.lean.y))
        .add(back.clone().multiplyScalar(this.pressing ? 0.42 : 0.5))
        .normalize();
      const len = (0.78 / 2) * pencil.scale.y;
      pencil.position.copy(this.toolPos).addScaledVector(hand, len);
      pencil.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hand.clone().negate());
      pencil.rotateY(this.wobble * 0.3);
    }
    void TEX_HIGH;
  }
}

/** Disque de rayon 1 (voile léger + liseré), mis à l'échelle de la gomme. */
function buildEraseZone(): THREE.Group {
  const g = new THREE.Group();
  const mat = (color: string) => new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 48), mat('#f3c4d1'));
  const rim = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), mat('#b4788c'));
  // liseré clair à l'intérieur : le cercle se lit aussi sur l'encre foncée
  const halo = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.9, 48), mat('#ffffff'));
  g.add(fill, halo, rim);
  g.renderOrder = 2;
  g.userData.setLevel = (k: number) => {
    (fill.material as THREE.MeshBasicMaterial).opacity = 0.35 * k;
    (halo.material as THREE.MeshBasicMaterial).opacity = 0.8 * k;
    (rim.material as THREE.MeshBasicMaterial).opacity = 0.9 * k;
  };
  return g;
}

function autoGrow(ta: HTMLTextAreaElement) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(120, ta.scrollHeight) + 'px';
}

function structuredCloneFace(f: Face): Face {
  return { bg: f.bg, els: f.els.map((e) => ({ ...e })) };
}

export function newCardContent(authorId: string, role: 'student' | 'teacher'): CardContent {
  const now = Date.now();
  return { id: uid('c'), front: textFace(''), back: textFace('', '#fdf6ff'), authorId, authorRole: role, createdAt: now, updatedAt: now };
}
