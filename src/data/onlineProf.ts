// L'espace ENSEIGNANT en ligne, sur le serveur de l'atelier (routes /api/prof/leitner/*).
//
// Contrairement à la boîte de l'élève, rien ne passe par le Repo : les classes et les
// élèves viennent de l'atelier (ils se gèrent dans prof.html), et le suivi d'une classe
// est calculé par le serveur. Chaque action de l'enseignant est un appel direct, dont
// on attend la réponse : il voit tout de suite si son envoi est parti.
//
// Les cartes de l'établissement sont gardées en cache sur le poste (IndexedDB) : à la
// visite suivante, le serveur ne renvoie que celles qui ont changé (`?depuis=`).

import {
  appel,
  COULEURS,
  compteConnecte,
  ecrireCache,
  ErreurApi,
  imagesEnLigne,
  lireCache,
  refsImages,
  versContenu,
  versEtat,
  type CarteServeur,
  type LigneBoite,
} from './online';
import { getImageBlob } from './imageStore';
import type { CardContent, CardState, ClassRoom, Face, User } from './types';

export interface ClasseAtelier {
  id: number;
  nom: string;
}

export interface EleveAtelier {
  id: number;
  prenom: string;
  nom: string;
  classe_id: number | null;
}

export interface Paquet {
  id: number;
  titre: string;
  cree_le: string;
  maj_le: string;
  auteur: string | null;
  cartes: number[];
  classes: number[];
  eleves: number[];
}

export interface SuiviEleve {
  id: number;
  prenom: string;
  nom: string;
  derniere_connexion: string | null;
  cartes: number;
  boites: number[];
  a_revoir: number;
  vues: number;
  ok: number;
  derniere: string | null;
}

export interface SuiviClasse {
  classe: ClasseAtelier;
  reglage: 'reset' | 'back';
  eleves: SuiviEleve[];
  /** révisions des 7 derniers jours, par élève et par jour (AAAA-MM-JJ) */
  activite: Array<{ eleve: number; jour: string; n: number; ok: number }>;
  difficiles: Array<{ id: number; recto: Face; verso: Face; ko: number; vues: number; eleves: number }>;
}

export type Cible = { classes: number[]; eleves: number[] };

interface ReponseCartes {
  serveur: string;
  cartes: CarteServeur[];
  ids: number[];
  paquets: Paquet[];
  classes: ClasseAtelier[];
  eleves: EleveAtelier[];
  max: { cartes: number; paquets: number };
}

interface CacheProf {
  v: 1;
  depuis: string | null;
  cartes: Record<number, CarteServeur>;
}

const AUTEUR_ETAB = 'etablissement';
/** Combien de cartes part dans un même envoi (limite de l'API). */
const LOT = 100;

export class EspaceProf {
  /** cartes de l'établissement, par numéro */
  cartes = new Map<number, CarteServeur>();
  paquets: Paquet[] = [];
  classes: ClasseAtelier[] = [];
  eleves: EleveAtelier[] = [];
  max = { cartes: 10000, paquets: 300 };
  /** images dont on sait qu'elles sont déjà sur le serveur */
  private envoyees = new Set<string>();

  private constructor(
    readonly compte: { id: number; prenom: string; nom: string },
    private cache: CacheProf,
  ) {}

  private get cle() {
    return 'prof:' + this.compte.id;
  }

  /** Ouvre l'espace du compte enseignant connecté (lève une erreur sans réseau). */
  static async ouvrir(): Promise<EspaceProf> {
    const c = compteConnecte();
    if (!c) throw new Error('Personne n’est connecté.');
    imagesEnLigne();
    const cache = (await lireCache<CacheProf>('prof:' + c.id)) ?? { v: 1, depuis: null, cartes: {} };
    const e = new EspaceProf(c, cache);
    await e.rafraichir();
    return e;
  }

  /** Relit les cartes (seulement celles qui ont changé), les paquets, les classes et les élèves. */
  async rafraichir(): Promise<void> {
    const q = this.cache.depuis ? '?depuis=' + encodeURIComponent(this.cache.depuis) : '';
    const r = await appel<ReponseCartes>('GET', '/api/prof/leitner/cartes' + q);
    const vivantes = new Set(r.ids);
    for (const k of Object.keys(this.cache.cartes)) if (!vivantes.has(Number(k))) delete this.cache.cartes[Number(k)];
    for (const k of r.cartes) this.cache.cartes[k.id] = k;
    // une carte de la liste absente du cache (cache effacé à moitié) : on relit tout
    if (r.ids.some((id) => !this.cache.cartes[id]) && this.cache.depuis) {
      this.cache.depuis = null;
      return this.rafraichir();
    }
    this.cache.depuis = r.serveur;
    this.cartes = new Map(r.ids.map((id) => [id, this.cache.cartes[id]]));
    for (const k of this.cartes.values()) for (const ref of refsImages(k.recto, k.verso)) this.envoyees.add(ref);
    this.paquets = r.paquets;
    this.classes = r.classes;
    this.eleves = r.eleves;
    this.max = r.max;
    void ecrireCache(this.cle, this.cache);
  }

  /** Une carte du serveur sous la forme qu'attendent l'éditeur et les vignettes. */
  contenu(id: number): CardContent | null {
    const k = this.cartes.get(id);
    return k ? versContenu(k, AUTEUR_ETAB) : null;
  }

  elevesDe(classeId: number) {
    return this.eleves.filter((e) => e.classe_id === classeId);
  }

