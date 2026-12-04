// Allègement des cartes avant enregistrement, SANS effet visible.
//
// Un trait de crayon est une suite de points (x, y, pression). Le navigateur les donne
// avec ~17 chiffres après la virgule : une face écrite à la main pesait ~140 Ko, autant
// qu'une photo. On garde 4 décimales pour les positions (1/10 000 de largeur de carte,
// soit 0,1 px sur la texture de 1024 px) et 2 pour la pression → ~51 Ko.
// Mesuré le 4 déc. 2026 avec le vrai moteur de rendu : seuls quelques pixels isolés de
// bord de trait changent ; à l'œil, même zoomé ×5, les deux dessins sont identiques.
// Les coups de gomme attachés à un texte ou une image sont en unités de cet élément
// (plus grandes qu'une largeur de carte divisée par 10) : 4 décimales y sont encore plus fines.
import type { CardContent, Face, StrokeEl } from './types';

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const r2 = (v: number) => Math.round(v * 1e2) / 1e2;

function compactStroke(s: StrokeEl): boolean {
  let changed = false;
  const p = s.pts;
  for (let i = 0; i < p.length; i++) {
    const v = i % 3 === 2 ? r2(p[i]) : r4(p[i]);
    if (v !== p[i]) {
      p[i] = v;
      changed = true;
    }
  }
  const size = Math.round(s.size * 1e5) / 1e5;
  if (size !== s.size) {
    s.size = size;
    changed = true;
  }
  return changed;
}

function compactFace(f: Face): boolean {
  let changed = false;
  for (const el of f.els) {
    if (el.kind === 'stroke') changed = compactStroke(el) || changed;
    else for (const s of el.erase ?? []) changed = compactStroke(s) || changed;
  }
  return changed;
}

/** Arrondit sur place les traits d'une carte. Renvoie vrai si quelque chose a changé. */
export function compactContent(c: CardContent): boolean {
  const a = compactFace(c.front);
  const b = compactFace(c.back);
  return a || b;
}
