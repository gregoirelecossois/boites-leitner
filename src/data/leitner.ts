// Règles des boîtes de Leitner
import { ACQUIS, COMPARTMENTS } from '../config';
import type { CardState } from './types';

export const DAY = 86_400_000;

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function dueAtFor(box: number, now = Date.now()): number {
  return startOfDay(now) + COMPARTMENTS[box].interval * DAY;
}

export function isDue(s: CardState, now = Date.now()): boolean {
  return s.box < ACQUIS && s.dueAt <= now;
}

export interface MoveResult {
  to: number;
  review: null | { ok: boolean };
  corrected: boolean; // la carte a été déplacée ailleurs que là où elle a été lâchée
}

/**
 * Applique le principe de Leitner à un déplacement physique de carte :
 * - vers la droite → réussite, la carte avance d'UNE boîte ;
 * - vers la gauche → erreur, retour en boîte 1 (ou recul d'une boîte) ;
 * - même boîte → simple rangement.
 */
export function resolveMove(from: number, dropped: number, rule: 'reset' | 'back' = 'reset'): MoveResult {
  if (dropped === from) return { to: from, review: null, corrected: false };
  if (dropped > from) {
    const to = Math.min(from + 1, ACQUIS);
    return { to, review: { ok: true }, corrected: to !== dropped };
  }
  const to = rule === 'reset' ? 0 : Math.max(0, from - 1);
  return { to, review: { ok: false }, corrected: to !== dropped };
}
