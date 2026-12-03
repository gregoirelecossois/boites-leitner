// Import de cartes pour les enseignants.
//
// Format conseillé : un tableau à 2 colonnes (Recto ; Verso), au choix :
//   - copier-coller direct depuis un tableur (Excel, LibreOffice, Google Sheets) → tabulations ;
//   - fichier .csv (séparateur ; ou ,) ;
//   - export texte de Quizlet ou d'Anki (terme<TAB>définition) ;
//   - JSON (export de cette application).
// Colonnes optionnelles : image_recto, image_verso (URL), tags.

import { ASPECT, textFace } from './repo';
import { downscaleToDataUrl } from './images';
import type { Face, ImageEl } from './types';
import { uid } from './types';

export interface ImportRow {
  front: string;
  back: string;
  frontImage?: string;
  backImage?: string;
  tags?: string[];
}

const HEADER_WORDS = /^(recto|question|front|terme|term|mot|verso|réponse|reponse|answer|back|définition|definition)$/i;

function detectDelimiter(line: string): string {
  const cands = ['\t', ';', ','];
  let best = '\t';
  let bestN = 0;
  for (const d of cands) {
    const n = line.split(d).length - 1;
    if (n > bestN) {
      best = d;
      bestN = n;
    }
  }
  return best;
}

/** Analyse CSV (RFC 4180 : guillemets, retours à la ligne dans une cellule). */
export function parseDelimited(text: string, delim?: string): string[][] {
  text = text.replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#'));
  if (!lines.length) return [];
  const d = delim ?? detectDelimiter(lines[0]);
  const src = lines.join('\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') q = true;
    else if (ch === d) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  rows.push(row);
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c));
}

export function parseImport(text: string): ImportRow[] {
  const t = text.trim();
  if (!t) return [];
  if (t.startsWith('[') || t.startsWith('{')) {
    const data = JSON.parse(t);
    const list: any[] = Array.isArray(data) ? data : data.cards ?? [];
    return list
      .map((o) => ({
        front: String(o.recto ?? o.front ?? o.question ?? o.term ?? ''),
        back: String(o.verso ?? o.back ?? o.reponse ?? o.réponse ?? o.answer ?? o.definition ?? ''),
        frontImage: o.image_recto ?? o.frontImage,
        backImage: o.image_verso ?? o.backImage,
        tags: o.tags,
      }))
      .filter((r) => r.front || r.back);
  }
  let rows = parseDelimited(t);
  let cols = { front: 0, back: 1, fi: -1, bi: -1, tags: -1 };
  if (rows.length && rows[0].some((c) => HEADER_WORDS.test(c))) {
    const h = rows[0].map((c) => c.toLowerCase());
    const find = (re: RegExp) => h.findIndex((c) => re.test(c));
    cols = {
      front: Math.max(0, find(/^(recto|question|front|terme|term|mot)$/)),
      back: Math.max(1, find(/^(verso|réponse|reponse|answer|back|définition|definition)$/)),
      fi: find(/image.?recto|front.?image/),
      bi: find(/image.?verso|back.?image/),
      tags: find(/^(tags?|thème|theme|chapitre)$/),
    };
    rows = rows.slice(1);
  }
  return rows
    .map((r) => ({
      front: r[cols.front] ?? '',
      back: r[cols.back] ?? '',
      frontImage: cols.fi >= 0 ? r[cols.fi] || undefined : undefined,
      backImage: cols.bi >= 0 ? r[cols.bi] || undefined : undefined,
      tags: cols.tags >= 0 && r[cols.tags] ? r[cols.tags].split(/[,|]/).map((s) => s.trim()) : undefined,
    }))
    .filter((r) => r.front || r.back);
}

async function faceWithImage(text: string, url: string | undefined, bg: string): Promise<Face> {
  const face = textFace(text, bg);
  if (!url) return face;
  try {
    const img = await downscaleToDataUrl(url, 800);
    const maxW = 0.8;
    const maxH = ASPECT * (text ? 0.55 : 0.8);
    const k = Math.min(maxW / img.w, maxH / img.h);
    const el: ImageEl = { kind: 'image', id: uid('i'), src: img.url, x: 0.5, y: text ? ASPECT * 0.38 : ASPECT / 2, w: img.w * k, h: img.h * k };
    face.els.unshift(el);
    const t = face.els.find((e) => e.kind === 'text');
    if (t && t.kind === 'text') t.y = ASPECT * 0.82;
  } catch {
    console.warn('Image non importée (adresse inaccessible) :', url);
  }
  return face;
}

export async function rowsToFaces(rows: ImportRow[]): Promise<Array<{ front: Face; back: Face; tags?: string[] }>> {
  const out = [];
  for (const r of rows) {
    out.push({
      front: await faceWithImage(r.front, r.frontImage, '#fffaf2'),
      back: await faceWithImage(r.back, r.backImage, '#fdf6ff'),
      tags: r.tags,
    });
  }
  return out;
}

export const IMPORT_TEMPLATE_CSV = 'recto;verso;image_recto;image_verso;tags\n7 × 8 = ?;56;;;tables\nCapitale de l’Italie ?;Rome;;;géographie\n';
