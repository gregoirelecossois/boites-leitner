// Dessin d'une face de carte sur un canvas 2D (utilisé comme texture 3D).
import { CARD } from '../config';
import { imageUrl, isImageRef } from '../data/imageStore';
import { prefs } from '../data/prefs';
import type { Face, FaceEl, ImageEl, StrokeEl, TextEl } from '../data/types';

export const ASPECT = CARD.H / CARD.W;

// ---------- Police des cartes : Andika, ou OpenDyslexic en « mode Dys » ----------
let dys = prefs.get('leitner-dys') === '1';
const fontListeners = new Set<() => void>();
/** Police (pile CSS) du texte des cartes. */
export const cardFont = () => (dys ? 'OpenDyslexic, Andika, Nunito, sans-serif' : 'Andika, Nunito, sans-serif');
export const isDys = () => dys;
/** Prévient quand la police des cartes change (une fois la nouvelle police chargée). */
export function onCardFont(fn: () => void) {
  fontListeners.add(fn);
  return () => fontListeners.delete(fn);
}
/** Le canvas n'attend pas les polices : on charge OpenDyslexic avant de redessiner. */
async function chargerDys() {
  try {
    await Promise.all([document.fonts.load('40px OpenDyslexic'), document.fonts.load('bold 40px OpenDyslexic')]);
  } catch {
    /* police indisponible : le texte reste en Andika */
  }
}
export async function setDys(on: boolean) {
  dys = on;
  prefs.set('leitner-dys', on ? '1' : '0');
  document.body.classList.toggle('dys', on);
  if (on) await chargerDys();
  fontListeners.forEach((f) => f());
}
if (dys) {
  document.body.classList.add('dys');
  void chargerDys().then(() => fontListeners.forEach((f) => f()));
}

const imgCache = new Map<string, HTMLImageElement>();
const asyncListeners = new Set<() => void>();
export function onImageLoaded(fn: () => void) {
  asyncListeners.add(fn);
  return () => asyncListeners.delete(fn);
}

export function getImage(src: string): HTMLImageElement | null {
  let img = imgCache.get(src);
  if (!img) {
    const im = new Image();
    im.onload = () => asyncListeners.forEach((f) => f());
    imgCache.set(src, im);
    img = im;
    // `img:…` : image rangée à part (imageStore), lue de façon asynchrone
    if (isImageRef(src)) void imageUrl(src).then((u) => { if (u) im.src = u; });
    else im.src = src;
  }
  return img.complete && img.naturalWidth ? img : null;
}

let noise: HTMLCanvasElement | null = null;
function paperNoise(): HTMLCanvasElement {
  if (noise) return noise;
  noise = document.createElement('canvas');
  noise.width = noise.height = 128;
  const ctx = noise.getContext('2d')!;
  const d = ctx.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) {
    const v = 120 + Math.random() * 135;
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
    d.data[i + 3] = 10 + Math.random() * 14;
  }
  ctx.putImageData(d, 0, 0);
  return noise;
}

export function drawPaper(ctx: CanvasRenderingContext2D, w: number, h: number, bg: string, side: 'front' | 'back') {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const pat = ctx.createPattern(paperNoise(), 'repeat');
  if (pat) {
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, w, h);
  }
  const u = w / 100;
  if (side === 'front') {
    ctx.strokeStyle = 'rgba(232,128,150,0.45)';
    ctx.lineWidth = u * 0.35;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.13);
    ctx.lineTo(w, h * 0.13);
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(140,170,220,0.18)';
    ctx.lineWidth = u * 0.22;
    for (let y = h * 0.2; y < h * 0.95; y += h * 0.12) {
      ctx.beginPath();
      ctx.moveTo(w * 0.04, y);
      ctx.lineTo(w * 0.96, y);
      ctx.stroke();
    }
  }
  // Coin corné : indique qu'on peut retourner la carte
  const s = w * 0.07;
  ctx.fillStyle = 'rgba(120,90,110,0.10)';
  ctx.beginPath();
  ctx.moveTo(w, h - s);
  ctx.lineTo(w - s, h);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(w, h - s);
  ctx.lineTo(w - s, h);
  ctx.lineTo(w - s * 0.92, h - s * 0.92);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,90,110,0.25)';
  ctx.lineWidth = u * 0.15;
  ctx.stroke();
  ctx.restore();
}

