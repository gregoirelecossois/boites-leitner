import { sfx } from '../engine/audio';
import { modal } from './dom';

export function openSettings() {
  const m = modal(`
    <h2>⚙️ Réglages</h2>
    <label class="field">Volume des bruitages <input type="range" min="0" max="1" step="0.05" value="${sfx.volume}" data-k="vol"></label>
    <label class="field">Volume de la musique <input type="range" min="0" max="0.6" step="0.02" value="${sfx.musicVolume}" data-k="music"></label>
    <p class="muted">La musique d’ambiance sera ajoutée plus tard (fichier à placer dans <code>public/music/</code>).</p>
    <div class="actions"><button class="btn primary" data-close>OK</button></div>`);
  m.box.querySelector<HTMLInputElement>('[data-k="vol"]')!.oninput = (e) => {
    sfx.setVolume(Number((e.target as HTMLInputElement).value));
    sfx.select();
  };
  m.box.querySelector<HTMLInputElement>('[data-k="music"]')!.oninput = (e) => sfx.setMusicVolume(Number((e.target as HTMLInputElement).value));
}
