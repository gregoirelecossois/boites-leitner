// Tableau de bord enseignant : progrès des élèves, création et import de cartes.
import * as THREE from 'three';
import { ACQUIS, COMPARTMENTS } from '../config';
import { DAY, isDue, startOfDay } from '../data/leitner';
import { IMPORT_TEMPLATE_CSV, parseImport, rowsToFaces } from '../data/importer';
import { makeContent, repo } from '../data/repo';
import { faceSummary, type CardContent, type ClassRoom, type User } from '../data/types';
import { sfx } from '../engine/audio';
import { newCardContent, type Editor } from '../engine/editor';
import { faceThumb } from '../engine/faceRenderer';
import type { Game } from '../engine/game';
import { avatar, confirmBox, download, el, esc, modal, relTime, root, toast } from './dom';
import { openSettings } from './settings';

export class TeacherUi {
  private dash: HTMLElement | null = null;
  private classId: string | null = null;

  constructor(
    private game: Game,
    private editor: Editor,
    private teacher: User,
    private actions: {
      onExit: () => void;
      viewStudent: (u: User) => void;
      /** sa propre boîte, pour réviser comme un élève */
      maBoite: () => void;
    },
  ) {
    const mine = this.classes();
    this.classId = mine[0]?.id ?? null;
  }

  private classes(): ClassRoom[] {
    return [...repo.classes.values()].filter((c) => c.teacherId === this.teacher.id).sort((a, b) => a.name.localeCompare(b.name));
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
    const classes = this.classes();
    const cls = classes.find((c) => c.id === this.classId) ?? classes[0];
    this.classId = cls?.id ?? null;
    d.innerHTML = `
      <div class="dash-inner">
        <div class="dash-head">
          <h1>Bonjour ${esc(this.teacher.name)} 🌸</h1>
          <div class="row">
            <button class="btn primary" data-a="create">✎ Créer une carte</button>
            <button class="btn" data-a="import">⇪ Importer des cartes</button>
            <button class="btn ghost" data-a="backup">💾 Sauvegarde</button>
            <button class="btn ghost" data-a="mabox" title="Ta boîte à toi, pour réviser comme un élève">🎒 Ma boîte</button>
            <button class="icon-btn" data-a="settings" title="Réglages">⚙️</button>
            <button class="icon-btn" data-a="exit" title="Quitter">🚪</button>
          </div>
        </div>
        <div class="tabs">
          ${classes.map((c) => `<button class="tab ${c.id === this.classId ? 'on' : ''}" data-class="${c.id}">${esc(c.name)}</button>`).join('')}
          <button class="tab" data-a="newclass">＋ Nouvelle classe</button>
        </div>
        ${cls ? this.classHtml(cls) : '<div class="panel">Crée ta première classe pour commencer 🌱</div>'}
      </div>`;
    root().appendChild(d);
    d.addEventListener('click', (e) => this.onClick(e));
    if (cls) this.fillThumbs(cls);
    this.bindRule();
  }

  private studentStats(u: User) {
    const states = repo.statesOf(u.id);
    const reviews = repo.reviewsOf(u.id);
    const dist = COMPARTMENTS.map((_, i) => states.filter((s) => s.box === i).length);
    const now = Date.now();
    const due = states.filter((s) => isDue(s, now)).length;
    const today = startOfDay(now);
    const days = Array.from({ length: 7 }, (_, k) => reviews.filter((r) => r.at >= today - (6 - k) * DAY && r.at < today - (5 - k) * DAY).length);
    const recent = reviews.filter((r) => r.at > now - 14 * DAY);
    const rate = recent.length ? Math.round((recent.filter((r) => r.ok).length / recent.length) * 100) : null;
    const last = reviews.length ? reviews[reviews.length - 1].at : undefined;
    return { states, dist, due, days, rate, last, total: states.length, acquired: dist[ACQUIS] };
  }