export function drawStroke(ctx: CanvasRenderingContext2D, el: StrokeEl, scale: number) {
  const p = el.pts;
  const n = p.length / 3;
  if (n === 0) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (el.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#000';
  } else {
    ctx.strokeStyle = el.color;
    ctx.fillStyle = el.color;
  }
  const X = (i: number) => p[i * 3] * scale;
  const Y = (i: number) => p[i * 3 + 1] * scale;
  const P = (i: number) => p[i * 3 + 2];
  const base = el.size * scale;
  if (n === 1) {
    ctx.globalAlpha = el.tool === 'marker' ? 0.4 : 1;
    ctx.beginPath();
    ctx.arc(X(0), Y(0), (el.tool === 'pencil' ? base * (0.5 + 0.5 * P(0)) : base) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (el.tool === 'marker' || el.tool === 'eraser') {
    // tracé d'un seul tenant (pas d'accumulation de transparence)
    if (el.tool === 'marker') {
      ctx.globalAlpha = 0.38;
      ctx.lineCap = 'square';
    }
    ctx.lineWidth = base;
    ctx.beginPath();
    ctx.moveTo(X(0), Y(0));
    for (let i = 1; i < n - 1; i++) {
      const mx = (X(i) + X(i + 1)) / 2;
      const my = (Y(i) + Y(i + 1)) / 2;
      ctx.quadraticCurveTo(X(i), Y(i), mx, my);
    }
    ctx.lineTo(X(n - 1), Y(n - 1));
    ctx.stroke();
  } else {
    // crayon : épaisseur variable selon la pression / la vitesse
    let px = X(0);
    let py = Y(0);
    for (let i = 1; i < n; i++) {
      const nx = i < n - 1 ? (X(i) + X(i + 1)) / 2 : X(i);
      const ny = i < n - 1 ? (Y(i) + Y(i + 1)) / 2 : Y(i);
      ctx.lineWidth = base * (0.45 + 0.6 * P(i));
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(X(i), Y(i), nx, ny);
      ctx.stroke();
      px = nx;
      py = ny;
    }
  }
  ctx.restore();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    // on ne coupe pas sur les espaces insécables : « 20 000 Hz », « grave ? » restent entiers
    const words = para.split(/[^\S  ]+/);
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width <= maxW || !line) line = test;
      else {
        out.push(line);
        line = w;
      }
    }
    out.push(line);
  }
  return out;
}

export interface TextLayout {
  lines: string[];
  px: number; // taille de police en pixels
  lh: number;
  w: number;
  h: number;
}

export function layoutText(ctx: CanvasRenderingContext2D, el: TextEl, scale: number): TextLayout {
  // le bloc de texte doit tenir dans la carte autour de son centre
  const maxW = Math.max(0.2, Math.min(0.88, 2 * Math.min(el.x, 1 - el.x) * 0.94)) * scale;
  const maxH = Math.max(0.08, Math.min(ASPECT * 0.8, 2 * Math.min(el.y, ASPECT - el.y) * 0.9)) * scale;
  const fit = (px: number) => {
    ctx.font = `${px}px ${cardFont()}`;
    const lines = wrapLines(ctx, el.text, maxW);
    const lh = px * 1.2;
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
    return { lines, px, lh, w, h: lines.length * lh };
  };
  if (el.size > 0) return fit(el.size * scale);
  let lo = 0.03 * scale;
  let hi = 0.115 * scale;
  let best = fit(lo);
  for (let k = 0; k < 9; k++) {
    const mid = (lo + hi) / 2;
    const r = fit(mid);
    const ok = r.h <= maxH && r.w <= maxW && r.lines.every((l) => ctx.measureText(l).width <= maxW);
    if (ok) {
      best = r;
      lo = mid;
    } else hi = mid;
  }
  return fit(best.px);
}

export function drawText(ctx: CanvasRenderingContext2D, el: TextEl, scale: number) {
  if (!el.text) return;
  const L = layoutText(ctx, el, scale);
  ctx.save();
  ctx.fillStyle = el.color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `${L.px}px ${cardFont()}`;
  const cx = el.x * scale;
  let y = el.y * scale - L.h / 2 + L.lh / 2;
  for (const l of L.lines) {
    ctx.fillText(l, cx, y);
    y += L.lh;
  }
  ctx.restore();
}

export function drawImageEl(ctx: CanvasRenderingContext2D, el: ImageEl, scale: number) {
  const x = (el.x - el.w / 2) * scale;
  const y = (el.y - el.h / 2) * scale;
  const w = el.w * scale;
  const h = el.h * scale;
  const r = Math.min(w, h) * 0.05;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  const img = getImage(el.src);
  if (img) {
    ctx.clip();
    ctx.drawImage(img, x, y, w, h);
  } else {
    ctx.fillStyle = 'rgba(200,180,200,0.3)';
    ctx.fill();
  }
  ctx.restore();
}

export function drawElement(ctx: CanvasRenderingContext2D, el: FaceEl, scale: number) {
  if (el.kind === 'stroke') drawStroke(ctx, el, scale);
  else if (el.kind === 'text') drawText(ctx, el, scale);
  else drawImageEl(ctx, el, scale);
}

