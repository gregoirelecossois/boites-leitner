// Dépôt de données en mémoire, persisté via un StorageAdapter.
import { CARD } from '../config';
import { compactContent } from './compact';
import { createStorage, type StorageAdapter } from './db';
import { fileToDataUrl } from './images';
import { clearImages, deleteImage, getImageBlob, isImageRef, listImageRefs, putImageAs, recentImageRefs } from './imageStore';
import { DAY, dueAtFor, startOfDay } from './leitner';
import {
  uid,
  type Assignment,
  type CardContent,
  type CardState,
  type ClassRoom,
  type Face,
  type Review,
  type Role,
  type User,
} from './types';

type Kind = 'user' | 'class' | 'content' | 'state' | 'review' | 'assign';

export const ASPECT = CARD.H / CARD.W;

export function textFace(text: string, bg = '#fffaf2'): Face {
  return {
    bg,
    els: text
      ? [{ kind: 'text', id: uid('t'), text, x: 0.5, y: ASPECT / 2, size: 0, color: '#4a3a4f', main: true }]
      : [],
  };
}

export function makeContent(front: Face, back: Face, author: User): CardContent {
  const now = Date.now();
  return { id: uid('c'), front, back, authorId: author.id, authorRole: author.role, createdAt: now, updatedAt: now };
}

/** Espace enseignant en ligne : le Repo ne garde rien (tout passe par l'API). */
const SANS_ENREGISTREMENT: StorageAdapter = { loadAll: async () => [], put: async () => {}, del: async () => {}, clear: async () => {} };

const AVATAR_COLORS = ['#f6b3c2', '#f8cba3', '#f3e19b', '#b8dfbf', '#b5d3ef', '#d6c3ef', '#f2c6de'];

export class Repo {
  users = new Map<string, User>();
  classes = new Map<string, ClassRoom>();
  contents = new Map<string, CardContent>();
  states = new Map<string, CardState>();
  reviews = new Map<string, Review>();
  assignments = new Map<string, Assignment>();
  private storage!: StorageAdapter;
  private pending = new Map<string, unknown | null>();
  private flushTimer = 0;
  /** 'online' : la boîte d'un compte de l'atelier, écrite sur le serveur (voir online.ts) */
  mode: 'local' | 'online' = 'local';
  /** en ligne : cartes que le serveur vient de livrer, elles tomberont du ciel à l'ouverture */
  private fresh: CardState[] = [];

  private map(kind: Kind): Map<string, any> {
    switch (kind) {
      case 'user': return this.users;
      case 'class': return this.classes;
      case 'content': return this.contents;
      case 'state': return this.states;
      case 'review': return this.reviews;
      case 'assign': return this.assignments;
    }
  }

  async load() {
    this.storage = await createStorage();
    for (const [key, value] of await this.storage.loadAll()) {
      const i = key.indexOf(':');
      const kind = key.slice(0, i) as Kind;
      const m = this.map(kind);
      if (m) m.set(key.slice(i + 1), value);
    }
    if (this.users.size === 0) this.seed();
    window.addEventListener('pagehide', () => this.flush());
    void this.cleanupImages();
  }

  /**
   * Ouvre la boîte en ligne d'un élève : le Repo ne contient qu'elle, et ses écritures
   * partent vers `storage` (la file d'envoi au serveur) au lieu d'IndexedDB.
   */
  loadOnline(
    storage: StorageAdapter & { auDepart(): void },
    d: { user: User; classe: ClassRoom; contents: CardContent[]; states: CardState[]; fresh: CardState[] },
  ) {
    this.mode = 'online';
    this.brancherEnvoi(storage);
    this.users.set(d.user.id, d.user);
    this.classes.set(d.classe.id, d.classe);
    for (const c of d.contents) this.contents.set(c.id, c);
    for (const s of d.states) this.states.set(s.id, s);
    this.fresh = d.fresh;
  }