  private classHtml(cls: ClassRoom) {
    const students = repo.studentsOf(cls.id);
    const stats = students.map((s) => ({ u: s, st: this.studentStats(s) }));
    const totalReviews7 = stats.reduce((a, s) => a + s.st.days.reduce((x, y) => x + y, 0), 0);
    const active = stats.filter((s) => s.st.last && s.st.last > Date.now() - 7 * DAY).length;
    const rates = stats.map((s) => s.st.rate).filter((r): r is number => r !== null);
    const avgRate = rates.length ? Math.round(rates.reduce((a, b) => a + b, 0) / rates.length) : null;
    const assigns = [...repo.assignments.values()].filter((a) => a.classId === cls.id || a.studentIds?.some((id) => students.some((s) => s.id === id)));
    const maxDay = Math.max(1, ...stats.flatMap((s) => s.st.days));
    return `
      <div class="kpis">
        <div class="kpi"><b>${students.length}</b><small>élèves</small></div>
        <div class="kpi"><b>${active}</b><small>actifs cette semaine</small></div>
        <div class="kpi"><b>${totalReviews7}</b><small>révisions sur 7 jours</small></div>
        <div class="kpi"><b>${avgRate ?? '–'}${avgRate !== null ? ' %' : ''}</b><small>réussite moyenne (14 j)</small></div>
      </div>
      <div class="panel">
        <h2>Progrès des élèves
          <span class="legend">${COMPARTMENTS.map((c) => `<span><i style="background:${c.color}"></i>${c.label === '✿' ? 'Acquis' : 'Boîte ' + c.label}</span>`).join('')}</span>
        </h2>
        ${
          students.length
            ? `<div style="overflow-x:auto"><table class="students">
          <thead><tr><th>Élève</th><th>Répartition des cartes</th><th class="hide-sm">À revoir</th><th class="hide-sm">7 derniers jours</th><th>Réussite</th><th class="hide-sm">Activité</th><th></th></tr></thead>
          <tbody>${stats
            .map(
              ({ u, st }) => `<tr>
            <td><div class="namecell">${avatar(u.name, u.color, 34)}${esc(u.name)}</div></td>
            <td><div class="dist" title="${st.dist.map((n, i) => `${COMPARTMENTS[i].label}: ${n}`).join(' · ')}">${st.dist
              .map((n, i) => (n ? `<i style="width:${(n / Math.max(1, st.total)) * 100}%;background:${COMPARTMENTS[i].color}"></i>` : ''))
              .join('')}</div><span class="muted">${st.total} cartes · ✿ ${st.acquired} acquises</span></td>
            <td class="hide-sm"><b>${st.due}</b></td>
            <td class="hide-sm"><div class="spark">${st.days.map((n) => `<i style="height:${(n / maxDay) * 100}%" title="${n} révisions"></i>`).join('')}</div></td>
            <td><span class="pct" style="color:${st.rate === null ? 'inherit' : st.rate >= 70 ? '#4a9a5d' : st.rate >= 45 ? '#c98a2a' : '#d0587a'}">${st.rate === null ? '–' : st.rate + ' %'}</span></td>
            <td class="hide-sm muted">${relTime(st.last)}</td>
            <td><button class="btn small ghost" data-detail="${u.id}">Détails</button> <button class="btn small" data-view="${u.id}">👀 Boîte</button></td>
          </tr>`,
            )
            .join('')}</tbody></table></div>`
            : '<p class="muted">Pas encore d’élèves dans cette classe.</p>'
        }
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <button class="btn small" data-a="addstudents">＋ Ajouter des élèves</button>
          <label class="muted" style="display:flex;align-items:center;gap:8px">Règle en cas d’erreur :
            <select data-rule>
              <option value="reset" ${cls.errorRule === 'reset' ? 'selected' : ''}>retour en boîte 1 (classique)</option>
              <option value="back" ${cls.errorRule === 'back' ? 'selected' : ''}>recule d’une boîte (plus doux)</option>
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
          assigns.length
            ? `<div class="cardlist">${assigns
                .sort((a, b) => b.createdAt - a.createdAt)
                .map(
                  (a) => `<div class="cardrow" style="grid-template-columns:1fr auto auto">
              <div><b>${esc(a.title)}</b><br><span class="muted">${a.contentIds.length} carte${a.contentIds.length > 1 ? 's' : ''} · ${
                a.classId ? 'toute la classe' : `${a.studentIds?.length} élève(s)`
              } · ${new Date(a.createdAt).toLocaleDateString('fr-FR')}</span></div>
              <button class="btn small ghost" data-assign="${a.id}">Voir</button>
              <button class="btn small ghost" data-delassign="${a.id}" title="Ne plus distribuer">🗑</button>
            </div>`,
                )
                .join('')}</div>`
            : '<p class="muted">Aucune carte envoyée pour l’instant.</p>'
        }
      </div>`;
  }

