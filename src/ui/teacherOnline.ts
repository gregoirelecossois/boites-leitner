// Tableau de bord enseignant EN LIGNE : mêmes écrans que le tableau de bord local
// (teacher.ts), mais tout vient du serveur de l'atelier (data/onlineProf.ts) :
//  - les classes et les élèves sont ceux de l'atelier (gérés dans prof.html) ;
//  - le suivi d'une classe est calculé par le serveur ;
//  - les cartes appartiennent à l'établissement : la « banque » les montre toutes,
//    pour les corriger, les supprimer ou les renvoyer à une autre classe.
import * as THREE from 'three';
import { ACQUIS, COMPARTMENTS } from '../config';
import type { Cible, EspaceProf, Paquet, SuiviClasse } from '../data/onlineProf';
import { faceSummary, type CardContent, type Face } from '../data/types';
import { sfx } from '../engine/audio';
import type { CardObject } from '../engine/cardObject';
import { newCardContent, type Editor } from '../engine/editor';
import { faceThumb } from '../engine/faceRenderer';
import type { Game } from '../engine/game';
import { avatar, confirmBox, el, esc, modal, relTime, root, toast } from './dom';
import { openSettings } from './settings';
import { importDialog } from './teacher';

const COULEURS = ['#f6b3c2', '#f8cba3', '#f3e19b', '#b8dfbf', '#b5d3ef', '#d6c3ef', '#f2c6de'];
const couleur = (id: number) => COULEURS[id % COULEURS.length];
const DAY = 86_400_000;
/** cartes de la banque affichées d'un coup (les vignettes coûtent un dessin chacune) */
const PAGE = 60;

function tableauBord(): string {
  const cfg = (window as unknown as { ATELIER_CONFIG?: { tableauBord?: string } }).ATELIER_CONFIG;
  return cfg?.tableauBord || '';
}

function messageErreur(e: unknown) {
  return String((e as Error)?.message ?? e);
}

export class TeacherOnlineUi {
  private dash: HTMLElement | null = null;
  private classeId: number | null;
  /** pour ignorer une réponse de suivi arrivée après un changement d'onglet */
  private jeton = 0;

  constructor(
    private game: Game,
    private editor: Editor,
    private espace: EspaceProf,
    private actions: {
      onExit: () => void;
      viewStudent: (eleveId: number) => Promise<void>;
      /** sa propre boîte, pour réviser comme un élève */
      maBoite: (bouton: HTMLButtonElement) => Promise<void>;
    },
    /** classe à montrer d'abord (lien « Boîtes de Leitner » du tableau de bord de l'atelier) */
    classeDemandee?: number,
  ) {
    this.classeId = espace.classes.some((c) => c.id === classeDemandee) ? classeDemandee! : (espace.classes[0]?.id ?? null);
  }

  mount() {
    this.game.hooks = { onToast: toast };
    this.render();
  }

  unmount() {
    this.dash?.remove();
    this.dash = null;
  }

  render() {
    this.dash?.remove();
    const d = el('div', 'dash');
    this.dash = d;
    const e = this.espace;
    const cls = e.classes.find((c) => c.id === this.classeId) ?? e.classes[0];
    this.classeId = cls?.id ?? null;
    const lien = tableauBord();
    d.innerHTML = `
      <div class="dash-inner">
        <div class="dash-head">
          <h1>Bonjour ${esc(e.compte.prenom)} 🌸</h1>
          <div class="row">
            <button class="btn primary" data-a="create">✎ Créer une carte</button>
            <button class="btn" data-a="import">⇪ Importer des cartes</button>
            <button class="btn ghost" data-a="bank">🗂 Cartes de l’établissement <span class="muted">(${e.cartes.size})</span></button>
            <button class="btn ghost" data-a="mabox" title="Votre boîte à vous, pour réviser comme un élève">🎒 Ma boîte</button>
            <button class="icon-btn" data-a="settings" title="Réglages">⚙️</button>
            <button class="icon-btn" data-a="exit" title="Quitter">🚪</button>
          </div>
        </div>
        <div class="tabs">
          ${e.classes.map((c) => `<button class="tab ${c.id === this.classeId ? 'on' : ''}" data-classe="${c.id}">${esc(c.nom)}</button>`).join('')}
        </div>
        ${cls ? '<div data-suivi><div class="panel muted">Chargement du suivi…</div></div>' : '<div class="panel">Aucune classe pour l’instant : crée-les dans le tableau de bord de l’atelier 🌱</div>'}
        <p class="muted" style="text-align:center">Les classes et les comptes des élèves se gèrent dans ${
          lien ? `<a href="${esc(lien)}" target="_blank" rel="noopener">le tableau de bord de l’atelier</a>` : 'le tableau de bord de l’atelier'
        }.</p>
      </div>`;
    root().appendChild(d);
    d.addEventListener('click', (ev) => this.onClick(ev));
    d.addEventListener('change', (ev) => this.onChange(ev));
    if (cls) void this.chargerSuivi(cls.id);
  }

