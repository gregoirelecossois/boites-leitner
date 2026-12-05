import '@fontsource/andika/latin-400.css';
import '@fontsource/andika/latin-700.css';
import '@fontsource/opendyslexic/latin-400.css';
import '@fontsource/opendyslexic/latin-700.css';
import '@fontsource/nunito/latin-400.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import './styles.css';
import {
  compteConnecte,
  comptesDisponibles,
  deconnecter,
  ErreurApi,
  nettoyerPoste,
  ouvrirBoite,
  ouvrirConnexion,
  type BoiteEnLigne,
  type EtatEnvoi,
} from './data/online';
import { EspaceProf } from './data/onlineProf';
import { repo } from './data/repo';
import type { User } from './data/types';
import type { CardObject } from './engine/cardObject';
import { sfx } from './engine/audio';
import { Editor } from './engine/editor';
import { Game } from './engine/game';
import { avatar, el, esc, root, toast } from './ui/dom';
import { StudentUi } from './ui/student';
import { TeacherUi } from './ui/teacher';
import { TeacherOnlineUi } from './ui/teacherOnline';

let game: Game;
let editor: Editor;
let current: { unmount(): void } | null = null;
let teacherUi: TeacherUi | TeacherOnlineUi | null = null;
/** la boîte en ligne du compte connecté, si elle a pu s'ouvrir */
let enLigne: BoiteEnLigne | null = null;
/** l'espace en ligne du compte enseignant connecté, s'il a pu s'ouvrir */
let espace: EspaceProf | null = null;
/** message à afficher sur l'écran d'accueil (boîte en ligne impossible à ouvrir) */
let erreurAccueil = '';

// « Mode libre » choisi alors qu'un compte est connecté : pour cet onglet seulement.
const MODE_LOCAL = 'leitner_local';
function modeLocalChoisi() {
  try {
    return sessionStorage.getItem(MODE_LOCAL) === '1';
  } catch {
    return false;
  }
}
function changerDeMode(local: boolean) {
  try {
    if (local) sessionStorage.setItem(MODE_LOCAL, '1');
    else sessionStorage.removeItem(MODE_LOCAL);
  } catch {
    /* rien */
  }
  location.reload();
}

function clearUi() {
  current?.unmount();
  current = null;
  root().querySelectorAll('.start, .modal-wrap, .zoom-bar, .zoom-meta, .zoom-close').forEach((n) => n.remove());
}

