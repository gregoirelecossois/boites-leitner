import { sfx } from '../engine/audio';

export const root = () => document.getElementById('ui')!;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

let toastBox: HTMLElement | null = null;
export function toast(msg: string) {
  if (!toastBox || !toastBox.isConnected) {
    toastBox = el('div', 'toasts');
    root().appendChild(toastBox);
  }
  // le même message déjà affiché ne s'empile pas (touche → appuyée plusieurs fois…)
  if ([...toastBox.children].some((n) => n.textContent === msg)) return;
  const t = el('div', 'toast');
  t.textContent = msg;
  toastBox.appendChild(t);
  setTimeout(() => t.remove(), 3600);
}

export function modal(html: string, onClose?: () => void): { wrap: HTMLElement; box: HTMLElement; close: () => void } {
  const wrap = el('div', 'modal-wrap');
  const box = el('div', 'modal', html);
  wrap.appendChild(box);
  root().appendChild(wrap);
  const close = () => {
    wrap.remove();
    onClose?.();
  };
  wrap.addEventListener('pointerdown', (e) => {
    if (e.target === wrap) close();
  });
  box.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-close]');
    if (b) close();
    if ((e.target as HTMLElement).closest('button')) sfx.select();
  });
  return { wrap, box, close };
}

export function avatar(name: string, color: string, size = 40) {
  return `<span class="avatar" style="background:${color};width:${size}px;height:${size}px">${esc(name.slice(0, 1).toUpperCase())}</span>`;
}

export function confirmBox(msg: string, okLabel = 'Oui'): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(
      `<h2>${esc(msg)}</h2><div class="actions"><button class="btn ghost" data-close>Non</button><button class="btn primary" data-ok>${esc(okLabel)}</button></div>`,
      () => !done && resolve(false),
    );
    m.box.querySelector('[data-ok]')!.addEventListener('click', () => {
      done = true;
      m.close();
      resolve(true);
    });
  });
}

export function relTime(t?: number): string {
  if (!t) return 'jamais';
  const d = Date.now() - t;
  const day = 86400000;
  if (d < 3600000) return 'à l’instant';
  if (d < day) return 'aujourd’hui';
  if (d < 2 * day) return 'hier';
  return `il y a ${Math.floor(d / day)} j`;
}

export function download(name: string, text: string, type = 'application/json') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