  private async chargerSuivi(classeId: number) {
    const n = ++this.jeton;
    const zone = () => this.dash?.querySelector<HTMLElement>('[data-suivi]');
    try {
      const s = await this.espace.suivi(classeId);
      if (n !== this.jeton || !zone()) return;
      zone()!.innerHTML = this.suiviHtml(s);
      this.remplirDifficiles(s);
    } catch (e) {
      if (n === this.jeton && zone()) zone()!.innerHTML = `<div class="panel">⚠️ ${esc(messageErreur(e))}</div>`;
    }
  }

  private suiviHtml(s: SuiviClasse) {
    const now = Date.now();
    // les 7 derniers jours, du plus ancien au plus récent (dates du serveur, AAAA-MM-JJ)
    const jours = Array.from({ length: 7 }, (_, k) => new Date(now - (6 - k) * DAY).toISOString().slice(0, 10));
    const lignes = s.eleves.map((u) => {
      const act = s.activite.filter((a) => a.eleve === u.id);
      const days = jours.map((j) => act.find((a) => a.jour === j)?.n ?? 0);
      const n7 = act.reduce((x, a) => x + a.n, 0);
      const ok7 = act.reduce((x, a) => x + a.ok, 0);
      return { u, days, n7, rate: n7 ? Math.round((ok7 / n7) * 100) : null, last: u.derniere ? Date.parse(u.derniere) : undefined };
    });
    const total7 = lignes.reduce((x, l) => x + l.n7, 0);
    const ok7 = s.activite.reduce((x, a) => x + a.ok, 0);
    const actifs = lignes.filter((l) => l.n7 > 0).length;
    const maxDay = Math.max(1, ...lignes.flatMap((l) => l.days));
    const paquets = this.espace.paquetsDe(s.classe.id);
    return `
      <div class="kpis">
        <div class="kpi"><b>${s.eleves.length}</b><small>élèves</small></div>
        <div class="kpi"><b>${actifs}</b><small>actifs cette semaine</small></div>
        <div class="kpi"><b>${total7}</b><small>révisions sur 7 jours</small></div>
        <div class="kpi"><b>${total7 ? Math.round((ok7 / total7) * 100) + ' %' : '–'}</b><small>réussite (7 j)</small></div>
      </div>
      <div class="panel">
        <h2>Progrès des élèves
          <span class="legend">${COMPARTMENTS.map((c) => `<span><i style="background:${c.color}"></i>${c.label === '✿' ? 'Acquis' : 'Boîte ' + c.label}</span>`).join('')}</span>
        </h2>
        ${
          s.eleves.length
            ? `<div style="overflow-x:auto"><table class="students">
          <thead><tr><th>Élève</th><th>Répartition des cartes</th><th class="hide-sm">À revoir</th><th class="hide-sm">7 derniers jours</th><th>Réussite</th><th class="hide-sm">Activité</th><th></th></tr></thead>
          <tbody>${lignes
            .map(({ u, days, rate, last }) => {
              const total = Math.max(1, u.cartes);
              return `<tr>
            <td><div class="namecell">${avatar(u.prenom, couleur(u.id), 34)}${esc(u.prenom)} ${esc(u.nom.slice(0, 1))}.</div></td>
            <td><div class="dist" title="${u.boites.map((n, i) => `${COMPARTMENTS[i].label}: ${n}`).join(' · ')}">${u.boites
              .map((n, i) => (n ? `<i style="width:${(n / total) * 100}%;background:${COMPARTMENTS[i].color}"></i>` : ''))
              .join('')}</div><span class="muted">${u.cartes} cartes · ✿ ${u.boites[ACQUIS] ?? 0} acquises</span></td>
            <td class="hide-sm"><b>${u.a_revoir}</b></td>
            <td class="hide-sm"><div class="spark">${days.map((n) => `<i style="height:${(n / maxDay) * 100}%" title="${n} révisions"></i>`).join('')}</div></td>
            <td><span class="pct" style="color:${rate === null ? 'inherit' : rate >= 70 ? '#4a9a5d' : rate >= 45 ? '#c98a2a' : '#d0587a'}">${rate === null ? '–' : rate + ' %'}</span></td>
            <td class="hide-sm muted">${relTime(last)}</td>
            <td><button class="btn small ghost" data-detail="${u.id}">Détails</button> <button class="btn small" data-view="${u.id}">👀 Boîte</button></td>
          </tr>`;
            })
            .join('')}</tbody></table></div>`
            : '<p class="muted">Pas encore d’élèves dans cette classe.</p>'
        }
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <label class="muted" style="display:flex;align-items:center;gap:8px">Règle en cas d’erreur :
            <select data-rule>
              <option value="reset" ${s.reglage === 'reset' ? 'selected' : ''}>retour en boîte 1 (classique)</option>
              <option value="back" ${s.reglage === 'back' ? 'selected' : ''}>recule d’une boîte (plus doux)</option>
            </select></label>
        </div>
      </div>
      <div class="panel">
        <h2>Cartes les plus difficiles <span class="muted">taux d’erreur sur toute la classe</span></h2>
        <div class="thumbs" data-hard></div>
      </div>
      <div class="panel">
        <h2>Cartes envoyées</h2>
        ${
          paquets.length
            ? `<div class="cardlist">${paquets.map((p) => this.paquetHtml(p, s.classe.id)).join('')}</div>`
            : '<p class="muted">Aucune carte envoyée à cette classe pour l’instant.</p>'
        }
      </div>`;
  }

