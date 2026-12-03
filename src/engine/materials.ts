import * as THREE from 'three';

function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void, repeat = false) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Bois doux procédural. */
export function woodTexture(base: string, grain: string, rings = 26) {
  return canvasTex(
    512,
    512,
    (ctx) => {
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, 512, 512);
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = grain;
      for (let i = 0; i < rings; i++) {
        ctx.lineWidth = 1 + Math.random() * 3;
        ctx.beginPath();
        const y0 = (i / rings) * 512 + Math.random() * 8;
        ctx.moveTo(0, y0);
        for (let x = 0; x <= 512; x += 32) ctx.lineTo(x, y0 + Math.sin(x / 70 + i) * 6 + Math.random() * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 0.05;
      for (let i = 0; i < 2000; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? '#fff' : grain;
        ctx.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 6, 1);
      }
    },
    true,
  );
}

export function matte(color: THREE.ColorRepresentation, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0, ...extra });
}

export function labelTexture(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 256, h = 128) {
  return canvasTex(w, h, (ctx) => draw(ctx, w, h));
}

/** Petit sprite rond et flou (vapeur, étincelles). */
let softDot: THREE.Texture | null = null;
export function softDotTexture() {
  if (softDot) return softDot;
  softDot = canvasTex(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
  return softDot;
}