  /** Les paquets envoyés à cette classe, ou à certains de ses élèves. */
  paquetsDe(classeId: number) {
    const ids = new Set(this.elevesDe(classeId).map((e) => e.id));
    return this.paquets.filter((p) => p.classes.includes(classeId) || p.eleves.some((e) => ids.has(e)));
  }

  // ----- écritures -----

  /** Envoie les images des faces qui ne sont pas encore sur le serveur. */
  private async envoyerImages(faces: Face[]) {
    for (const ref of refsImages(...faces)) {
      if (this.envoyees.has(ref)) continue;
      const blob = await getImageBlob(ref);
      if (!blob) continue;
      await appel('POST', '/api/leitner/image', undefined, { brut: blob });
      this.envoyees.add(ref);
    }
  }

  private retenir(k: CarteServeur) {
    this.cartes.set(k.id, k);
    this.cache.cartes[k.id] = k;
  }

  /** Crée des cartes (avec leurs images) ; renvoie leurs numéros, dans l'ordre. */
  async creerCartes(liste: Array<{ front: Face; back: Face; tags?: string[] }>, progres?: (fait: number) => void): Promise<number[]> {
    const ids: number[] = [];
    for (let i = 0; i < liste.length; i += LOT) {
      const lot = liste.slice(i, i + LOT);
      await this.envoyerImages(lot.flatMap((c) => [c.front, c.back]));
      const corps = lot.map((c) => ({ recto: c.front, verso: c.back, tags: c.tags ?? [] }));
      const cartes =
        corps.length === 1
          ? [(await appel<{ carte: CarteServeur }>('PUT', '/api/prof/leitner/carte', corps[0])).carte]
          : (await appel<{ cartes: CarteServeur[] }>('POST', '/api/prof/leitner/cartes', { cartes: corps })).cartes;
      for (const k of cartes) {
        this.retenir(k);
        ids.push(k.id);
      }
      progres?.(ids.length);
    }
    void ecrireCache(this.cle, this.cache);
    return ids;
  }

  /** Corrige une carte : les élèves qui l'ont reçue voient la correction (sauf leur copie modifiée). */
  async modifierCarte(id: number, c: { front: Face; back: Face; tags?: string[] }) {
    await this.envoyerImages([c.front, c.back]);
    const r = await appel<{ carte: CarteServeur }>('PUT', '/api/prof/leitner/carte', {
      id,
      recto: c.front,
      verso: c.back,
      tags: c.tags ?? [],
    });
    this.retenir(r.carte);
    void ecrireCache(this.cle, this.cache);
  }

  /** Supprime une carte de l'établissement, y compris des boîtes des élèves. */
  async supprimerCarte(id: number) {
    try {
      await appel('DELETE', '/api/prof/leitner/carte/' + id);
    } catch (e) {
      if ((e as ErreurApi).statut !== 404) throw e;
    }
    this.cartes.delete(id);
    delete this.cache.cartes[id];
    for (const p of this.paquets) p.cartes = p.cartes.filter((k) => k !== id);
    void ecrireCache(this.cle, this.cache);
  }

  async envoyerPaquet(titre: string, cartes: number[], cible: Cible) {
    const r = await appel<{ id: number; paquets: Paquet[] }>('PUT', '/api/prof/leitner/paquet', { titre, cartes, ...cible });
    this.paquets = r.paquets;
    return r.id;
  }

  async retirerPaquet(id: number) {
    const r = await appel<{ paquets: Paquet[] }>('DELETE', '/api/prof/leitner/paquet/' + id);
    this.paquets = r.paquets;
  }

  // ----- suivi -----

  suivi(classeId: number) {
    return appel<SuiviClasse>('GET', '/api/prof/leitner/classe/' + classeId);
  }

  async reglage(classeId: number, regle: 'reset' | 'back') {
    await appel('PUT', `/api/prof/leitner/classe/${classeId}/reglages`, { regleErreur: regle });
  }

  /**
   * Retire une carte d'un élève qui n'a pas sa place (photo d'un camarade, information
   * personnelle) : effacée avec ses photos, sans rien toucher d'autre. Déjà partie : rien à faire.
   */
  async supprimerCarteEleve(eleveId: number, carteId: number) {
    try {
      await appel('DELETE', `/api/prof/leitner/eleve/${eleveId}/carte/${carteId}`);
    } catch (e) {
      if ((e as ErreurApi).statut !== 404) throw e;
    }
  }

  /** La boîte d'un élève, prête à être montrée en lecture seule. */
  async boiteEleve(id: number): Promise<{ user: User; classe: ClassRoom; contents: CardContent[]; states: CardState[] }> {
    const r = await appel<{
      eleve: { id: number; prenom: string; nom: string; classe: string | null };
      reglage: 'reset' | 'back';
      boite: Array<LigneBoite & { retiree: boolean }>;
      cartes: CarteServeur[];
    }>('GET', '/api/prof/leitner/eleve/' + id);
    const moi = 'eleve-' + id;
    const classe: ClassRoom = { id: 'classe-vue', name: r.eleve.classe ?? '', teacherId: '', errorRule: r.reglage };
    const user: User = { id: moi, name: r.eleve.prenom, role: 'student', classId: classe.id, color: COULEURS[id % COULEURS.length] };
    const contents = r.cartes.map((k) => versContenu(k, moi));
    const states = r.boite.filter((l) => !l.retiree).map((l) => versEtat(l, moi));
    return { user, classe, contents, states };
  }
}
