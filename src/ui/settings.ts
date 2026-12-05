import { AMBIANCES, sfx, type Ambiance } from '../engine/audio';
import { el, modal } from './dom';

/**
 * Réglages du son : ambiance (zen / lo-fi), musique coupée ou non, volumes.
 * Partagés par le tiroir de l'élève et la fenêtre de réglages de l'enseignant.
 * Renvoie l'élément et de quoi le détacher (il suit la musique tant qu'il est affiché).
 */
export function reglagesSon(): { node: HTMLElement; detach: () => void } {
  const node = el('div', 'reglages-son');
  const choix = (Object.keys(AMBIANCES) as Ambiance[])
    .map((a) => `<button class="ambiance" data-amb="${a}"><span>${AMBIANCES[a].icone}</span>${AMBIANCES[a].nom}</button>`)
    .join('');
  node.innerHTML = `
    <div class="reg-titre">Ambiance</div>
    <div class="ambiances">${choix}</div>
    <button class="btn musique-onoff" data-k="onoff"></button>
    <label class="field reg-vol"><span>🎵 Musique</span><input type="range" min="0" max="0.6" step="0.02" data-k="music"></label>
    <label class="field reg-vol"><span>🔔 Bruitages</span><input type="range" min="0" max="1" step="0.05" data-k="vol"></label>`;
  const music = node.querySelector<HTMLInputElement>('[data-k="music"]')!;
  const vol = node.querySelector<HTMLInputElement>('[data-k="vol"]')!;
  const onoff = node.querySelector<HTMLButtonElement>('[data-k="onoff"]')!;
  music.value = String(sfx.musicVolume);
  vol.value = String(sfx.muted ? 0 : sfx.volume);
  const maj = () => {
    node.querySelectorAll<HTMLElement>('[data-amb]').forEach((b) => b.classList.toggle('on', sfx.musicOn && b.dataset.amb === sfx.ambiance));
    onoff.textContent = sfx.musicOn ? '🔇 Couper la musique' : '🎵 Remettre la musique';
    onoff.classList.toggle('primary', !sfx.musicOn);
    node.classList.toggle('sans-musique', !sfx.musicOn);
  };
  node.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    sfx.unlock();
    if (b.dataset.amb) sfx.setAmbiance(b.dataset.amb as Ambiance);
    else if (b.dataset.k === 'onoff') sfx.setMusicOn(!sfx.musicOn);
    sfx.select();
    maj();
  });
  music.oninput = () => {
    sfx.unlock();
    sfx.setMusicVolume(Number(music.value));
  };
  vol.oninput = () => {
    sfx.unlock();
    const v = Number(vol.value);
    if (sfx.muted && v > 0) sfx.setMuted(false);
    sfx.setVolume(v);
    sfx.select();
  };
  maj();
  return { node, detach: sfx.onMusic(maj) };
}

/** Fenêtre de réglages (tableau de bord de l'enseignant). */
export function openSettings() {
  const r = reglagesSon();
  const m = modal(`<h2>⚙️ Réglages</h2><div data-son></div><div class="actions"><button class="btn primary" data-close>OK</button></div>`, r.detach);
  m.box.querySelector('[data-son]')!.replaceWith(r.node);
}