  private fillThumbs(cls: ClassRoom) {
    const box = this.dash?.querySelector('[data-hard]');
    if (!box) return;
    const ids = new Set(repo.studentsOf(cls.id).map((s) => s.id));
    const agg = new Map<string, { ok: number; ko: number }>();
    for (const r of repo.reviews.values()) {
      if (!ids.has(r.ownerId)) continue;
      const a = agg.get(r.contentId) ?? { ok: 0, ko: 0 };
      r.ok ? a.ok++ : a.ko++;
      agg.set(r.contentId, a);
    }
    const hard = [...agg.entries()]
      .filter(([id, a]) => repo.contents.has(id) && a.ko > 0)
      .sort((a, b) => b[1].ko / (b[1].ok + b[1].ko) - a[1].ko / (a[1].ok + a[1].ko))
      .slice(0, 6);
    if (!hard.length) {
      box.innerHTML = '<p class="muted">Pas encore assez de révisions.</p>';
      return;
    }
    for (const [id, a] of hard) {
      const c = repo.contents.get(id)!;
      const t = el('div', 'thumb');
      t.appendChild(faceThumb(c.front, 'front', 150));
      t.appendChild(el('span', '', `${Math.round((a.ko / (a.ok + a.ko)) * 100)} % d’erreurs (${a.ok + a.ko} essais)`));
      box.appendChild(t);
    }
  }