  private paquetHtml(p: Paquet, classeId: number) {
    const cible = p.classes.includes(classeId)
      ? 'toute la classe'
      : `${p.eleves.filter((id) => this.espace.eleves.some((e) => e.id === id && e.classe_id === classeId)).length} élève(s)`;
    const autres = p.classes.filter((c) => c !== classeId).map((c) => this.espace.classes.find((k) => k.id === c)?.nom).filter(Boolean);
    return `<div class="cardrow" style="grid-template-columns:1fr auto auto">
      <div><b>${esc(p.titre)}</b><br><span class="muted">${p.cartes.length} carte${p.cartes.length > 1 ? 's' : ''} · ${cible}${
        autres.length ? ` (et ${esc(autres.join(', '))})` : ''
      } · ${new Date(p.cree_le).toLocaleDateString('fr-FR')}${p.auteur ? ' · ' + esc(p.auteur) : ''}</span></div>
      <button class="btn small ghost" data-paquet="${p.id}">Voir</button>
      <button class="btn small ghost" data-delpaquet="${p.id}" title="Ne plus distribuer">🗑</button>
    </div>`;
  }

  private remplirDifficiles(s: SuiviClasse) {
    const box = this.dash?.querySelector('[data-hard]');
    if (!box) return;
    if (!s.difficiles.length) {
      box.innerHTML = '<p class="muted">Pas encore assez de révisions.</p>';
      return;
    }
    for (const k of s.difficiles.slice(0, 6)) {
      const t = el('div', 'thumb');
      t.appendChild(faceThumb(k.recto, 'front', 150));
      t.appendChild(el('span', '', `${Math.round((k.ko / Math.max(1, k.vues)) * 100)} % d’erreurs (${k.vues} essais)`));
      box.appendChild(t);
    }
  }