  /** La file d'envoi en cours (boîte en ligne ouverte), vidée quand on quitte la page. */
  private envoi: (StorageAdapter & { auDepart(): void }) | null = null;
  private ecouteDepart = false;
  private brancherEnvoi(storage: StorageAdapter & { auDepart(): void }) {
    this.storage = storage;
    this.envoi = storage;
    if (this.ecouteDepart) return;
    this.ecouteDepart = true;
    const partir = () => {
      const e = this.envoi;
      if (!e) return;
      clearTimeout(this.flushTimer);
      void this.flush().then(() => e.auDepart());
    };
    window.addEventListener('pagehide', partir);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') partir();
    });
  }

  /**
   * Espace enseignant en ligne : tout passe par l'API (onlineProf.ts), le Repo ne sert
   * qu'à montrer la boîte d'un élève en lecture seule (voir `montrer`), ou à porter la
   * boîte personnelle de l'enseignant le temps qu'il révise (`ouvrirBoitePerso`).
   */
  loadProf() {
    this.mode = 'online';
    this.storage = SANS_ENREGISTREMENT;
  }

  /** L'enseignant en ligne ouvre SA boîte : écrite sur le serveur comme celle d'un élève. */
  ouvrirBoitePerso(
    storage: StorageAdapter & { auDepart(): void },
    d: { user: User; classe: ClassRoom; contents: CardContent[]; states: CardState[]; fresh: CardState[] },
  ) {
    for (const m of [this.users, this.classes, this.contents, this.states, this.reviews, this.assignments]) m.clear();
    this.pending.clear();
    this.loadOnline(storage, d);
  }

  /** Il revient à son espace : ce qui attendait part au serveur, puis plus rien n'est écrit. */
  async fermerBoitePerso() {
    clearTimeout(this.flushTimer);
    await this.flush();
    this.envoi?.auDepart();
    this.envoi = null;
    this.storage = SANS_ENREGISTREMENT;
    for (const m of [this.users, this.classes, this.contents, this.states, this.reviews, this.assignments]) m.clear();
  }

  /** Remplace ce que contient le Repo par une boîte à montrer (lecture seule, rien n'est enregistré). */
  montrer(d: { user: User; classe: ClassRoom; contents: CardContent[]; states: CardState[] }) {
    for (const m of [this.users, this.classes, this.contents, this.states, this.reviews, this.assignments]) m.clear();
    this.users.set(d.user.id, d.user);
    this.classes.set(d.classe.id, d.classe);
    for (const c of d.contents) this.contents.set(c.id, c);
    for (const s of d.states) this.states.set(s.id, s);
  }

  /** Supprime les images que plus aucune carte n'utilise (carte effacée, image remplacée). */
  private async cleanupImages() {
    const used = this.imageRefs();
    // une image ajoutée pendant cette visite peut attendre dans l'éditeur, pas encore enregistrée
    const recent = recentImageRefs();
    for (const ref of await listImageRefs()) if (!used.has(ref) && !recent.has(ref)) await deleteImage(ref);
  }

  /** Toutes les images référencées par au moins une carte. */
  imageRefs(): Set<string> {
    const refs = new Set<string>();
    for (const c of this.contents.values())
      for (const face of [c.front, c.back])
        for (const el of face.els) if (el.kind === 'image' && isImageRef(el.src)) refs.add(el.src);
    return refs;
  }

  put<T extends { id: string }>(kind: Kind, obj: T) {
    if (kind === 'content') compactContent(obj as unknown as CardContent);
    this.map(kind).set(obj.id, obj);
    this.pending.set(`${kind}:${obj.id}`, obj);
    this.schedule();
  }

  del(kind: Kind, id: string) {
    this.map(kind).delete(id);
    this.pending.set(`${kind}:${id}`, null);
    this.schedule();
  }

  private schedule() {
    clearTimeout(this.flushTimer);
    this.flushTimer = window.setTimeout(() => this.flush(), 300);
  }

  async flush() {
    const items = [...this.pending.entries()];
    this.pending.clear();
    for (const [k, v] of items) {
      try {
        if (v === null) await this.storage.del(k);
        else await this.storage.put(k, v);
      } catch (e) {
        console.error('Écriture impossible', k, e);
      }
    }
  }

  // ---------- Requêtes ----------
  teachers() {
    return [...this.users.values()].filter((u) => u.role === 'teacher');
  }
  studentsOf(classId: string) {
    return [...this.users.values()]
      .filter((u) => u.role === 'student' && u.classId === classId)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  statesOf(ownerId: string) {
    return [...this.states.values()].filter((s) => s.ownerId === ownerId);
  }
  reviewsOf(ownerId: string) {
    return [...this.reviews.values()].filter((r) => r.ownerId === ownerId).sort((a, b) => a.at - b.at);
  }
  classOf(user: User | undefined) {
    return user?.classId ? this.classes.get(user.classId) : undefined;
  }

  createUser(name: string, role: Role, classId?: string): User {
    const n = this.users.size;
    const u: User = { id: uid('u'), name, role, classId, color: AVATAR_COLORS[n % AVATAR_COLORS.length] };
    this.put('user', u);
    return u;
  }

  createClass(name: string, teacherId: string): ClassRoom {
    const c: ClassRoom = { id: uid('k'), name, teacherId, errorRule: 'reset' };
    this.put('class', c);
    return c;
  }

  /** Ajoute une carte dans la boîte d'un élève (au fond du compartiment). */
  addCardTo(ownerId: string, contentId: string, box = 0, assignmentId?: string): CardState {
    const maxOrder = this.statesOf(ownerId)
      .filter((s) => s.box === box)
      .reduce((m, s) => Math.max(m, s.order), 0);
    const s: CardState = {
      id: uid('s'),
      ownerId,
      contentId,
      box,
      dueAt: startOfDay(Date.now()),
      order: maxOrder + 1,
      seen: 0,
      ok: 0,
      ko: 0,
      createdAt: Date.now(),
      assignmentId,
    };
    this.put('state', s);
    return s;
  }

  /** Crée les cartes des devoirs du prof qui ne sont pas encore dans la boîte de l'élève. */
  syncAssignments(student: User): CardState[] {
    if (this.mode === 'online') {
      // c'est le serveur qui livre les paquets : il a dit lesquels sont nouveaux
      const f = this.fresh.filter((s) => s.ownerId === student.id && this.states.has(s.id));
      this.fresh = [];
      return f;
    }
    const created: CardState[] = [];
    const have = new Set<string>(student.removed ?? []);
    for (const s of this.statesOf(student.id)) {
      have.add(s.contentId);
      const o = this.contents.get(s.contentId)?.originId;
      if (o) have.add(o);
    }
    for (const a of this.assignments.values()) {
      const targeted =
        (a.classId && a.classId === student.classId) || (a.studentIds && a.studentIds.includes(student.id));
      if (!targeted) continue;
      for (const cid of a.contentIds) {
        if (have.has(cid) || !this.contents.has(cid)) continue;
        created.push(this.addCardTo(student.id, cid, 0, a.id));
        have.add(cid);
      }
    }
    return created;
  }

  assign(teacher: User, title: string, contentIds: string[], target: { classId?: string; studentIds?: string[] }) {
    const a: Assignment = { id: uid('a'), teacherId: teacher.id, title, contentIds, createdAt: Date.now(), ...target };
    this.put('assign', a);
    return a;
  }

  logReview(s: CardState, from: number, to: number, ok: boolean) {
    const r: Review = { id: uid('r'), ownerId: s.ownerId, stateId: s.id, contentId: s.contentId, at: Date.now(), from, to, ok };
    this.put('review', r);
  }

  async exportJson(): Promise<string> {
    // les images vivent à part : la sauvegarde les embarque, une fois chacune
    const images: Record<string, string> = {};
    for (const ref of this.imageRefs()) {
      const b = await getImageBlob(ref);
      if (b) images[ref] = await fileToDataUrl(b);
    }
    return JSON.stringify(
      {
        format: 'leitner-cosy-backup',
        version: 2,
        users: [...this.users.values()],
        classes: [...this.classes.values()],
        contents: [...this.contents.values()],
        states: [...this.states.values()],
        reviews: [...this.reviews.values()],
        assignments: [...this.assignments.values()],
        images,
      },
      null,
      1,
    );
  }

  async importBackup(json: string) {
    const d = JSON.parse(json);
    if (d.format !== 'leitner-cosy-backup') throw new Error('Ce fichier n’est pas une sauvegarde de la boîte.');
    for (const [ref, url] of Object.entries((d.images ?? {}) as Record<string, string>)) {
      if (isImageRef(ref)) await putImageAs(ref, await (await fetch(url)).blob());
    }
    const pairs: Array<[Kind, any[]]> = [
      ['user', d.users], ['class', d.classes], ['content', d.contents],
      ['state', d.states], ['review', d.reviews], ['assign', d.assignments],
    ];
    for (const [k, list] of pairs) for (const o of list ?? []) this.put(k, o);
    await this.flush();
  }

  async resetAll() {
    for (const k of ['user', 'class', 'content', 'state', 'review', 'assign'] as Kind[]) this.map(k).clear();
    await this.storage.clear();
    await clearImages();
    this.seed();
    await this.flush();
  }

  // ---------- Données de démonstration ----------
  private seed() {
    const prof = this.createUser('Mme Sakura', 'teacher');
    const cls = this.createClass('6e Cerisiers', prof.id);
    const names = ['Léa', 'Noé', 'Inès', 'Sami', 'Jade'];
    const students = names.map((n) => this.createUser(n, 'student', cls.id));
    this.createUser('Moi', 'student'); // mode libre, sans classe

    const pairs: Array<[string, string]> = [
      ['7 × 8 = ?', '56'],
      ['Capitale du Japon ?', 'Tokyo'],
      ['« chat » en anglais ?', 'cat'],
      ['H₂O, c’est…', 'l’eau'],
      ['Combien de côtés a un hexagone ?', '6'],
      ['Le cœur est un…', 'muscle'],
      ['9 × 6 = ?', '54'],
      ['Plus long fleuve de France ?', 'La Loire'],
      ['Passé composé de « prendre » (je)', 'j’ai pris'],
      ['« merci » en espagnol ?', 'gracias'],
      ['Combien de minutes dans 2 h ?', '120'],
      ['Planète la plus proche du Soleil ?', 'Mercure'],
    ];
    const ids: string[] = [];
    for (const [q, r] of pairs) {
      const c = makeContent(textFace(q), textFace(r, '#fdf6ff'), prof);
      this.put('content', c);
      ids.push(c.id);
    }
    const a = this.assign(prof, 'Révisions de rentrée', ids, { classId: cls.id });

    // Un peu d'historique pour que le tableau de bord ne soit pas vide.
    const now = Date.now();
    students.forEach((st, si) => {
      ids.forEach((cid, ci) => {
        const s = this.addCardTo(st.id, cid, 0, a.id);
        const steps = (ci * 7 + si * 3) % 5;
        let box = 0;
        for (let k = 0; k < steps; k++) {
          const ok = (ci + k + si) % 4 !== 0;
          const from = box;
          box = ok ? Math.min(box + 1, 5) : 0;
          const at = now - (steps - k) * DAY * 1.3;
          this.put('review', { id: uid('r'), ownerId: st.id, stateId: s.id, contentId: cid, at, from, to: box, ok });
          s.seen++;
          ok ? s.ok++ : s.ko++;
          s.lastAt = at;
        }
        s.box = box;
        s.dueAt = steps === 0 ? startOfDay(now) : dueAtFor(box, now - DAY * ((ci % 3) + 1));
        s.order = ci;
        this.put('state', s);
      });
    });
  }
}

export const repo = new Repo();
