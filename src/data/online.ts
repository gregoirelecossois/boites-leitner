// La boîte de l'élève EN LIGNE, sur le serveur de l'Atelier informatique.
//
// Le moteur 3D et l'interface ne savent rien du serveur : ils lisent et écrivent le
// `Repo` comme en mode local. Ce module remplace seulement ce qu'il y a derrière :
//  - au démarrage, il remplit le Repo avec la boîte reçue du serveur (routes
//    /api/leitner/*, dépôt de l'atelier, api/leitner.js) ;
//  - ensuite, chaque écriture du Repo (carte rangée, révision, nouvelle carte,
//    suppression) devient une opération dans une FILE D'ENVOI, gardée sur le poste
//    tant que le serveur ne l'a pas acceptée : une révision faite pendant une coupure
//    de réseau n'est jamais perdue, elle part au retour de la connexion.
//
// Un cache par élève (IndexedDB) garde ses cartes : à la visite suivante, le serveur
// ne renvoie que celles qui ont changé (`?depuis=`), et la boîte s'ouvre même hors ligne.
//
// Identifiants : une carte du serveur n° 12 devient le contenu `L12` et l'état `b12`.
// Une carte créée sur le poste garde son identifiant local (`c…`) jusqu'à la fin de la
// visite ; la table `ids` dit quel numéro le serveur lui a donné.

import { ACQUIS } from '../config';
import type { StorageAdapter } from './db';
import { configurerImages, getImageBlob, isImageRef } from './imageStore';
import type { CardContent, CardState, ClassRoom, Face, User } from './types';

// ---------------------------------------------------------------------------
// Pont vers les scripts de l'atelier (public/atelier/store.js et compte.js)
// ---------------------------------------------------------------------------

export interface EleveAtelier {
  id: number;
  identifiant: string;
  prenom: string;
  nom: string;
  classe: string | null;
  role: 'eleve' | 'prof' | 'admin';
  etablissement: string | null;
}

interface StoreAtelier {
  enLigne(): boolean;
  eleve(): EleveAtelier | null;
  adresse?(): string;
  jeton?(): string | null;
  sessionExpiree?(): void;
  deconnexion(): Promise<void>;
}

function store(): StoreAtelier | null {
  const s = (window as unknown as { Store?: StoreAtelier }).Store;
  // une copie ancienne de store.js, sans jeton(), ne permet pas le mode en ligne
  return s && s.enLigne() && typeof s.jeton === 'function' ? s : null;
}

/** Un serveur de comptes est configuré (et la page n'est pas ouverte en file://). */
export function comptesDisponibles(): boolean {
  return !!store();
}

/** Le compte connecté, ou null. */
export function compteConnecte(): EleveAtelier | null {
  return store()?.eleve() ?? null;
}

/** La fenêtre de connexion de l'atelier (ou celle du compte, si quelqu'un est connecté). */
export function ouvrirConnexion() {
  (window as unknown as { AtlCompte?: { ouvrir(): void } }).AtlCompte?.ouvrir();
}

export async function deconnecter() {
  await envoiEnCours?.vider();
  await nettoyerPoste(null);
  await store()?.deconnexion();
}

// ---------------------------------------------------------------------------
// Appels à l'API
// ---------------------------------------------------------------------------

export class ErreurApi extends Error {
  constructor(public statut: number, message: string) {
    super(message);
  }
}

export async function appel<T>(methode: string, chemin: string, corps?: unknown, opts: { brut?: Blob; keepalive?: boolean } = {}): Promise<T> {
  const S = store();
  if (!S) throw new ErreurApi(0, 'Aucun serveur configuré.');
  const headers: Record<string, string> = {};
  const jeton = S.jeton?.();
  if (jeton) headers.Authorization = 'Bearer ' + jeton;
  let body: BodyInit | undefined;
  if (opts.brut) {
    body = opts.brut;
    headers['Content-Type'] = opts.brut.type || 'application/octet-stream';
  } else if (corps !== undefined) {
    body = JSON.stringify(corps);
    headers['Content-Type'] = 'application/json';
  }
  let rep: Response;
  try {
    rep = await fetch(S.adresse!() + chemin, { method: methode, headers, body, cache: 'no-store', keepalive: opts.keepalive });
  } catch {
    throw new ErreurApi(0, 'Pas de réseau.');
  }
  if (rep.status === 401) {
    S.sessionExpiree?.();
    throw new ErreurApi(401, 'Session expirée.');
  }
  const type = rep.headers.get('content-type') || '';
  if (!rep.ok) {
    const j = type.includes('json') ? await rep.json().catch(() => ({})) : {};
    throw new ErreurApi(rep.status, (j as { erreur?: string }).erreur || `Erreur ${rep.status}`);
  }
  return (type.includes('json') ? rep.json() : rep.blob()) as Promise<T>;
}