  private async onClick(e: Event) {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) return;
    sfx.unlock();
    sfx.select();
    const a = b.dataset.a;
    if (b.dataset.class) {
      this.classId = b.dataset.class;
      this.render();
    } else if (a === 'create') this.createCard();
    else if (a === 'import') this.openImport();
    else if (a === 'backup') this.openBackup();
    else if (a === 'settings') openSettings();
    else if (a === 'exit') this.actions.onExit();
    else if (a === 'mabox') this.actions.maBoite();
    else if (a === 'newclass') this.newClass();
    else if (a === 'addstudents') this.addStudents();
    else if (b.dataset.view) this.actions.viewStudent(repo.users.get(b.dataset.view)!);
    else if (b.dataset.detail) this.studentDetail(repo.users.get(b.dataset.detail)!);
    else if (b.dataset.assign) this.assignmentDetail(b.dataset.assign);
    else if (b.dataset.delassign) {
      if (await confirmBox('Ne plus distribuer ces cartes aux nouveaux élèves ? (les élèves gardent celles déjà reçues)', 'Oui')) {
        repo.del('assign', b.dataset.delassign);
        this.render();
      }
    }
  }

  // ---------- Classe / élèves ----------
  private newClass() {
    const m = modal(`<h2>Nouvelle classe</h2>
      <label class="field">Nom de la classe <input type="text" placeholder="ex. 5e Glycines" data-name></label>
      <div class="actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-ok>Créer</button></div>`);
    const inp = m.box.querySelector<HTMLInputElement>('[data-name]')!;
    inp.focus();
    m.box.querySelector('[data-ok]')!.addEventListener('click', () => {
      const n = inp.value.trim();
      if (!n) return;
      const c = repo.createClass(n, this.teacher.id);
      this.classId = c.id;
      m.close();
      this.render();
    });
  }

  private addStudents() {
    if (!this.classId) return;
    const m = modal(`<h2>Ajouter des élèves</h2>
      <p class="muted">Un prénom par ligne (tu peux coller une colonne de tableur).</p>
      <textarea rows="7" style="width:100%" data-names placeholder="Lina&#10;Tom&#10;Yanis"></textarea>
      <div class="actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-ok>Ajouter</button></div>`);
    m.box.querySelector('[data-ok]')!.addEventListener('click', () => {
      const names = m.box.querySelector<HTMLTextAreaElement>('[data-names]')!.value.split(/\r?\n/).map((s) => s.split('\t')[0].trim()).filter(Boolean);
      for (const n of names) repo.createUser(n, 'student', this.classId!);
      m.close();
      toast(`🌱 ${names.length} élève(s) ajouté(s)`);
      this.render();
    });
    this.dash?.querySelector<HTMLSelectElement>('[data-rule]');
  }

  private studentDetail(u: User) {
    const states = repo.statesOf(u.id).sort((a, b) => a.box - b.box || a.order - b.order);
    const m = modal(`<h2>${avatar(u.name, u.color, 34)} ${esc(u.name)}</h2>
      <div class="cardlist" data-list></div>
      <div class="actions"><button class="btn ghost" data-del>Retirer l’élève</button><button class="btn primary" data-close>Fermer</button></div>`);
    const list = m.box.querySelector('[data-list]')!;
    if (!states.length) list.innerHTML = '<p class="muted">Aucune carte.</p>';
    for (const s of states) {
      const c = repo.contents.get(s.contentId);
      if (!c) continue;
      const row = el('div', 'cardrow');
      row.appendChild(faceThumb(c.front, 'front', 110));
      const comp = COMPARTMENTS[s.box];
      row.appendChild(
        el(
          'div',
          '',
          `<b>${esc(faceSummary(c.front))}</b><br><span class="muted">→ ${esc(faceSummary(c.back))}</span><br>
          <span class="muted">✓ ${s.ok} · ✗ ${s.ko} · vue ${relTime(s.lastAt)}${c.authorRole === 'student' ? ' · ✎ créée par l’élève' : ''}</span>`,
        ),
      );
      row.appendChild(el('span', 'chip', `${comp.label === '✿' ? 'Acquis' : 'Boîte ' + comp.label}`)).setAttribute('style', `background:${comp.color}`);
      list.appendChild(row);
    }
    m.box.querySelector('[data-del]')!.addEventListener('click', async () => {
      if (!(await confirmBox(`Retirer ${u.name} et toutes ses cartes ?`, 'Retirer'))) return;
      for (const s of repo.statesOf(u.id)) repo.del('state', s.id);
      for (const r of repo.reviewsOf(u.id)) repo.del('review', r.id);
      repo.del('user', u.id);
      m.close();
      this.render();
    });
  }

  private assignmentDetail(id: string) {
    const a = repo.assignments.get(id);
    if (!a) return;
    const m = modal(`<h2>${esc(a.title)}</h2><div class="thumbs" data-t></div><div class="actions"><button class="btn primary" data-close>Fermer</button></div>`);
    const t = m.box.querySelector('[data-t]')!;
    for (const cid of a.contentIds) {
      const c = repo.contents.get(cid);
      if (!c) continue;
      const th = el('div', 'thumb');
      th.appendChild(faceThumb(c.front, 'front', 130));
      th.appendChild(faceThumb(c.back, 'back', 130));
      t.appendChild(th);
    }
  }

  // ---------- Distribution ----------
  private chooseTarget(title: string, count: number, onOk: (title: string, target: { classId?: string; studentIds?: string[] }) => void) {
    const classes = this.classes();
    const m = modal(`<h2>À qui envoyer ${count > 1 ? `ces ${count} cartes` : 'cette carte'} ?</h2>
      <label class="field">Titre (thème, chapitre…) <input type="text" data-title value="${esc(title)}"></label>
      <label class="field">Classe <select data-cls>${classes.map((c) => `<option value="${c.id}" ${c.id === this.classId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
      <label class="field"><span><input type="radio" name="tg" value="class" checked> Toute la classe</span>
      <span><input type="radio" name="tg" value="some"> Seulement certains élèves :</span></label>
      <div class="checks" data-students></div>
      <div class="actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-ok>✉ Envoyer</button></div>`);
    const sel = m.box.querySelector<HTMLSelectElement>('[data-cls]')!;
    const fill = () => {
      m.box.querySelector('[data-students]')!.innerHTML = repo
        .studentsOf(sel.value)
        .map((s) => `<label><input type="checkbox" value="${s.id}"> ${esc(s.name)}</label>`)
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
      const ids = [...m.box.querySelectorAll<HTMLInputElement>('[data-students] input:checked')].map((i) => i.value);
      if (some && !ids.length) {
        toast('Coche au moins un élève');
        return;
      }
      m.close();
      onOk(t, some ? { studentIds: ids } : { classId: sel.value });
    });
  }

  private createCard() {
    if (!this.classes().length) {
      toast('Crée d’abord une classe 🌱');
      return;
    }
    this.dash?.classList.add('hidden-for-editor');
    if (this.dash) this.dash.style.display = 'none';
    this.editor.open({
      authorLabel: this.teacher.name,
      saveLabel: '✉ Envoyer aux élèves',
      newContent: () => newCardContent(this.teacher.id, 'teacher'),
      onSave: (content, card) => {
        // la carte attend dans un coin le temps de choisir les destinataires
        card.mode = 'edit';
        this.chooseTargetFor([content], () => {
          card.tweenTo(card.group.position.clone().add(new THREE.Vector3(0, 3, -2)), card.group.quaternion.clone(), 0.9, 0, () => card.dispose(this.game.physics));
          this.game.sparkles.burst(card.group.position.clone(), '#f6b3c2', 30);
          sfx.success();
          this.render();
        }, () => {
          card.dispose(this.game.physics);
          this.render();
        });
      },
      onCancel: () => this.render(),
    });
  }

  private chooseTargetFor(contents: CardContent[], done: () => void, cancel: () => void) {
    let sent = false;
    this.chooseTarget('Nouvelle carte', contents.length, (title, target) => {
      sent = true;
      for (const c of contents) repo.put('content', c);
      repo.assign(this.teacher, title, contents.map((c) => c.id), target);
      toast(`✉ ${contents.length} carte(s) envoyée(s) ! Les élèves les recevront à leur prochaine visite.`);
      done();
    });
    // si la fenêtre est fermée sans envoyer
    const obs = new MutationObserver(() => {
      if (!document.querySelector('.modal-wrap')) {
        obs.disconnect();
        if (!sent) cancel();
      }
    });
    obs.observe(root(), { childList: true });
  }

  // ---------- Import ----------
  private openImport() {
    importDialog((faces) => {
      const contents = faces.map((f) => {
        const c = makeContent(f.front, f.back, this.teacher);
        c.tags = f.tags;
        return c;
      });
      this.chooseTargetFor(contents, () => this.render(), () => {});
    });
  }

  private openBackup() {
    const m = modal(`<h2>💾 Sauvegarde</h2>
      <p>Les données sont pour l’instant enregistrées <b>dans ce navigateur</b>. Exporte une sauvegarde pour les garder ou les transférer sur un autre appareil.</p>
      <div class="actions" style="justify-content:flex-start">
        <button class="btn" data-exp>⬇ Exporter (.json)</button>
        <button class="btn" data-imp>⬆ Restaurer une sauvegarde</button>
        <button class="btn ghost" data-reset>↺ Revenir aux données de démo</button>
      </div>
      <div class="actions"><button class="btn primary" data-close>Fermer</button></div>`);
    m.box.querySelector('[data-exp]')!.addEventListener('click', async () => download(`boite-leitner-${new Date().toISOString().slice(0, 10)}.json`, await repo.exportJson()));
    m.box.querySelector('[data-imp]')!.addEventListener('click', () => {
      const i = document.createElement('input');
      i.type = 'file';
      i.accept = '.json,application/json';
      i.onchange = async () => {
        const f = i.files?.[0];
        if (!f) return;
        try {
          await repo.importBackup(await f.text());
          toast('✓ Sauvegarde restaurée');
          m.close();
          this.render();
        } catch (err) {
          toast(String((err as Error).message));
        }
      };
      i.click();
    });
    m.box.querySelector('[data-reset]')!.addEventListener('click', async () => {
      if (!(await confirmBox('Effacer toutes les données de ce navigateur et revenir à la démo ?', 'Effacer'))) return;
      await repo.resetAll();
      location.reload();
    });
  }

  /** La règle d'erreur de la classe. */
  bindRule() {
    this.dash?.querySelector<HTMLSelectElement>('[data-rule]')?.addEventListener('change', (e) => {
      const cls = this.classId ? repo.classes.get(this.classId) : null;
      if (!cls) return;
      cls.errorRule = (e.target as HTMLSelectElement).value as 'reset' | 'back';
      repo.put('class', cls);
      toast('✓ Règle enregistrée');
    });
  }
}

