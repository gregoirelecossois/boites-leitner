// Chargement / réduction des images des cartes.
import { putImage } from './imageStore';

/** Grand côté maximal d'une image de carte : la texture d'une carte fait 1024 px de large,
 *  et une image n'en occupe au plus que ~80 %. */
export const IMAGE_MAX = 800;

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image illisible'));
    img.src = src;
  });
}

function canvasToBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob | null> {
  return new Promise((resolve) => c.toBlob(resolve, type, q));
}

/**
 * Réduit une image (fichier, collage, adresse web, dataURL…) à IMAGE_MAX px, l'encode
 * en WebP (repli JPEG si le navigateur ne sait pas l'écrire), la range à part et
 * renvoie sa référence `img:…` — ~40–70 Ko au lieu de ~250 Ko en dataURL JPEG.
 */
export async function prepareImage(src: string, max = IMAGE_MAX): Promise<{ ref: string; w: number; h: number; bytes: number }> {
  const img = await loadImage(src);
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k));
  const h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  let blob = await canvasToBlob(c, 'image/webp', 0.8);
  // Safari ancien : toBlob('image/webp') rend du PNG, bien plus lourd
  if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(c, 'image/jpeg', 0.8);
  if (!blob) throw new Error('image illisible');
  return { ref: await putImage(blob), w, h, bytes: blob.size };
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

/** Ouvre le sélecteur de fichiers (ou l'appareil photo sur mobile). */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}