// ---------------------------------------------------------------------------
// Ce que renvoie le serveur, et sa traduction en objets du Repo
// ---------------------------------------------------------------------------

export interface CarteServeur {
  id: number;
  recto: Face;
  verso: Face;
  tags: string[];
  proprio: 'moi' | 'etablissement' | 'eleve';
  origine: number | null;
  auteur?: string | null;
  cree_le: string;
  maj_le: string;
}

export interface LigneBoite {
  carte: number;
  boite: number;
  echeance: string;
  ordre: number;
  vues: number;
  ok: number;
  ko: number;
  derniere: string | null;
  paquet: number | null;
  cree_le: string;
}

interface ReponseBoite {
  serveur: string;
  reglage: 'reset' | 'back';
  boite: LigneBoite[];
  cartes: CarteServeur[];
  nouvelles: number[];
  images: { octets: number; max: number | null };
}

const AUTEUR_ETAB = 'etablissement';

export function versContenu(c: CarteServeur, moi: string): CardContent {
  const mienne = c.proprio === 'moi';
  return {
    id: 'L' + c.id,
    front: c.recto,
    back: c.verso,
    authorId: mienne ? moi : AUTEUR_ETAB,
    authorRole: mienne ? 'student' : 'teacher',
    originId: c.origine ? 'L' + c.origine : undefined,
    tags: c.tags?.length ? c.tags : undefined,
    createdAt: Date.parse(c.cree_le),
    updatedAt: Date.parse(c.maj_le),
  };
}

export function versEtat(l: LigneBoite, moi: string): CardState {
  return {
    id: 'b' + l.carte,
    ownerId: moi,
    contentId: 'L' + l.carte,
    box: Math.min(ACQUIS, Math.max(0, l.boite)),
    dueAt: Date.parse(l.echeance),
    order: l.ordre,
    seen: l.vues,
    ok: l.ok,
    ko: l.ko,
    lastAt: l.derniere ? Date.parse(l.derniere) : undefined,
    createdAt: Date.parse(l.cree_le),
    assignmentId: l.paquet ? 'p' + l.paquet : undefined,
  };
}

export function refsImages(...faces: Face[]): string[] {
  const out: string[] = [];
  for (const f of faces) for (const e of f.els) if (e.kind === 'image' && isImageRef(e.src)) out.push(e.src);
  return out;
}

// ---------------------------------------------------------------------------
// Cache du poste (IndexedDB), un enregistrement par élève
// ---------------------------------------------------------------------------

type OpCarte = { t: 'carte'; local: string; recto: Face; verso: Face; tags?: string[]; origine?: string };
type OpMvt = { t: 'mvt'; local: string; boite: number; echeance: number; ordre: number; ok?: boolean; de?: number; le: number };
type Op = OpCarte | OpMvt | { t: 'suppr'; local: string };

/** Ce que le Repo écrit à chaque révision (voir Repo.logReview). */
type Revision = { contentId: string; from: number; to: number; ok: boolean; at: number };

interface Cache {
  v: 1;
  depuis: string | null;
  reglage: 'reset' | 'back';
  contents: Record<string, CardContent>;
  states: Record<string, CardState>;
  /** identifiant local (`c…`) → numéro de la carte sur le serveur */
  ids: Record<string, number>;
  /** images dont on sait qu'elles sont déjà sur le serveur */
  envoyees: Record<string, 1>;
  file: Op[];
}

const BASE_CACHE = 'leitner-en-ligne';