  private async onClick(ev: Event) {
    const b = (ev.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) return;
    sfx.unlock();
    sfx.select();
    const a = b.dataset.a;
    if (b.dataset.classe) {
      this.classeId = Number(b.dataset.classe);
      this.render();
    } else if (a === 'create') this.creerCarte();
    else if (a === 'import') this.importer();
    else if (a === 'bank') this.banque();
    else if (a === 'settings') openSettings();
    else if (a === 'exit') this.actions.onExit();
    else if (a === 'mabox') await this.actions.maBoite(b);
    else if (b.dataset.view) {
      b.disabled = true;
      try {
        await this.actions.viewStudent(Number(b.dataset.view));
      } catch (e) {
        toast('⚠️ ' + messageErreur(e));
        b.disabled = false;
      }
    } else if (b.dataset.detail) void this.detailEleve(Number(b.dataset.detail));
    else if (b.dataset.paquet) this.voirPaquet(Number(b.dataset.paquet));
    else if (b.dataset.delpaquet) {
      if (!(await confirmBox('Ne plus distribuer ce paquet ? (les élèves gardent les cartes déjà reçues)', 'Oui'))) return;
      try {
        await this.espace.retirerPaquet(Number(b.dataset.delpaquet));
        this.render();
      } catch (e) {
        toast('⚠️ ' + messageErreur(e));
      }
    }
  }

  private async onChange(ev: Event) {
    const sel = (ev.target as HTMLElement).closest<HTMLSelectElement>('[data-rule]');
    if (!sel || this.classeId === null) return;
    try {
      await this.espace.reglage(this.classeId, sel.value as 'reset' | 'back');
      toast('✓ Règle enregistrée');
    } catch (e) {
      toast('⚠️ ' + messageErreur(e));
    }
  }

  // ---------- Élèves ----------

  private async detailEleve(id: number) {
    const m = modal(`<h2 data-titre>…</h2>
      <div class="cardlist" data-list><p class="muted">Chargement…</p></div>
      <div class="actions"><button class="btn primary" data-close>Fermer</button></div>`);
    try {
      const b = await this.espace.boiteEleve(id);
      m.box.querySelector('[data-titre]')!.innerHTML = `${avatar(b.user.name, b.user.color, 34)} ${esc(b.user.name)}`;
      const list = m.box.querySelector('[data-list]')!;
      list.innerHTML = b.states.length ? '' : '<p class="muted">Aucune carte.</p>';
      const contents = new Map(b.contents.map((c) => [c.id, c]));
      for (const s of b.states.sort((x, y) => x.box - y.box || x.order - y.order)) {
        const c = contents.get(s.contentId);
        if (!c) continue;
        const row = el('div', 'cardrow');
        row.appendChild(faceThumb(c.front, 'front', 110));
        const comp = COMPARTMENTS[s.box];
        row.appendChild(
          el(
            'div',
            '',
            `<b>${esc(faceSummary(c.front))}</b><br><span class="muted">→ ${esc(faceSummary(c.back))}</span><br>
            <span class="muted">✓ ${s.ok} · ✗ ${s.ko} · vue ${relTime(s.lastAt)}${
              c.authorRole === 'student' ? (c.originId ? ' · ✎ sa version d’une carte de la classe' : ' · ✎ créée par l’élève') : ''
            }</span>`,
          ),
        );
        row.appendChild(el('span', 'chip', `${comp.label === '✿' ? 'Acquis' : 'Boîte ' + comp.label}`)).setAttribute('style', `background:${comp.color}`);
        list.appendChild(row);
      }
    } catch (e) {
      m.box.querySelector('[data-list]')!.innerHTML = `<p>⚠️ ${esc(messageErreur(e))}</p>`;
    }
  }

