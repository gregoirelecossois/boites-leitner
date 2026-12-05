import { prefs } from '../data/prefs';
// Interface de l'élève : bandeau, bouton « nouvelle carte », barre de la carte agrandie.
import { COMPARTMENTS } from '../config';
import { repo } from '../data/repo';
import { uid, type CardContent, type User } from '../data/types';
import { sfx } from '../engine/audio';
import type { CardObject } from '../engine/cardObject';
import { newCardContent, type Editor } from '../engine/editor';
import type { Game } from '../engine/game';
import { avatar, confirmBox, el, esc, root, toast } from './dom';
import { openSettings } from './settings';

export class StudentUi {
  private nodes: HTMLElement[] = [];
  private zoomNodes: HTMLElement[] = [];
  private whoEl!: HTMLElement;

  constructor(
    private game: Game,
    private editor: Editor,
    private user: User,
    private opts: {
      readOnly?: boolean;
      onExit: () => void;
      /** en ligne : pastille d'état de l'envoi au serveur, placée avant les boutons */
      badge?: HTMLElement;
      exitTitle?: string;
      /** en lecture seule, côté enseignant en ligne : retirer une carte de l'élève qui n'a pas sa place */
      retirer?: (c: CardObject) => Promise<void>;
    },
  ) {}

  mount() {
    const g = this.game;
    g.hooks = {
      onZoom: (c) => this.showZoom(c),
      onFlip: (c) => {
        if (c === g.zoomed) this.zoomNodes[0]?.classList.toggle('flipped', c.flipped || this.zoomNodes[0].classList.contains('flipped'));
      },
      onCounts: () => this.refreshWho(),
      onToast: toast,
      onCreateRequest: (color) => this.create(color),
    };
    const top = el('div', 'hud-top');
    this.whoEl = el('div', 'who');
    this.whoEl.addEventListener('click', (e) => {
      if (!(e.target as HTMLElement).closest('.due')) return;
      sfx.unlock();
      if (!this.game.startReview()) sfx.select();
    });
    const actions = el('div', 'hud-actions');
    actions.innerHTML = `
      <button class="icon-btn" data-a="mute" title="Son">${sfx.muted ? '🔇' : '🔊'}</button>
      <button class="icon-btn" data-a="settings" title="Réglages">⚙️</button>
      <button class="icon-btn" data-a="exit" title="${esc(this.opts.exitTitle ?? 'Changer d’utilisateur')}">🚪</button>`;
    if (this.opts.badge) actions.prepend(this.opts.badge);
    actions.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      sfx.unlock();
      sfx.select();
      if (b.dataset.a === 'mute') {
        sfx.setMuted(!sfx.muted);
        b.textContent = sfx.muted ? '🔇' : '🔊';
      } else if (b.dataset.a === 'settings') openSettings();
      else if (b.dataset.a === 'exit') this.opts.onExit();
    });
    top.append(this.whoEl, actions);
    this.nodes.push(top);
    if (this.opts.readOnly) {
      const ro = el('div', 'readonly-banner', `👀 Boîte de ${esc(this.user.name)} <button class="btn small primary">Retour au tableau de bord</button>`);
      ro.querySelector('button')!.onclick = () => this.opts.onExit();
      this.nodes.push(ro);
    } else {
      const fab = el('button', 'fab', '<b>+</b><span>Nouvelle carte</span>');
      fab.onclick = () => {
        sfx.unlock();
        this.create();
      };
      this.nodes.push(fab);
      if (!prefs.get('leitner-hint-done')) {
        const hint = el(
          'div',
          'hint',
          `<button title="Fermer">✕</button>🌸 <b>Comment ça marche ?</b><br>
          Touche « ▶ cartes à revoir » en haut : les cartes marquées d’une 🌸 s’ouvrent l’une après l’autre. Touche la carte pour la retourner, puis dis si tu savais.
          <span class="hide-sm"><br>Tu peux aussi <b>glisser</b> la carte : vers la boîte suivante si tu savais, vers la boîte 1 sinon.</span>`,
        );
        hint.querySelector('button')!.onclick = () => {
          prefs.set('leitner-hint-done', '1');
          hint.remove();
        };
        this.nodes.push(hint);
      }
    }
    for (const n of this.nodes) root().appendChild(n);
    this.refreshWho();
  }

  unmount() {
    for (const n of [...this.nodes, ...this.zoomNodes]) n.remove();
    this.nodes = [];
    this.zoomNodes = [];
    document.body.classList.remove('zooming');
    this.game.hooks = {};
  }

  private refreshWho() {
    if (!this.whoEl) return;
    const s = this.game.stats();
    const cls = repo.classOf(this.user);
    this.whoEl.innerHTML = `${avatar(this.user.name, this.user.color)}<div><b>${esc(this.user.name)}${cls ? ` <small>· ${esc(cls.name)}</small>` : ''}</b>
      <small>${s.due ? `${this.opts.readOnly ? `<span class="due-ro">🌸 ${s.due} à revoir</span>` : `<button class="due" title="Réviser les cartes du jour">▶ ${s.due} carte${s.due > 1 ? 's' : ''} à revoir</button>`}` : '✨ Rien à revoir, tout est à jour'}<span class="hide-sm"> · ${s.total} au total · ✿ ${s.acquired}</span></small></div>`;
  }

  private canEdit(_c: CardObject) {
    return !this.opts.readOnly;
  }
  private canDelete(_c: CardObject) {
    return !this.opts.readOnly;
  }
  /** Seules les cartes écrites par l'élève : celles du prof se retirent de la banque ou du paquet. */
  private canRemove(c: CardObject) {
    return !!this.opts.readOnly && !!this.opts.retirer && c.content.authorRole === 'student';
  }

  /** L'enseignant retire une carte de l'élève : effacée sur le serveur, avec ses photos. */
  private async remove(c: CardObject, b: HTMLButtonElement) {
    const qui = this.user.name;
    const ok = await confirmBox(
      `Retirer cette carte de la boîte de ${qui} ? Elle sera effacée avec ses photos.`,
      'Retirer',
    );
    if (!ok) return;
    b.disabled = true;
    try {
      await this.opts.retirer!(c);
    } catch (e) {
      b.disabled = false;
      toast('Carte non retirée : ' + (e as Error).message);
      return;
    }
    this.game.closeZoom(true);
    repo.del('state', c.state.id);
    repo.del('content', c.content.id);
    this.game.removeCard(c);
    sfx.evaporate();
    toast(`Carte retirée de la boîte de ${qui}. Pense à lui dire pourquoi.`);
  }

  private showZoom(c: CardObject | null) {
    for (const n of this.zoomNodes) n.remove();
    this.zoomNodes = [];
    document.body.classList.toggle('zooming', !!c);
    if (!c) return;
    const comp = COMPARTMENTS[c.state.box];
    const bar = el('div', 'zoom-bar');
    const ro = this.opts.readOnly;
    bar.innerHTML = `
      <div class="row"><span class="ask">Réfléchis… puis touche la carte pour la retourner</span></div>
      <div class="row">
        ${this.canEdit(c) ? '<button class="btn ghost" data-a="edit">✎ Modifier</button>' : ''}${this.canDelete(c) ? '<button class="btn ghost" data-a="del" title="Supprimer">🗑</button>' : ''}${this.canRemove(c) ? '<button class="btn ghost" data-a="retirer" title="Pour une carte qui n’a pas sa place : photo d’un camarade, information personnelle…">🗑 Retirer cette carte</button>' : ''}
      </div>
      ${ro ? '' : `<div class="row answer">
        <button class="btn ko" data-a="ko">✗ Pas encore <kbd>←</kbd></button>
        <button class="btn ok" data-a="ok">✓ Je savais ! <kbd>→</kbd></button>
      </div>`}`;
    bar.addEventListener('click', async (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'ok') this.game.answerZoomed(true);
      else if (a === 'ko') this.game.answerZoomed(false);
      else if (a === 'edit') this.edit(c);
      else if (a === 'retirer') void this.remove(c, b);
      else if (a === 'del') {
        if (await confirmBox('Supprimer cette carte de ta boîte ?', 'Supprimer')) {
          // une carte du prof (ou sa copie modifiée) ne doit pas revenir à la prochaine connexion
          const origin = c.content.originId ?? (c.content.authorRole === 'teacher' ? c.content.id : undefined);
          if (origin) {
            this.user.removed = [...new Set([...(this.user.removed ?? []), origin])];
            repo.put('user', this.user);
          }
          this.game.closeZoom(true);
          repo.del('state', c.state.id);
          if (![...repo.states.values()].some((s) => s.contentId === c.content.id)) repo.del('content', c.content.id);
          this.game.removeCard(c);
          sfx.evaporate();
        }
      }
    });
    const meta = el('div', 'zoom-meta', `<span style="color:${comp.color};filter:brightness(.8)">●</span> Boîte ${comp.label} · ${esc(comp.name)}${c.content.authorRole === 'teacher' ? ' · ✉ carte du prof' : ''}`);
    const close = el('button', 'icon-btn zoom-close', '✕');
    close.title = 'Fermer (Échap)';
    close.onclick = () => this.game.closeZoom();
    this.zoomNodes = [bar, meta, close];
    for (const n of this.zoomNodes) root().appendChild(n);
  }

  create(color?: string) {
    if (this.opts.readOnly || this.editor.active) return;
    this.editor.open({
      color,
      authorLabel: this.user.name,
      saveLabel: '✓ Ranger dans la boîte',
      newContent: () => newCardContent(this.user.id, 'student'),
      onSave: (content, card) => {
        this.game.addCreatedCard(card, content);
        toast('🌱 Nouvelle carte rangée dans la boîte 1');
      },
    });
  }

  private edit(c: CardObject) {
    this.game.closeZoom(true);
    // une carte du prof est d'abord copiée : l'élève modifie sa propre version
    const original = c.content;
    const own = original.authorId === this.user.id;
    const content: CardContent = own
      ? original
      : {
          ...original,
          id: uid('c'),
          front: { bg: original.front.bg, els: original.front.els.map((e) => ({ ...e })) },
          back: { bg: original.back.bg, els: original.back.els.map((e) => ({ ...e })) },
          authorId: this.user.id,
          authorRole: 'student',
          originId: original.originId ?? original.id,
          createdAt: Date.now(),
        };
    c.content = content;
    this.editor.open({
      content,
      card: c,
      authorLabel: this.user.name,
      saveLabel: '✓ Enregistrer',
      newContent: () => content,
      onSave: (saved, card) => {
        repo.put('content', saved);
        if (card.state.contentId !== saved.id) {
          card.state.contentId = saved.id;
          repo.put('state', card.state);
        }
        card.mode = 'filed';
        this.game.layout();
        card.tweenTo(() => card.restPos, () => card.restQuat, 0.7, 0.4, () => sfx.file());
        toast('✓ Carte modifiée');
      },
      onCancel: () => {
        c.content = original;
        c.redraw();
      },
    });
  }
}