function ouvrirCache(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open(BASE_CACHE, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function lireCache<T = Cache>(cle: string): Promise<T | null> {
  const d = await ouvrirCache();
  if (!d) return null;
  return new Promise((resolve) => {
    const r = d.transaction('kv').objectStore('kv').get(cle);
    r.onsuccess = () => resolve((r.result as T) ?? null);
    r.onerror = () => resolve(null);
  });
}

export async function ecrireCache(cle: string, c: unknown): Promise<void> {
  const d = await ouvrirCache();
  if (!d) return;
  await new Promise<void>((resolve) => {
    const t = d.transaction('kv', 'readwrite');
    t.objectStore('kv').put(c, cle);
    t.oncomplete = () => resolve();
    t.onerror = () => resolve();
  });
}

// ---------------------------------------------------------------------------
// Poste partagé : rien d'un autre élève ne reste dans le navigateur
// ---------------------------------------------------------------------------

const BASE_IMAGES = 'leitner-en-ligne-images';

function requete<T>(r: IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(undefined);
  });
}

function ouvrirImages(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const r = indexedDB.open(BASE_IMAGES, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('img');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Comme l'atelier, qui efface les données d'un élève du navigateur à sa déconnexion :
 * ce poste ne garde que la boîte (et les photos) du compte `garder` — personne si null.
 * Seule exception : les révisions et cartes d'un autre compte qui ne sont pas encore
 * parties (réseau coupé à sa déconnexion). Elles restent, sans le reste de sa boîte,
 * jusqu'à sa prochaine connexion sur ce poste — les effacer, ce serait perdre son travail.
 * Appelé au démarrage (déconnexion faite depuis une page de l'atelier) et à la
 * déconnexion dans Leitner.
 */
export async function nettoyerPoste(garder: number | null) {
  const d = await ouvrirCache();
  if (!d) return;
  const t = () => d.transaction('kv', 'readwrite').objectStore('kv');
  const cles = ((await requete(t().getAllKeys())) ?? []).map(String);
  const utiles = new Set<string>();
  for (const cle of cles) {
    const v = (await requete(t().get(cle))) as (Cache & { cartes?: Record<number, CarteServeur> }) | undefined;
    if (!v) continue;
    const compte = Number(cle.split(':')[1]);
    if (compte === garder) {
      for (const c of Object.values(v.contents ?? {})) for (const ref of refsImages(c.front, c.back)) utiles.add(ref);
      for (const k of Object.values(v.cartes ?? {})) for (const ref of refsImages(k.recto, k.verso)) utiles.add(ref);
    } else if (cle.startsWith('eleve:') && v.file?.length) {
      // pas encore parti : on garde la file, rien d'autre
      for (const o of v.file) if (o.t === 'carte') for (const ref of refsImages(o.recto, o.verso)) utiles.add(ref);
      if (Object.keys(v.contents).length || Object.keys(v.states).length) {
        await requete(t().put({ ...v, depuis: null, contents: {}, states: {} }, cle));
      }
      continue;
    } else {
      await requete(t().delete(cle));
      continue;
    }
    for (const o of v.file ?? []) if (o.t === 'carte') for (const ref of refsImages(o.recto, o.verso)) utiles.add(ref);
  }
  const im = await ouvrirImages();
  if (!im) return;
  const ti = () => im.transaction('img', 'readwrite').objectStore('img');
  for (const k of ((await requete(ti().getAllKeys())) ?? []).map(String)) {
    if (!utiles.has(k)) await requete(ti().delete(k));
  }
}

function cacheVide(): Cache {
  return { v: 1, depuis: null, reglage: 'reset', contents: {}, states: {}, ids: {}, envoyees: {}, file: [] };
}

// ---------------------------------------------------------------------------
// La file d'envoi — c'est elle que le Repo voit comme son « stockage »
// ---------------------------------------------------------------------------

export type EtatEnvoi = 'ok' | 'envoi' | 'hors-ligne' | 'expire';

let envoiEnCours: EnvoiServeur | null = null;

export class EnvoiServeur implements StorageAdapter {
  private minuteur = 0;
  private sauvegarde = 0;
  private enVol = false;
  private aRefaire = false;
  private echecs = 0;
  private etat: EtatEnvoi = 'ok';
  /** remplacée par une autre file sur le même compte (l'enseignant rouvre sa boîte) */
  private arretee = false;
  /** opérations en train de partir : on n'y touche plus (elles sont retirées une fois acceptées) */
  private enCours = new Set<Op>();
  /** révision arrivée avant le déplacement qu'elle a produit (le Repo écrit dans un ordre variable) */
  private attente = new Map<string, Revision>();
  surEtat: (e: EtatEnvoi) => void = () => {};
  surErreur: (message: string) => void = () => {};

  constructor(private cle: string, private c: Cache) {
    window.addEventListener('online', () => {
      this.echecs = 0;
      if (this.etat === 'hors-ligne') this.programmer(0);
    });
  }

  // ----- StorageAdapter : ce que le Repo appelle -----

  async loadAll() {
    return [];
  }
  async clear() {}

  async put(key: string, value: unknown) {
    const kind = key.slice(0, key.indexOf(':'));
    if (kind === 'content') this.surContenu(value as CardContent);
    else if (kind === 'state') this.surDeplacement(value as CardState);
    else if (kind === 'review') this.surRevision(value as Revision);
    else return; // utilisateurs, classes, devoirs : décidés par le serveur, rien à envoyer
    this.changement();
  }

  async del(key: string) {
    const i = key.indexOf(':');
    const kind = key.slice(0, i);
    const id = key.slice(i + 1);
    if (kind === 'state') {
      const s = this.c.states[id];
      delete this.c.states[id];
      if (s) this.surSuppression(s.contentId);
    } else if (kind === 'content') {
      delete this.c.contents[id];
    } else return;
    this.changement();
  }

  // ----- traduction en opérations -----

  private libre(o: Op) {
    return !this.enCours.has(o);
  }

  private surContenu(content: CardContent) {
    this.c.contents[content.id] = content;
    // une modification pas encore partie est remplacée par la nouvelle, à la même place
    const prev = this.c.file.find(
      (o): o is OpCarte => o.t === 'carte' && o.local === content.id && this.libre(o),
    );
    if (prev) {
      prev.recto = content.front;
      prev.verso = content.back;
      prev.tags = content.tags;
      return;
    }
    const op: OpCarte = { t: 'carte', local: content.id, recto: content.front, verso: content.back, tags: content.tags };
    // une copie d'une carte du prof (pas encore numérotée) dit de quelle carte elle vient
    if (this.numero(content.id) === null && content.originId) op.origine = content.originId;
    this.c.file.push(op);
  }

  private surDeplacement(s: CardState) {
    this.c.states[s.id] = s;
    const op: OpMvt = { t: 'mvt', local: s.contentId, boite: s.box, echeance: s.dueAt, ordre: s.order, le: Date.now() };
    const rev = this.attente.get(s.contentId);
    if (rev && rev.to === s.box) {
      this.attente.delete(s.contentId);
      op.ok = rev.ok;
      op.de = rev.from;
      op.le = rev.at;
    } else {
      // un simple rangement qui suit un autre simple rangement pas encore parti le remplace
      const last = this.c.file[this.c.file.length - 1];
      if (last && last.t === 'mvt' && last.local === s.contentId && last.ok === undefined && this.libre(last)) {
        this.c.file[this.c.file.length - 1] = op;
        return;
      }
    }
    this.c.file.push(op);
  }

  private surRevision(r: Revision) {
    // le déplacement correspondant est déjà dans la file (écrit juste avant) : on l'y attache
    for (let k = this.c.file.length - 1; k >= 0; k--) {
      const o = this.c.file[k];
      if (o.t !== 'mvt' || o.local !== r.contentId) continue;
      if (o.ok === undefined && o.boite === r.to && this.libre(o)) {
        o.ok = r.ok;
        o.de = r.from;
        o.le = r.at;
        return;
      }
      break;
    }
    this.attente.set(r.contentId, r);
  }

  private surSuppression(local: string) {
    // carte créée sur ce poste et jamais partie : il suffit d'oublier ce qui la concerne
    const partie = this.numero(local) !== null || this.c.file.some((o) => o.local === local && !this.libre(o));
    this.c.file = this.c.file.filter((o) => o.local !== local || !this.libre(o));
    this.attente.delete(local);
    if (partie) this.c.file.push({ t: 'suppr', local });
  }

  private numero(local: string): number | null {
    const m = /^L(\d+)$/.exec(local);
    if (m) return Number(m[1]);
    return this.c.ids[local] ?? null;
  }

  // ----- envoi -----

  private changement() {
    this.programmer(1200);
    clearTimeout(this.sauvegarde);
    this.sauvegarde = window.setTimeout(() => void ecrireCache(this.cle, this.c), 400);
  }

  private poserEtat(e: EtatEnvoi) {
    if (e === this.etat) return;
    this.etat = e;
    this.surEtat(e);
  }

  etatActuel() {
    return this.etat;
  }

  /** Nombre d'opérations pas encore acceptées par le serveur. */
  enAttente() {
    return this.c.file.length;
  }

  programmer(delai: number) {
    if (this.etat === 'expire' || this.arretee) return;
    if (this.c.file.length && this.etat === 'ok') this.poserEtat('envoi');
    clearTimeout(this.minuteur);
    this.minuteur = window.setTimeout(() => void this.envoyer(), delai);
  }

  private retirer(ops: Op[]) {
    const s = new Set(ops);
    this.c.file = this.c.file.filter((o) => !s.has(o));
    for (const o of ops) this.enCours.delete(o);
  }

  /** Envoie tout ce qui attend. Renvoie vrai si la file est vide à la fin. */
  async envoyer(): Promise<boolean> {
    clearTimeout(this.minuteur);
    if (this.enVol) {
      this.aRefaire = true;
      return false;
    }
    if (this.etat === 'expire' || this.arretee) return false;
    this.enVol = true;
    let ok = true;
    try {
      while (this.c.file.length && !this.arretee) {
        const lot = this.prochainLot();
        for (const o of lot) this.enCours.add(o);
        try {
          await this.executer(lot);
          this.retirer(lot);
        } catch (e) {
          for (const o of lot) this.enCours.delete(o);
          const err = e as ErreurApi;
          if (err.statut === 401) {
            this.poserEtat('expire');
            ok = false;
            break;
          }
          if (!(err instanceof ErreurApi) || err.statut === 0 || err.statut === 429 || err.statut >= 500) {
            // réseau ou serveur indisponible : on garde tout, on réessaie en douceur
            this.echecs++;
            this.poserEtat('hors-ligne');
            clearTimeout(this.minuteur);
            this.minuteur = window.setTimeout(() => void this.envoyer(), Math.min(60_000, 3000 * 2 ** Math.min(this.echecs - 1, 5)));
            ok = false;
            break;
          }
          // refus définitif (carte trop lourde, quota…) : on le dit, et on passe à la suite
          this.surErreur(err.message);
          this.retirer(lot);
        }
        void ecrireCache(this.cle, this.c);
      }
    } finally {
      this.enVol = false;
    }
    if (ok) {
      this.echecs = 0;
      this.poserEtat('ok');
    }
    void ecrireCache(this.cle, this.c);
    if (this.aRefaire) {
      this.aRefaire = false;
      this.programmer(0);
    }
    return ok && !this.c.file.length;
  }

  /** L'opération en tête de file ; les déplacements consécutifs partent ensemble. */
  private prochainLot(): Op[] {
    const tete = this.c.file[0];
    if (tete.t !== 'mvt') return [tete];
    const lot: Op[] = [];
    for (const o of this.c.file) {
      if (o.t !== 'mvt' || lot.length >= 300) break;
      lot.push(o);
    }
    return lot;
  }

  private mouvements(lot: Op[]) {
    const out = [];
    for (const o of lot) {
      if (o.t !== 'mvt') continue;
      const n = this.numero(o.local);
      if (n === null) continue; // carte refusée par le serveur : ses déplacements n'ont plus d'objet
      out.push({
        carte: n,
        boite: o.boite,
        echeance: new Date(o.echeance).toISOString(),
        ordre: o.ordre,
        ok: o.ok,
        de: o.de,
        le: new Date(o.le).toISOString(),
      });
    }
    return out;
  }

  private async executer(lot: Op[]): Promise<void> {
    const op = lot[0];
    if (op.t === 'mvt') {
      const mouvements = this.mouvements(lot);
      if (mouvements.length) await appel('PUT', '/api/leitner/revisions', { mouvements });
      return;
    }
    if (op.t === 'suppr') {
      const n = this.numero(op.local);
      if (n === null) return;
      try {
        await appel('DELETE', '/api/leitner/carte/' + n);
      } catch (e) {
        if ((e as ErreurApi).statut !== 404) throw e;
      }
      return;
    }
    // carte : d'abord ses images qui ne sont pas encore sur le serveur
    for (const ref of refsImages(op.recto, op.verso)) {
      if (this.c.envoyees[ref]) continue;
      const blob = await getImageBlob(ref);
      if (blob) {
        try {
          await appel('POST', '/api/leitner/image', undefined, { brut: blob });
        } catch (e) {
          const err = e as ErreurApi;
          if (err.statut === 0 || err.statut === 401 || err.statut === 429 || err.statut >= 500) throw e;
          this.surErreur('Photo non enregistrée : ' + err.message);
        }
      }
      this.c.envoyees[ref] = 1;
    }
    const n = this.numero(op.local);
    const corps: Record<string, unknown> = { recto: op.recto, verso: op.verso, tags: op.tags ?? [] };
    if (n !== null) {
      corps.id = n;
      try {
        await appel('PUT', '/api/leitner/carte', corps);
      } catch (e) {
        if ((e as ErreurApi).statut !== 404) throw e; // carte supprimée entre-temps
      }
      return;
    }
    const origine = op.origine ? this.numero(op.origine) : null;
    if (origine !== null) corps.origine = origine;
    let r: { carte: CarteServeur };
    try {
      r = await appel<{ carte: CarteServeur }>('PUT', '/api/leitner/carte', corps);
    } catch (e) {
      // l'originale a disparu (supprimée par l'enseignant) : la copie devient une carte à part entière
      if ((e as ErreurApi).statut === 404 && corps.origine !== undefined) {
        delete corps.origine;
        r = await appel<{ carte: CarteServeur }>('PUT', '/api/leitner/carte', corps);
      } else throw e;
    }
    this.c.ids[op.local] = r.carte.id;
  }

  /**
   * Dernière chance quand la page se ferme ou passe en arrière-plan (appelé par le Repo
   * APRÈS qu'il a vidé ses écritures en attente) : le cache est écrit, et les révisions en
   * tête de file partent avec `keepalive`, qui survit à la fermeture de l'onglet.
   */
  auDepart() {
    clearTimeout(this.sauvegarde);
    void ecrireCache(this.cle, this.c);
    if (this.enVol || this.etat === 'expire' || this.c.file[0]?.t !== 'mvt') return;
    const lot = this.prochainLot().slice(0, 100); // keepalive : 64 Ko au plus
    const mouvements = this.mouvements(lot);
    if (!mouvements.length) return;
    this.enVol = true;
    for (const o of lot) this.enCours.add(o);
    appel('PUT', '/api/leitner/revisions', { mouvements }, { keepalive: true })
      .then(() => this.retirer(lot))
      .catch(() => lot.forEach((o) => this.enCours.delete(o)))
      .finally(() => {
        this.enVol = false;
        void ecrireCache(this.cle, this.c);
        if (this.c.file.length) this.programmer(1200);
      });
  }

  /** Avant une déconnexion : tout ce qui peut partir part. */
  async vider() {
    await this.envoyer();
    await ecrireCache(this.cle, this.c);
  }

  /**
   * Une nouvelle file va reprendre ce compte : celle-ci finit l'envoi en vol, écrit le
   * cache (que la nouvelle relira) et ne bouge plus — sinon une même opération partirait deux fois.
   */
  async arreter() {
    this.arretee = true;
    clearTimeout(this.minuteur);
    clearTimeout(this.sauvegarde);
    while (this.enVol) await new Promise((r) => setTimeout(r, 50));
    await ecrireCache(this.cle, this.c);
  }
}

// ---------------------------------------------------------------------------
// Ouverture de la boîte
// ---------------------------------------------------------------------------

/** Les images des cartes : téléchargées une fois, puis gardées sur le poste (elles ne changent jamais). */
export function imagesEnLigne() {
  configurerImages({
    base: BASE_IMAGES,
    distant: (ref) => appel<Blob>('GET', '/api/leitner/image/' + ref.slice(4)).catch(() => null),
  });
}

export interface BoiteEnLigne {
  user: User;
  classe: ClassRoom;
  contents: CardContent[];
  states: CardState[];
  /** états des cartes qui viennent d'arriver : elles tombent du ciel */
  fresh: CardState[];
  stockage: EnvoiServeur;
  horsLigne: boolean;
  images: { octets: number; max: number | null } | null;
}

export const COULEURS = ['#f6b3c2', '#f8cba3', '#f3e19b', '#b8dfbf', '#b5d3ef', '#d6c3ef', '#f2c6de'];

/**
 * Ouvre la boîte du compte connecté : envoie d'abord ce qui attendait sur ce poste,
 * puis lit le serveur. Sans réseau, ouvre la boîte telle qu'elle était à la dernière
 * visite sur ce poste — ou lève une erreur s'il n'y en a jamais eu.
 */
export async function ouvrirBoite(): Promise<BoiteEnLigne> {
  const eleve = compteConnecte();
  if (!eleve) throw new Error('Personne n’est connecté.');
  const moi = 'compte-' + eleve.id;
  const cle = 'eleve:' + eleve.id;
  // l'enseignant qui rouvre sa boîte : l'ancienne file passe la main à la nouvelle
  if (envoiEnCours) {
    await envoiEnCours.vider().catch(() => {});
    await envoiEnCours.arreter();
    envoiEnCours = null;
  }

  const c = (await lireCache(cle)) ?? cacheVide();
  const stockage = new EnvoiServeur(cle, c);
  envoiEnCours = stockage;

  let horsLigne = false;
  let fresh: string[] = [];
  let images: BoiteEnLigne['images'] = null;
  const envoye = c.file.length ? await stockage.envoyer() : true;
  if (envoye) {
    try {
      let r = await appel<ReponseBoite>('GET', '/api/leitner/boite' + (c.depuis ? '?depuis=' + encodeURIComponent(c.depuis) : ''));
      // une carte de la boîte absente du cache (cache effacé à moitié) : on relit tout
      const connues = new Set([...Object.keys(c.contents), ...r.cartes.map((k) => 'L' + k.id)]);
      if (c.depuis && r.boite.some((l) => !connues.has('L' + l.carte))) {
        r = await appel<ReponseBoite>('GET', '/api/leitner/boite');
      }
      const contents: Record<string, CardContent> = {};
      for (const k of r.cartes) {
        contents['L' + k.id] = versContenu(k, moi);
        for (const ref of refsImages(k.recto, k.verso)) c.envoyees[ref] = 1;
      }
      const states: Record<string, CardState> = {};
      for (const l of r.boite) {
        const s = versEtat(l, moi);
        const content = contents[s.contentId] ?? c.contents[s.contentId];
        if (!content) continue;
        contents[s.contentId] = content;
        states[s.id] = s;
      }
      c.contents = contents;
      c.states = states;
      c.ids = {}; // tout ce qui avait un numéro porte désormais son identifiant `L…`
      c.depuis = r.serveur;
      c.reglage = r.reglage;
      fresh = r.nouvelles.map((n) => 'b' + n);
      images = r.images;
      await ecrireCache(cle, c);
    } catch (e) {
      if ((e as ErreurApi).statut === 401) throw e;
      horsLigne = true;
    }
  } else {
    if (stockage.etatActuel() === 'expire') throw new ErreurApi(401, 'Session expirée.');
    horsLigne = true;
  }
  if (horsLigne && !c.depuis) {
    throw new ErreurApi(0, 'Impossible de joindre le serveur, et ta boîte n’a encore jamais été ouverte sur ce poste.');
  }

  imagesEnLigne();

  const classe: ClassRoom = { id: 'classe-en-ligne', name: eleve.classe ?? '', teacherId: '', errorRule: c.reglage };
  const user: User = {
    id: moi,
    name: eleve.prenom,
    role: 'student',
    classId: classe.id,
    color: COULEURS[eleve.id % COULEURS.length],
  };
  const states = Object.values(c.states);
  const freshSet = new Set(fresh);
  return {
    user,
    classe,
    contents: Object.values(c.contents),
    states,
    fresh: states.filter((s) => freshSet.has(s.id)),
    stockage,
    horsLigne,
    images,
  };
}