  private voirPaquet(id: number) {
    const p = this.espace.paquets.find((x) => x.id === id);
    if (!p) return;
    const m = modal(`<h2>${esc(p.titre)}</h2><div class="thumbs" data-t></div><div class="actions"><button class="btn primary" data-close>Fermer</button></div>`);
    const t = m.box.querySelector('[data-t]')!;
    for (const cid of p.cartes) {
      const c = this.espace.contenu(cid);
      if (!c) continue;
      const th = el('div', 'thumb');
      th.appendChild(faceThumb(c.front, 'front', 130));
      th.appendChild(faceThumb(c.back, 'back', 130));
      t.appendChild(th);
    }
  }

  // ---------- Envoi ----------

  /** À qui envoyer ? Résout `null` si la fenêtre est fermée sans envoyer. */
  private choisirCible(titre: string, nombre: number): Promise<{ titre: string; cible: Cible } | null> {
    return new Promise((resolve) => {
      let fini = false;
      const e = this.espace;
      const m = modal(
        `<h2>À qui envoyer ${nombre > 1 ? `ces ${nombre} cartes` : 'cette carte'} ?</h2>
        <label class="field">Titre (thème, chapitre…) <input type="text" data-title value="${esc(titre)}"></label>
        <label class="field">Classe <select data-cls>${e.classes
          .map((c) => `<option value="${c.id}" ${c.id === this.classeId ? 'selected' : ''}>${esc(c.nom)}</option>`)
          .join('')}</select></label>
        <label class="field"><span><input type="radio" name="tg" value="class" checked> Toute la classe</span>
        <span><input type="radio" name="tg" value="some"> Seulement certains élèves :</span></label>
        <div class="checks" data-students></div>
        <div class="actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-ok>✉ Envoyer</button></div>`,
        () => !fini && resolve(null),
      );
      const sel = m.box.querySelector<HTMLSelectElement>('[data-cls]')!;
      const fill = () => {
        m.box.querySelector('[data-students]')!.innerHTML = e
          .elevesDe(Number(sel.value))
          .map((s) => `<label><input type="checkbox" value="${s.id}"> ${esc(s.prenom)} ${esc(s.nom.slice(0, 1))}.</label>`)
          .join('');
      };
      sel.onchange = fill;
      fill();
      m.box.querySelector('[data-students]')!.addEventListener('change', () => {
        m.box.querySelector<HTMLInputElement>('input[value="some"]')!.checked = true;
      });
      m.box.querySelector('[data-ok]')!.addEventListener('click', () => {
        const t = m.box.querySelector<HTMLInputElement>('[data-title]')!.value.trim() || 'Nouvelles cartes';
        const some = m.box.querySelector<HTMLInputElement>('input[value="some"]')!.checked;
        const ids = [...m.box.querySelectorAll<HTMLInputElement>('[data-students] input:checked')].map((i) => Number(i.value));
        if (some && !ids.length) {
          toast('Coche au moins un élève');
          return;
        }
        if (!sel.value) {
          toast('Aucune classe');
          return;
        }
        fini = true;
        m.close();
        resolve({ titre: t, cible: some ? { classes: [], eleves: ids } : { classes: [Number(sel.value)], eleves: [] } });
      });
    });
  }

  /** Crée les cartes sur le serveur puis les envoie ; renvoie vrai si tout est parti. */
  private async creerEtEnvoyer(faces: Array<{ front: Face; back: Face; tags?: string[] }>, choix: { titre: string; cible: Cible }) {
    const attente = el('div', 'toast', `✉ Envoi de ${faces.length} carte(s)…`);
    root().appendChild(attente);
    try {
      const ids = await this.espace.creerCartes(faces, (n) => {
        attente.textContent = `✉ Envoi… ${n} / ${faces.length}`;
      });
      await this.espace.envoyerPaquet(choix.titre, ids, choix.cible);
      toast(`✉ ${ids.length} carte(s) envoyée(s) ! Les élèves les recevront à leur prochaine visite.`);
      return true;
    } catch (e) {
      toast('⚠️ ' + messageErreur(e));
      return false;
    } finally {
      attente.remove();
    }
  }