function startScreen(step: 'role' | 'class' | 'teacher' = 'role', classId?: string) {
  clearUi();
  const wrap = el('div', 'start');
  const card = el('div', 'start-card');
  wrap.appendChild(card);
  const err = erreurAccueil ? `<p class="err">${esc(erreurAccueil)}</p>` : '';
  const compte = comptesDisponibles() ? compteConnecte() : null;
  if (step === 'role' && espace) {
    // enseignant connecté à l'atelier
    card.innerHTML = `
      <h1><span>🌸</span> Bonjour ${esc(espace.compte.prenom)}</h1>
      <p class="sub">Vos classes de l’atelier vous attendent.</p>
      <div class="role-grid trois">
        <button class="role" data-r="prof"><span class="emo">🍵</span>Mon espace enseignant<small>Suivi, cartes, envois</small></button>
        <button class="role" data-r="mabox"><span class="emo">🎒</span>Ma boîte perso<small>Pour réviser de mon côté</small></button>
        <button class="role" data-r="logout"><span class="emo">👋</span>Se déconnecter<small>Pour changer de compte</small></button>
      </div>
      <button class="link" data-r="local">Utiliser sans compte, sur ce poste (mode libre)</button>`;
  } else if (step === 'role' && enLigne) {
    // connecté à l'atelier : sa boîte, ou changer d'élève
    const u = enLigne.user;
    card.innerHTML = `
      <h1><span>🌸</span> Bonjour ${esc(u.name)}</h1>
      <p class="sub">${enLigne.classe.name ? `Classe ${esc(enLigne.classe.name)} · ` : ''}ta boîte t’attend.</p>
      <div class="role-grid">
        <button class="role" data-r="box"><span class="emo">🎒</span>Ouvrir ma boîte<small>Sur ce poste ou un autre</small></button>
        <button class="role" data-r="logout"><span class="emo">👋</span>Se déconnecter<small>Pour changer d’élève</small></button>
      </div>
      <button class="link" data-r="local">Utiliser sans compte, sur ce poste (mode libre)</button>`;
  } else if (step === 'role') {
    // sans compte (page ouverte en file://, ou « mode libre » choisi) : tout reste sur ce poste
    const local = !comptesDisponibles() || modeLocalChoisi();
    const enLigneBtn = compte
      ? `<button class="role" data-r="online"><span class="emo">${compte.role === 'prof' ? '🍵' : '🎒'}</span>${
          compte.role === 'prof' ? 'Mon espace en ligne' : 'Ma boîte en ligne'
        }<small>${esc(compte.prenom)}, avec ton compte</small></button>`
      : '';
    card.innerHTML = `
      <h1><span>🌸</span> Ma boîte à savoirs</h1>
      <p class="sub">Révise tranquillement, une carte après l’autre.</p>
      ${err}
      <div class="role-grid">
        ${
          compte
            ? enLigneBtn +
              '<button class="role" data-r="teacher"><span class="emo">🍵</span>Enseignant·e, sur ce poste<small>Démo locale, sans serveur</small></button>'
            : !local
              ? `<button class="role" data-r="login"><span class="emo">🎒</span>Je suis élève<small>Avec mes identifiants de l’atelier</small></button>
                 <button class="role" data-r="login"><span class="emo">🍵</span>Je suis enseignant·e<small>Avec mon compte de l’atelier</small></button>`
              : `<button class="role" data-r="student"><span class="emo">🎒</span>Je suis élève<small>J’ouvre ma boîte</small></button>
                 <button class="role" data-r="teacher"><span class="emo">🍵</span>Je suis enseignant·e<small>Progrès, cartes, import</small></button>`
        }
      </div>
      <button class="link" data-r="free">Utiliser sans classe (mode libre)</button>`;
  } else if (step === 'class') {
    const classes = [...repo.classes.values()].sort((a, b) => a.name.localeCompare(b.name));
    const cid = classId ?? classes[0]?.id;
    const students = cid ? repo.studentsOf(cid) : [];
    card.innerHTML = `
      <h1>Qui es-tu ?</h1>
      <div class="class-tabs">${classes.map((c) => `<button class="tab ${c.id === cid ? 'on' : ''}" data-c="${c.id}">${esc(c.name)}</button>`).join('')}</div>
      <div class="people">${students.map((s) => `<button class="person" data-u="${s.id}">${avatar(s.name, s.color, 48)}${esc(s.name)}</button>`).join('') || '<p class="muted">Aucun élève dans cette classe.</p>'}</div>
      <button class="link" data-r="back">← Retour</button>`;
  } else {
    const teachers = repo.teachers();
    card.innerHTML = `
      <h1>Bonjour 🍵</h1>
      <div class="people">${teachers.map((t) => `<button class="person" data-t="${t.id}">${avatar(t.name, t.color, 48)}${esc(t.name)}</button>`).join('')}
        <button class="person" data-r="newteacher"><span class="avatar" style="background:#fff">＋</span>Nouveau compte</button></div>
      <button class="link" data-r="back">← Retour</button>`;
  }
  wrap.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null;
    if (!b) return;
    sfx.unlock();
    sfx.select();
    const r = b.dataset.r;
    if (r === 'box') openOnline();
    else if (r === 'prof') openTeacherOnline();
    else if (r === 'mabox') void openBoitePerso(b);
    else if (r === 'logout') {
      b.disabled = true;
      void deconnecter().finally(() => changerDeMode(false));
    } else if (r === 'local') changerDeMode(true);
    else if (r === 'online') changerDeMode(false);
    else if (r === 'login') ouvrirConnexion(); // la connexion réussie recharge la page
    else if (r === 'student') startScreen('class');
    else if (r === 'teacher') startScreen('teacher');
    else if (r === 'back') startScreen('role');
    else if (r === 'free') {
      const me = [...repo.users.values()].find((u) => u.role === 'student' && !u.classId) ?? repo.createUser('Moi', 'student');
      openStudent(me);
    } else if (r === 'newteacher') {
      const name = prompt('Ton nom (ex. M. Dupont) :')?.trim();
      if (name) {
        const t = repo.createUser(name, 'teacher');
        repo.createClass('Ma classe', t.id);
        openTeacher(t);
      }
    } else if (b.dataset.c) startScreen('class', b.dataset.c);
    else if (b.dataset.u) openStudent(repo.users.get(b.dataset.u)!);
    else if (b.dataset.t) openTeacher(repo.users.get(b.dataset.t)!);
  });
  root().appendChild(wrap);
  // la boîte de démo en arrière-plan
  game.loadOwner({ id: '__none__', name: '', role: 'student', color: '#fff' }, { readOnly: true });
}

