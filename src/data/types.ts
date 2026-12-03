// Modèle de données. Les coordonnées des éléments d'une face sont exprimées
// en « largeurs de carte » : x ∈ [0,1], y ∈ [0, H/W].

export interface StrokeEl {
  kind: 'stroke';
  id: string;
  tool: 'pencil' | 'marker' | 'eraser';
  color: string;
  size: number; // en largeur de carte
  pts: number[]; // x, y, pression, x, y, pression…
  /** gomme qui n'efface que les traits (les textes/images gardent leurs propres coups de gomme) */
  strokesOnly?: boolean;
}

export interface TextEl {
  kind: 'text';
  id: string;
  text: string;
  x: number; // centre
  y: number;
  size: number; // 0 = taille automatique
  color: string;
  main?: boolean; // texte principal, édité par le champ de saisie
  /** coups de gomme attachés au texte (coordonnées relatives à son centre, en unités de taille) */
  erase?: StrokeEl[];
}

export interface ImageEl {
  kind: 'image';
  id: string;
  src: string; // dataURL
  x: number; // centre
  y: number;
  w: number;
  h: number;
  /** coups de gomme attachés à l'image (relatifs à son centre, en largeurs d'image) */
  erase?: StrokeEl[];
}

export type FaceEl = StrokeEl | TextEl | ImageEl;

export interface Face {
  bg: string;
  els: FaceEl[];
}

export type Role = 'student' | 'teacher';

export interface CardContent {
  id: string;
  front: Face;
  back: Face;
  authorId: string;
  authorRole: Role;
  createdAt: number;
  updatedAt: number;
  tags?: string[];
  /** carte du prof dont celle-ci est une copie modifiée par l'élève */
  originId?: string;
}

/** Position d'une carte dans la boîte d'un élève. */
export interface CardState {
  id: string;
  ownerId: string;
  contentId: string;
  box: number; // 0..5 (5 = acquis)
  dueAt: number;
  order: number; // plus petit = devant
  seen: number;
  ok: number;
  ko: number;
  lastAt?: number;
  createdAt: number;
  assignmentId?: string;
}

export interface Review {
  id: string;
  ownerId: string;
  stateId: string;
  contentId: string;
  at: number;
  from: number;
  to: number;
  ok: boolean;
}

export interface User {
  id: string;
  name: string;
  role: Role;
  classId?: string;
  color: string;
  /** cartes du prof que l'élève a supprimées de sa boîte (elles ne reviennent pas) */
  removed?: string[];
}

export interface ClassRoom {
  id: string;
  name: string;
  teacherId: string;
  errorRule: 'reset' | 'back'; // erreur → boîte 1, ou recul d'une boîte
}

export interface Assignment {
  id: string;
  teacherId: string;
  title: string;
  contentIds: string[];
  classId?: string;
  studentIds?: string[];
  createdAt: number;
}

export function uid(prefix = ''): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function blankFace(bg = '#fffaf2'): Face {
  return { bg, els: [] };
}

export function mainText(face: Face): TextEl | undefined {
  return face.els.find((e): e is TextEl => e.kind === 'text' && !!e.main);
}

export function faceSummary(face: Face): string {
  const t = face.els.filter((e): e is TextEl => e.kind === 'text').map((e) => e.text).join(' ').trim();
  if (t) return t;
  if (face.els.some((e) => e.kind === 'image')) return '🖼 image';
  if (face.els.some((e) => e.kind === 'stroke')) return '✏ dessin';
  return '(vide)';
}