  private masquer() {
    if (this.dash) this.dash.style.display = 'none';
  }

  private creerCarte() {
    if (!this.espace.classes.length) {
      toast('Aucune classe : crée-les d’abord dans le tableau de bord de l’atelier 🌱');
      return;
    }
    this.masquer();
    this.editor.open({
      authorLabel: this.espace.compte.prenom,
      saveLabel: '✉ Envoyer aux élèves',
      newContent: () => newCardContent('etablissement', 'teacher'),
      onSave: async (content, card) => {
        // la carte attend dans un coin le temps de choisir les destinataires
        card.mode = 'edit';
        const choix = await this.choisirCible('Nouvelle carte', 1);
        if (!choix || !(await this.creerEtEnvoyer([{ front: content.front, back: content.back, tags: content.tags }], choix))) {
          card.dispose(this.game.physics);
          this.render();
          return;
        }
        this.envol(card);
        this.render();
      },
      onCancel: () => this.render(),
    });
  }

  private envol(card: CardObject) {
    card.tweenTo(card.group.position.clone().add(new THREE.Vector3(0, 3, -2)), card.group.quaternion.clone(), 0.9, 0, () => card.dispose(this.game.physics));
    this.game.sparkles.burst(card.group.position.clone(), '#f6b3c2', 30);
    sfx.success();
  }

  private importer() {
    if (!this.espace.classes.length) {
      toast('Aucune classe : crée-les d’abord dans le tableau de bord de l’atelier 🌱');
      return;
    }
    importDialog(async (faces) => {
      const choix = await this.choisirCible('Nouvelles cartes', faces.length);
      if (choix && (await this.creerEtEnvoyer(faces, choix))) this.render();
    });
  }

  // ---------- Banque de cartes de l'établissement ----------