function openStudent(u: User, readOnly = false, retirer?: (c: CardObject) => Promise<void>, perso = false) {
  clearUi();
  game.loadOwner(u, { readOnly });
  const ui = new StudentUi(game, editor, u, {
    readOnly,
    retirer,
    // la boîte perso de l'enseignant (mode local) ramène à son tableau de bord
    exitTitle: perso ? 'Retour à mon tableau de bord' : undefined,
    onExit: () => ((readOnly || perso) && teacherUi ? backToTeacher() : startScreen('role')),
  });
  ui.mount();
  current = ui;
}

/**
 * L'enseignant connecté ouvre SA boîte, pour réviser comme un élève : elle vit sur le
 * serveur comme celle d'un élève (ses cartes n'entrent pas dans la banque de l'établissement).
 */
async function openBoitePerso(bouton?: HTMLButtonElement | null) {
  const e = espace!;
  if (bouton) bouton.disabled = true;
  let b: BoiteEnLigne;
  try {
    b = await ouvrirBoite();
  } catch (err) {
    if (bouton) bouton.disabled = false;
    toast('⚠️ Boîte impossible à ouvrir : ' + String((err as Error)?.message ?? err));
    return;
  }
  b.stockage.surErreur = (m) => toast('⚠️ ' + m);
  repo.ouvrirBoitePerso(b.stockage, b);
  if (!teacherUi) {
    // venu de l'écran d'accueil : le tableau de bord attend derrière, pour le retour
    teacherUi = new TeacherOnlineUi(game, editor, e, teacherOnlineActions(e), classeDemandee());
  }
  clearUi();
  game.loadOwner(b.user);
  const ui = new StudentUi(game, editor, b.user, {
    exitTitle: 'Retour à mon espace enseignant',
    badge: badgeEnvoi(b),
    onExit: () => {
      void repo.fermerBoitePerso().then(() => backToTeacher());
    },
  });
  ui.mount();
  current = ui;
  if (b.horsLigne) toast('📴 Pas de réseau : ta boîte s’ouvre telle qu’elle était à ta dernière visite sur ce poste.');
}

/** Pastille ☁️ : où en est l'envoi au serveur. */
function badgeEnvoi(b: BoiteEnLigne): HTMLElement {
  const n = el('button', 'icon-btn sync');
  const textes: Record<EtatEnvoi, string> = {
    ok: 'Ta boîte est enregistrée sur le serveur.',
    envoi: 'Enregistrement en cours…',
    'hors-ligne': 'Pas de réseau : tes révisions sont gardées sur ce poste, elles partiront dès le retour du réseau.',
    expire: 'Ta session a expiré : reconnecte-toi pour enregistrer tes révisions.',
  };
  const poser = (e: EtatEnvoi) => {
    n.className = 'icon-btn sync ' + e;
    n.textContent = e === 'hors-ligne' ? '📴' : '☁️';
    n.title = textes[e];
  };
  poser(b.horsLigne ? 'hors-ligne' : b.stockage.etatActuel());
  b.stockage.surEtat = poser;
  n.onclick = () => {
    const e = b.stockage.etatActuel();
    if (e === 'expire') ouvrirConnexion();
    else if (e === 'hors-ligne') void b.stockage.envoyer().then((ok) => toast(ok ? '☁️ Tout est enregistré.' : textes['hors-ligne']));
    else toast(textes[e]);
  };
  return n;
}

function openOnline() {
  const b = enLigne!;
  clearUi();
  game.loadOwner(b.user);
  const ui = new StudentUi(game, editor, b.user, {
    onExit: () => startScreen('role'),
    exitTitle: 'Quitter ma boîte',
    badge: badgeEnvoi(b),
  });
  ui.mount();
  current = ui;
  if (b.horsLigne) toast('📴 Pas de réseau : ta boîte s’ouvre telle qu’elle était à ta dernière visite sur ce poste.');
}

