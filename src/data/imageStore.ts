// Images des cartes, rangées À PART des cartes.
//
// Une carte ne contient plus l'image elle-même (dataURL de ~250 Ko) mais une simple
// référence `img:<empreinte SHA-256>`. Le binaire vit ici, dans sa propre base IndexedDB.
// Deux avantages :
//  - une même image utilisée par plusieurs cartes n'existe qu'une fois (l'empreinte
//    est le nom) ;
//  - le jour où les cartes passent sur le serveur, les cartes restent de petits JSON
//    et chaque image ne se télécharge qu'une fois par poste.
// Repli en mémoire si IndexedDB est indisponible, comme db.ts.

export const IMG_PREFIX = 'img:';

export function isImageRef(src: string): boolean {
  return src.startsWith(IMG_PREFIX);
}

const STORE = 'img';
const memory = new Map<string, Blob>();
const urls = new Map<string, string>();

/** Base IndexedDB des images. En ligne, une base À PART : le ménage du mode local
 *  (images que plus aucune carte locale n'utilise) ne doit pas toucher aux images
 *  d'un élève connecté, ni à ses photos pas encore envoyées. */
let dbName = 'leitner-cosy-images';
/** En ligne : va chercher sur le serveur une image absente du poste. */
let distant: ((ref: string) => Promise<Blob | null>) | null = null;

export function configurerImages(opts: { base?: string; distant?: (ref: string) => Promise<Blob | null> }) {
  if (opts.base && opts.base !== dbName) {
    dbName = opts.base;
    dbPromise = null;
    memory.clear();
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls.clear();
  }
  distant = opts.distant ?? null;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
/** Images rangées pendant cette visite : le ménage des images orphelines ne les touche pas. */
const recent = new Set<string>();
export function recentImageRefs(): ReadonlySet<string> {
  return recent;
}

function db(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        if (!('indexedDB' in window)) return resolve(null);
        const req = indexedDB.open(dbName, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return db().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        if (!d) return resolve(undefined);
        const r = fn(d.transaction(STORE, mode).objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

/** Range une image et renvoie sa référence `img:<sha256>`. */
export async function putImage(blob: Blob): Promise<string> {
  const ref = IMG_PREFIX + (await sha256Hex(await blob.arrayBuffer()));
  recent.add(ref);
  await putImageAs(ref, blob);
  return ref;
}

/** Range une image sous une référence déjà connue (restauration d'une sauvegarde). */
export async function putImageAs(ref: string, blob: Blob): Promise<void> {
  memory.set(ref, blob);
  await run('readwrite', (s) => s.put(blob, ref));
}

export async function getImageBlob(ref: string): Promise<Blob | null> {
  const m = memory.get(ref);
  if (m) return m;
  const b = (await run<Blob>('readonly', (s) => s.get(ref))) ?? null;
  if (b) memory.set(ref, b);
  return b;
}

/** Adresse affichable (object URL) d'une image rangée, ou null si elle est introuvable. */
const enVol = new Map<string, Promise<Blob | null>>();

export async function imageUrl(ref: string): Promise<string | null> {
  const known = urls.get(ref);
  if (known) return known;
  let b = await getImageBlob(ref);
  if (!b && distant) {
    // une seule demande par image, même si dix cartes l'affichent en même temps
    let p = enVol.get(ref);
    if (!p) {
      const charger = distant;
      p = charger(ref).then(async (blob) => {
        if (blob) await putImageAs(ref, blob);
        return blob;
      }).catch(() => null).finally(() => enVol.delete(ref));
      enVol.set(ref, p);
    }
    b = await p;
  }
  if (!b) return null;
  const again = urls.get(ref);
  if (again) return again;
  const u = URL.createObjectURL(b);
  urls.set(ref, u);
  return u;
}

export async function listImageRefs(): Promise<string[]> {
  const keys = await run<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
  return keys ? keys.map(String) : [...memory.keys()];
}

export async function deleteImage(ref: string): Promise<void> {
  memory.delete(ref);
  const u = urls.get(ref);
  if (u) URL.revokeObjectURL(u);
  urls.delete(ref);
  await run('readwrite', (s) => s.delete(ref));
}

export async function clearImages(): Promise<void> {
  memory.clear();
  urls.forEach((u) => URL.revokeObjectURL(u));
  urls.clear();
  await run('readwrite', (s) => s.clear());
}

// ---------- SHA-256 ----------
// crypto.subtle n'existe qu'en contexte sécurisé (https, localhost). Ouverte depuis une
// tablette du même réseau (http://192.168…), l'appli ne l'a pas : repli en JS pur, qui
// donne exactement la même empreinte.

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const h = await crypto.subtle.digest('SHA-256', buf);
    return toHex(new Uint8Array(h));
  }
  return toHex(sha256Js(new Uint8Array(buf)));
}

function toHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Js(data: Uint8Array): Uint8Array {
  const len = data.length;
  const padded = new Uint8Array((((len + 9 + 63) >> 6) << 6));
  padded.set(data);
  padded[len] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  dv.setUint32(padded.length - 4, (len << 3) >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}