  private banque(filtre = '', page = 1) {
    const e = this.espace;
    const m = modal(`<h2>🗂 Cartes de l’établissement <span class="muted">${e.cartes.size} / ${e.max.cartes}</span></h2>
      <p class="muted">Toutes les cartes créées par les enseignants de l’établissement. Une carte corrigée l’est aussi chez les élèves qui l’ont reçue (sauf s’ils en ont fait leur propre version).</p>
      <input type="search" class="bank-search" placeholder="Chercher…" value="${esc(filtre)}" data-q>
      <div class="bank" data-grid></div>
      <div class="actions">
        <span class="muted" data-nsel>Aucune carte cochée</span>
        <button class="btn ghost" data-close>Fermer</button>
        <button class="btn primary" data-send disabled>✉ Envoyer la sélection</button>
      </div>`);
    m.box.classList.add('wide');
    const grid = m.box.querySelector<HTMLElement>('[data-grid]')!;
    const q = m.box.querySelector<HTMLInputElement>('[data-q]')!;
    const send = m.box.querySelector<HTMLButtonElement>('[data-send]')!;
    const nsel = m.box.querySelector<HTMLElement>('[data-nsel]')!;
    const coches = new Set<number>();
    let montrees = page * PAGE;
    const liste = () => {
      const f = q.value.trim().toLowerCase();
      const ids = [...e.cartes.keys()].sort((a, b) => b - a); // les plus récentes d'abord
      if (!f) return ids;
      return ids.filter((id) => {
        const c = e.cartes.get(id)!;
        return (faceSummary(c.recto) + ' ' + faceSummary(c.verso) + ' ' + (c.tags ?? []).join(' ') + ' ' + (c.auteur ?? '')).toLowerCase().includes(f);
      });
    };
    const dessiner = () => {
      grid.innerHTML = '';
      const ids = liste();
      if (!ids.length) grid.innerHTML = `<p class="muted">${e.cartes.size ? 'Aucune carte ne correspond.' : 'Aucune carte pour l’instant.'}</p>`;
      for (const id of ids.slice(0, montrees)) {
        const k = e.cartes.get(id)!;
        const t = el('label', 'bank-card');
        t.innerHTML = `<input type="checkbox" value="${id}" ${coches.has(id) ? 'checked' : ''}>`;
        t.appendChild(faceThumb(k.recto, 'front', 130));
        t.appendChild(
          el(
            'span',
            'bank-meta',
            `${esc(faceSummary(k.verso).slice(0, 40))}<br><small>${k.auteur ? esc(k.auteur) + ' · ' : ''}${new Date(k.maj_le).toLocaleDateString('fr-FR')}</small>
            <span class="bank-actions"><button class="btn small ghost" data-edit="${id}" title="Corriger">✎</button><button class="btn small ghost" data-del="${id}" title="Supprimer">🗑</button></span>`,
          ),
        );
        grid.appendChild(t);
      }
      if (ids.length > montrees) {
        const plus = el('button', 'btn small', `Voir plus (${ids.length - montrees})`);
        plus.dataset.more = '1';
        grid.appendChild(plus);
      }
    };
    const majSel = () => {
      send.disabled = !coches.size;
      nsel.textContent = coches.size ? `${coches.size} carte(s) cochée(s)` : 'Aucune carte cochée';
    };
    q.oninput = () => {
      montrees = PAGE;
      dessiner();
    };
    grid.addEventListener('change', (ev) => {
      const i = ev.target as HTMLInputElement;
      if (i.type !== 'checkbox') return;
      i.checked ? coches.add(Number(i.value)) : coches.delete(Number(i.value));
      majSel();
    });
    grid.addEventListener('click', async (ev) => {
      const b = (ev.target as HTMLElement).closest('button') as HTMLButtonElement | null;
      if (!b) return;
      ev.preventDefault(); // un bouton dans un <label> cocherait la case
      if (b.dataset.more) {
        montrees += PAGE;
        dessiner();
      } else if (b.dataset.edit) {
        m.close();
        this.corriger(Number(b.dataset.edit), () => this.banque(q.value, Math.ceil(montrees / PAGE)));
      } else if (b.dataset.del) {
        const id = Number(b.dataset.del);
        const ok = await confirmBox('Supprimer cette carte pour de bon ? Elle disparaît aussi des boîtes des élèves qui l’ont reçue.', 'Supprimer');
        if (!ok) return;
        try {
          await e.supprimerCarte(id);
          coches.delete(id);
          majSel();
          dessiner();
          toast('🗑 Carte supprimée');
        } catch (err) {
          toast('⚠️ ' + messageErreur(err));
        }
      }
    });
    send.onclick = async () => {
      const ids = [...e.cartes.keys()].filter((id) => coches.has(id)).sort((a, b) => a - b);
      m.close();
      const choix = await this.choisirCible('Révisions', ids.length);
      if (!choix) return;
      try {
        await e.envoyerPaquet(choix.titre, ids, choix.cible);
        toast(`✉ ${ids.length} carte(s) envoyée(s) !`);
        this.render();
      } catch (err) {
        toast('⚠️ ' + messageErreur(err));
      }
    };
    dessiner();
    majSel();
  }

  /** Corrige une carte de l'établissement dans l'éditeur. */
  private corriger(id: number, ensuite: () => void) {
    const c: CardContent | null = this.espace.contenu(id);
    if (!c) return;
    this.masquer();
    this.editor.open({
      content: c,
      authorLabel: this.espace.compte.prenom,
      saveLabel: '✓ Enregistrer',
      newContent: () => c,
      onSave: async (saved, card) => {
        try {
          await this.espace.modifierCarte(id, { front: saved.front, back: saved.back, tags: saved.tags });
          toast('✓ Carte corrigée, chez les élèves aussi');
          this.envol(card);
        } catch (e) {
          toast('⚠️ ' + messageErreur(e));
          card.dispose(this.game.physics);
        }
        this.render();
        ensuite();
      },
      onCancel: () => {
        this.render();
        ensuite();
      },
    });
  }
}