/** `?classe=12` : venu du tableau de bord de l'atelier, sur une classe précise. */
function classeDemandee(): number | undefined {
  const v = Number(new URLSearchParams(location.search).get('classe'));
  return Number.isInteger(v) && v > 0 ? v : undefined;
}

function openTeacherOnline() {
  const e = espace!;
  clearUi();
  game.loadOwner({ id: '__none__', name: '', role: 'student', color: '#fff' }, { readOnly: true });
  teacherUi = new TeacherOnlineUi(game, editor, e, teacherOnlineActions(e), classeDemandee());
  teacherUi.mount();
  current = teacherUi;
}

function teacherOnlineActions(e: EspaceProf): ConstructorParameters<typeof TeacherOnlineUi>[3] {
  return {
    onExit: () => {
      teacherUi = null;
      startScreen('role');
    },
    viewStudent: async (id) => {
      const b = await e.boiteEleve(id);
      repo.montrer(b);
      openStudent(b.user, true, (c) => e.supprimerCarteEleve(id, Number(c.content.id.slice(1))));
    },
    maBoite: (bouton) => openBoitePerso(bouton),
  };
}

function openTeacher(t: User) {
  clearUi();
  game.loadOwner({ id: '__none__', name: '', role: 'student', color: '#fff' }, { readOnly: true });
  teacherUi = new TeacherUi(game, editor, t, {
    onExit: () => {
      teacherUi = null;
      startScreen('role');
    },
    viewStudent: (u) => openStudent(u, true),
    maBoite: () => openStudent(t, false, undefined, true),
  });
  teacherUi.mount();
  current = teacherUi;
}

function backToTeacher() {
  const t = teacherUi;
  clearUi();
  if (!t) return startScreen('role');
  game.loadOwner({ id: '__none__', name: '', role: 'student', color: '#fff' }, { readOnly: true });
  t.mount();
  current = t;
}

/** Connecté à l'atelier (et pas en mode libre) : on ouvre sa boîte, ou l'espace enseignant. */
async function chargerEnLigne(): Promise<boolean> {
  const compte = comptesDisponibles() && !modeLocalChoisi() ? compteConnecte() : null;
  if (!compte) return false;
  if (compte.role === 'prof') {
    try {
      espace = await EspaceProf.ouvrir();
      repo.loadProf();
      return true;
    } catch (e) {
      erreurAccueil =
        e instanceof ErreurApi && e.statut === 401
          ? 'Votre session a expiré : reconnectez-vous.'
          : 'Impossible d’ouvrir l’espace enseignant : ' + String((e as Error)?.message ?? e);
      return false;
    }
  }
  try {
    const b = await ouvrirBoite();
    b.stockage.surErreur = (m) => toast('⚠️ ' + m);
    repo.loadOnline(b.stockage, b);
    enLigne = b;
    return true;
  } catch (e) {
    erreurAccueil =
      e instanceof ErreurApi && e.statut === 401
        ? 'Ta session a expiré : reconnecte-toi.'
        : String((e as Error)?.message ?? e);
    return false;
  }
}

async function boot() {
  // poste partagé : rien ne reste d'un élève qui s'est déconnecté (ici ou dans l'atelier)
  if (comptesDisponibles()) await nettoyerPoste(compteConnecte()?.id ?? null).catch(() => {});
  if (!(await chargerEnLigne())) await repo.load();
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  game = await Game.create(canvas);
  editor = new Editor(game);
  (window as any).__game = game;
  if (import.meta.env.DEV) Object.assign(window, { __repo: repo, __editor: editor });
  if (espace) openTeacherOnline();
  else if (enLigne) openOnline();
  else startScreen('role');
  document.getElementById('loading')?.classList.add('gone');
  setTimeout(() => document.getElementById('loading')?.remove(), 800);
}

boot().catch((e) => {
  console.error(e);
  const l = document.getElementById('loading');
  if (l) l.innerHTML = `<p>Oups, la boîte n’a pas pu s’ouvrir 🥲<br><small>${esc(String(e?.message ?? e))}</small></p>`;
});