export type ImportedFaces = Awaited<ReturnType<typeof rowsToFaces>>;

/** Fenêtre d'import (tableau collé, CSV, Quizlet/Anki, JSON) ; `onReady` reçoit les faces prêtes. */
export function importDialog(onReady: (faces: ImportedFaces) => void) {
  const m = modal(`<h2>⇪ Importer des cartes</h2>
    <div class="import-format">
      <b>Le plus simple :</b> un tableau à 2 colonnes <code>recto</code> | <code>verso</code>.<br>
      • Copie les deux colonnes depuis <b>Excel, LibreOffice ou Google Sheets</b> et colle-les ci-dessous ;<br>
      • ou dépose un fichier <b>.csv</b> (séparateur <code>;</code> ou <code>,</code>), un export <b>Quizlet / Anki</b> (texte tabulé), ou un <b>.json</b>.<br>
      Colonnes facultatives : <code>image_recto</code>, <code>image_verso</code> (adresse web d’une image), <code>tags</code>.
      <button class="link" data-tpl>Télécharger un modèle CSV</button>
    </div>
    <div class="dropzone" data-drop style="margin-top:12px">📄 Dépose ton fichier ici ou <button class="link" data-pick>choisis-le</button></div>
    <label class="field">…ou colle ton tableau :
      <textarea rows="6" data-text placeholder="7 × 8 = ?&#9;56&#10;Capitale de l’Italie ?&#9;Rome"></textarea></label>
    <div data-preview class="muted"></div>
    <div class="actions"><button class="btn ghost" data-close>Annuler</button><button class="btn primary" data-ok disabled>Continuer</button></div>`);
  const ta = m.box.querySelector<HTMLTextAreaElement>('[data-text]')!;
  const prev = m.box.querySelector<HTMLElement>('[data-preview]')!;
  const ok = m.box.querySelector<HTMLButtonElement>('[data-ok]')!;
  let rows: ReturnType<typeof parseImport> = [];
  const update = () => {
    try {
      rows = parseImport(ta.value);
    } catch {
      rows = [];
    }
    ok.disabled = !rows.length;
    prev.innerHTML = rows.length ? `<b>${rows.length} carte(s) détectée(s)</b><div class="thumbs" style="margin-top:8px" data-th></div>` : ta.value.trim() ? 'Aucune carte reconnue.' : '';
    const th = prev.querySelector('[data-th]');
    if (th)
      rows.slice(0, 6).forEach((r) => {
        const t = el('div', 'thumb');
        t.appendChild(faceThumb({ bg: '#fffaf2', els: [{ kind: 'text', id: 'p', text: r.front, x: 0.5, y: 0.32, size: 0, color: '#4a3a4f' }] }, 'front', 120));
        t.appendChild(el('span', '', esc(r.back.slice(0, 24))));
        th.appendChild(t);
      });
  };
  ta.oninput = update;
  const readFile = async (f: File) => {
    ta.value = await f.text();
    update();
  };
  const dz = m.box.querySelector<HTMLElement>('[data-drop]')!;
  dz.ondragover = (e) => {
    e.preventDefault();
    dz.classList.add('over');
  };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (f) readFile(f);
  };
  m.box.querySelector('[data-pick]')!.addEventListener('click', () => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = '.csv,.tsv,.txt,.json,text/*';
    i.onchange = () => i.files?.[0] && readFile(i.files[0]);
    i.click();
  });
  m.box.querySelector('[data-tpl]')!.addEventListener('click', () => download('modele-cartes.csv', '﻿' + IMPORT_TEMPLATE_CSV, 'text/csv'));
  ok.addEventListener('click', async () => {
    ok.disabled = true;
    ok.textContent = 'Préparation…';
    const faces = await rowsToFaces(rows);
    m.close();
    onReady(faces);
  });
}
