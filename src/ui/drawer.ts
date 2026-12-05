// Tiroir de réglages : un onglet collé au bord droit, qu'on touche ou qu'on tire vers la gauche.
// Il contient l'ambiance musicale, les volumes et le bouton pour sortir : le haut de l'écran reste dégagé.
import { sfx } from '../engine/audio';
import { isDys, setDys } from '../engine/faceRenderer';
import { el, esc } from './dom';
import { reglagesSon } from './settings';

export class Tiroir {
  /** onglet + panneau + voile, à ajouter à l'interface */
  nodes: HTMLElement[];
  private tab: HTMLButtonElement;
  private panel: HTMLElement;
  private voile: HTMLElement;
  private ouvert = false;
  private detach: () => void;
  private onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.ouvert) this.fermer();
  };

  constructor(opts: { exitTitle: string; onExit: () => void }) {
    this.tab = el('button', 'tiroir-tab', '<i></i>');
    this.tab.title = 'Réglages : musique, volumes, mode Dys, sortir';
    this.tab.setAttribute('aria-label', 'Ouvrir les réglages');
    this.voile = el('div', 'tiroir-voile');
    this.panel = el('aside', 'tiroir');
    this.panel.setAttribute('aria-label', 'Réglages');
    this.panel.innerHTML = `
      <div class="tiroir-tete"><h2>Réglages</h2><button class="icon-btn" data-a="fermer" title="Fermer" aria-label="Fermer">✕</button></div>
      <div data-son></div>
      <div class="reg-titre">Lecture</div>
      <button class="dys-bascule" data-a="dys" role="switch">
        <span class="dys-apercu">Aa</span><span class="dys-texte">Mode Dys<small>police adaptée pour le texte des cartes</small></span><i></i>
      </button>
      <button class="btn sortir" data-a="exit">🚪 ${esc(opts.exitTitle)}</button>`;
    const son = reglagesSon();
    this.panel.querySelector('[data-son]')!.replaceWith(son.node);
    this.detach = son.detach;
    this.panel.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
      if (!b) return;
      sfx.unlock();
      sfx.select();
      if (b.dataset.a === 'fermer') this.fermer();
      else if (b.dataset.a === 'dys') {
        void setDys(!isDys());
        this.majDys();
      }
      else if (b.dataset.a === 'exit') {
        this.fermer();
        opts.onExit();
      }
    });
    this.voile.addEventListener('pointerdown', () => this.fermer());
    this.glisser(this.tab, true);
    this.glisser(this.panel, false);
    document.addEventListener('keydown', this.onKey);
    this.nodes = [this.voile, this.panel, this.tab];
    this.majDys();
  }

  private majDys() {
    const b = this.panel.querySelector<HTMLElement>('[data-a="dys"]')!;
    b.classList.toggle('on', isDys());
    b.setAttribute('aria-checked', String(isDys()));
  }

  ouvrir() {
    this.poser(1, true);
  }
  fermer() {
    this.poser(0, true);
  }

  /** 0 = fermé, 1 = ouvert ; anime = transition CSS. */
  private poser(k: number, anime: boolean) {
    const w = this.panel.offsetWidth || 320;
    this.panel.style.transition = this.voile.style.transition = this.tab.style.transition = anime ? '' : 'none';
    this.panel.style.transform = `translateX(${(1 - k) * (w + 24)}px)`;
    this.tab.style.transform = `translateX(${-k * w}px)`;
    this.voile.style.opacity = String(k);
    if (anime) {
      const avant = this.ouvert;
      this.ouvert = k > 0.5;
      document.body.classList.toggle('tiroir-ouvert', this.ouvert);
      this.voile.style.pointerEvents = this.ouvert ? 'auto' : 'none';
      this.tab.setAttribute('aria-expanded', String(this.ouvert));
      if (this.ouvert && !avant) {
        sfx.unlock();
        this.panel.querySelector<HTMLElement>('.ambiance.on, .ambiance')?.focus({ preventScroll: true });
      }
    }
  }

  /** Glisser l'onglet vers la gauche ouvre, glisser le panneau vers la droite ferme ; un simple toucher bascule. */
  private glisser(cible: HTMLElement, onglet: boolean) {
    let x0 = 0;
    let y0 = 0;
    let depart = 0;
    let suivi = false;
    let bouge = false;
    let id = -1;
    // le geste est suivi sur toute la fenêtre : le doigt quitte vite l'onglet
    const move = (e: PointerEvent) => {
      if (!suivi || e.pointerId !== id) return;
      const dx = e.clientX - x0;
      if (!bouge && Math.abs(dx) < 8) return;
      if (!bouge && Math.abs(e.clientY - y0) > Math.abs(dx)) {
        arreter(); // geste vertical : on laisse faire (défilement du panneau)
        return;
      }
      bouge = true;
      const w = this.panel.offsetWidth || 320;
      this.poser(Math.min(1, Math.max(0, depart - dx / w)), false);
    };
    const fin = (e: PointerEvent) => {
      if (!suivi || e.pointerId !== id) return;
      arreter();
      if (!bouge) {
        if (onglet && e.type === 'pointerup') {
          sfx.select();
          if (this.ouvert) this.fermer();
          else this.ouvrir();
        }
        return;
      }
      const w = this.panel.offsetWidth || 320;
      const k = depart - (e.clientX - x0) / w;
      // un geste franc suffit, même court
      if (depart === 0) k > 0.25 ? this.ouvrir() : this.fermer();
      else k < 0.75 ? this.fermer() : this.ouvrir();
    };
    const arreter = () => {
      suivi = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', fin);
      window.removeEventListener('pointercancel', fin);
    };
    cible.addEventListener('pointerdown', (e) => {
      if (!onglet && (e.target as HTMLElement).closest('input, button')) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      depart = this.ouvert ? 1 : 0;
      suivi = true;
      bouge = false;
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', fin);
      window.addEventListener('pointercancel', fin);
    });
    // le clic clavier (Entrée / Espace) sur l'onglet
    if (onglet)
      cible.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (this.ouvert) this.fermer();
          else this.ouvrir();
        }
      });
  }

  dispose() {
    this.detach();
    document.removeEventListener('keydown', this.onKey);
    document.body.classList.remove('tiroir-ouvert');
    for (const n of this.nodes) n.remove();
  }
}
