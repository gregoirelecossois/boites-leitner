import '@fontsource/andika/latin-400.css';
import '@fontsource/andika/latin-700.css';
import '@fontsource/nunito/latin-400.css';
import '@fontsource/nunito/latin-600.css';
import '@fontsource/nunito/latin-700.css';
import '@fontsource/nunito/latin-800.css';
import './styles.css';
import { repo } from './data/repo';
import type { User } from './data/types';
import { sfx } from './engine/audio';
import { Editor } from './engine/editor';
import { Game } from './engine/game';
import { avatar, el, esc, root } from './ui/dom';
import { StudentUi } from './ui/student';
import { TeacherUi } from './ui/teacher';

let game: Game;
let editor: Editor;
let current: { unmount(): void } | null = null;
let teacherUi: TeacherUi | null = null;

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
  if (step === 'role') {
    card.innerHTML = `
      <h1><span>🌸</span> Ma boîte à savoirs</h1>
      <p class="sub">Révise tranquillement, une carte après l’autre.</p>
      <div class="role-grid">
        <button class="role" data-r="student"><span class="emo">🎒</span>Je suis élève<small>J’ouvre ma boîte</small></button>
        <button class="role" data-r="teacher"><span class="emo">🍵</span>Je suis enseignant·e<small>Progrès, cartes, import</small></button>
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
    if (r === 'student') startScreen('class');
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

function openStudent(u: User, readOnly = false) {
  clearUi();
  game.loadOwner(u, { readOnly });
  const ui = new StudentUi(game, editor, u, {
    readOnly,
    onExit: () => (readOnly && teacherUi ? backToTeacher() : startScreen('role')),
  });
  ui.mount();
  current = ui;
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

async function boot() {
  await repo.load();
  const canvas = document.getElementById('scene') as HTMLCanvasElement;
  game = await Game.create(canvas);
  editor = new Editor(game);
  (window as any).__game = game;
  startScreen('role');
  document.getElementById('loading')?.classList.add('gone');
  setTimeout(() => document.getElementById('loading')?.remove(), 800);
}

boot().catch((e) => {
  console.error(e);
  const l = document.getElementById('loading');
  if (l) l.innerHTML = `<p>Oups, la boîte n’a pas pu s’ouvrir 🥲<br><small>${esc(String(e?.message ?? e))}</small></p>`;
});
