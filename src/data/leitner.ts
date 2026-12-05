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

/** Vraie quand la carte peut être révisée : sa date est arrivée (les cartes acquises reviennent aussi, tous les 45 jours). */
export function isDue(s: CardState, now = Date.now()): boolean {
  return s.dueAt <= now;
}

/** « demain », « après-demain » ou « mardi 8 décembre » : le jour où la carte reviendra. */
export function dueLabel(dueAt: number, now = Date.now()): string {
  const days = Math.round((startOfDay(dueAt) - startOfDay(now)) / DAY);
  if (days <= 0) return 'aujourd’hui';
  if (days === 1) return 'demain';
  if (days === 2) return 'après-demain';
  return 'le ' + new Date(dueAt).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

export interface MoveResult {
  to: number;
  review: null | { ok: boolean };
  corrected: boolean; // la carte a été déplacée ailleurs que là où elle a été lâchée
}

/**
 * Applique le principe de Leitner à un déplacement physique de carte :
 * - vers la droite → réussite, la carte avance d'UNE boîte (seulement si elle est à revoir) ;
 * - vers la gauche → erreur, retour en boîte 1 (ou recul d'une boîte) ;
 * - même boîte → simple rangement.
 */
export function resolveMove(from: number, dropped: number, rule: 'reset' | 'back' = 'reset', due = true): MoveResult {
  if (dropped === from) return { to: from, review: null, corrected: false };
  if (dropped > from) {
    // une carte qui n'est pas encore à revoir ne peut pas avancer : elle reste dans sa boîte
    if (!due) return { to: from, review: null, corrected: true };
    const to = Math.min(from + 1, ACQUIS);
    return { to, review: { ok: true }, corrected: to !== dropped };
  }
  const to = rule === 'reset' ? 0 : Math.max(0, from - 1);
  return { to, review: { ok: false }, corrected: to !== dropped };
}