/** Unité des coups de gomme attachés à un élément (suit ses déplacements et sa taille). */
export function eraseUnit(ctx: CanvasRenderingContext2D, el: TextEl | ImageEl, scale: number): number {
  if (el.kind === 'image') return el.w;
  return el.size || layoutText(ctx, el, scale).px / scale;
}

/** Convertit un coup de gomme attaché à un élément en coordonnées de carte. */
function eraseToCard(el: TextEl | ImageEl, s: StrokeEl, u: number): StrokeEl {
  const pts = s.pts.slice();
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = el.x + pts[i] * u;
    pts[i + 1] = el.y + pts[i + 1] * u;
  }
  return { ...s, pts, size: s.size * u };
}

/** Coup de gomme (en coordonnées de carte) → coup attaché à l'élément. */
export function eraseFromCard(ctx: CanvasRenderingContext2D, el: TextEl | ImageEl, s: StrokeEl, scale: number): StrokeEl {
  const u = eraseUnit(ctx, el, scale);
  const pts = s.pts.slice();
  for (let i = 0; i < pts.length; i += 3) {
    pts[i] = (pts[i] - el.x) / u;
    pts[i + 1] = (pts[i + 1] - el.y) / u;
  }
  return { kind: 'stroke', id: s.id, tool: 'eraser', color: '#000', size: s.size / u, pts };
}

const scratch = new Map<string, HTMLCanvasElement>();
function scratchCanvas(key: string, w: number, h: number) {
  let c = scratch.get(key);
  if (!c) scratch.set(key, (c = document.createElement('canvas')));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

function drawWithErase(ctx: CanvasRenderingContext2D, el: TextEl | ImageEl, scale: number) {
  if (!el.erase?.length) return drawElement(ctx, el, scale);
  const E = scratchCanvas('el', ctx.canvas.width, ctx.canvas.height);
  const e = E.getContext('2d')!;
  e.clearRect(0, 0, E.width, E.height);
  drawElement(e, el, scale);
  const u = eraseUnit(e, el, scale);
  for (const s of el.erase) drawStroke(e, eraseToCard(el, s, u), scale);
  ctx.drawImage(E, 0, 0);
}

/**
 * Calque des éléments (fond transparent). Les textes et images portent leurs
 * propres coups de gomme ; les traits sont sur un calque à part, où la gomme
 * n'efface que les traits.
 */
export function drawElements(ctx: CanvasRenderingContext2D, els: FaceEl[], scale: number) {
  const legacy = els.some((e) => e.kind === 'stroke' && e.tool === 'eraser' && !e.strokesOnly);
  if (legacy) {
    // anciennes cartes : la gomme troue tout ce qui est dessous
    for (const el of els) drawElement(ctx, el, scale);
    return;
  }
  for (const el of els) if (el.kind !== 'stroke') drawWithErase(ctx, el, scale);
  if (!els.some((e) => e.kind === 'stroke')) return;
  const S = scratchCanvas('strokes', ctx.canvas.width, ctx.canvas.height);
  const s = S.getContext('2d')!;
  s.clearRect(0, 0, S.width, S.height);
  for (const el of els) if (el.kind === 'stroke') drawStroke(s, el, scale);
  ctx.drawImage(S, 0, 0);
}

const layerPool: HTMLCanvasElement[] = [];
export function tmpCanvas(w: number, h: number): HTMLCanvasElement {
  let c = layerPool.find((c) => c.width === w && c.height === h);
  if (!c) {
    c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    layerPool.push(c);
    if (layerPool.length > 4) layerPool.shift();
  }
  return c;
}

/** Rendu complet d'une face dans un canvas de largeur w. */
export function renderFace(canvas: HTMLCanvasElement, face: Face, side: 'front' | 'back', w: number) {
  const h = Math.round(w * ASPECT);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext('2d')!;
  drawPaper(ctx, w, h, face.bg, side);
  if (face.els.length) {
    const layer = tmpCanvas(w, h);
    const lctx = layer.getContext('2d')!;
    lctx.clearRect(0, 0, w, h);
    drawElements(lctx, face.els, w);
    ctx.drawImage(layer, 0, 0);
  }
}

/** Petite vignette (tableau de bord enseignant, aperçu d'import). */
export function faceThumb(face: Face, side: 'front' | 'back', w = 220): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const px = w * Math.min(2, devicePixelRatio || 1);
  renderFace(c, face, side, px);
  c.style.width = w + 'px';
  // une image pas encore chargée (téléchargée du serveur, par ex.) : on redessine à son arrivée
  const manque = () => face.els.some((e) => e.kind === 'image' && !getImage(e.src));
  if (manque()) {
    const off = onImageLoaded(() => {
      renderFace(c, face, side, px);
      if (!manque()) off();
    });
  }
  return c;
}
