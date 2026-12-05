# Brancher « Ma boîte à savoirs » sur le serveur de l'atelier

Plan rédigé le 4 décembre 2026. **Étapes 1 à 5 faites, étape 6 en cours** (branche `feat/etape1-volume` ici, `feat/leitner-api` dans le dépôt de l'atelier) ; choix du § 7 validés.

**Objectif** : chaque élève retrouve sa boîte sur n'importe quel poste, avec ses identifiants de
l'atelier informatique ; l'enseignant suit ses classes et leur envoie des paquets de cartes.
**Dimensionnement** : 4 classes × 16 élèves, sur plusieurs années, dans le plan Free alwaysdata
(1 Go disque, 256 Mo RAM, 0,25 CPU — 13 Mo occupés aujourd'hui).

---

## 1. Principes

- **Une seule connexion.** Leitner et l'atelier sont publiés sous `gregoirelecossois.github.io` :
  même origine, donc même `atl_session`. Un élève connecté à l'atelier ouvre sa boîte sans rien
  retaper. Sinon, c'est l'écran de connexion de l'atelier qui s'affiche (copie de
  `scripts/compte.js` / `store.js` / `config.js`, synchronisée comme pour « Le PC »).
- **Une seule API.** Pas de second serveur : un module `api/leitner.js` dans le dépôt de l'atelier,
  branché dans la table `ROUTES` de `server.js`. Mêmes sessions, mêmes établissements, mêmes
  classes, même cloisonnement (`sessionProf()` → 404 hors établissement).
- **Les classes et les élèves se gèrent dans `prof.html`**, pas dans Leitner. En mode en ligne,
  Leitner masque sa propre gestion des classes et renvoie vers le tableau de bord.
- **Le mode local reste intact** : `file://`, « mode libre » et invité continuent de stocker dans
  IndexedDB, comme aujourd'hui.
- **Durée de vie = celle du compte.** Toutes les données élève sont en `on delete cascade` sur
  `comptes` : la « 🎓 Nouvelle année » et le plafond de 60 mois les effacent avec le compte.
  C'est ce qui empêche le volume de grossir indéfiniment.

## 2. Les trois garde-fous de volume

### a) Traits de crayon arrondis — à faire, gain ×2,7 sans perte visible
Mesuré le 4 déc. 2026 dans l'appli (rendu réel de `faceRenderer`, face de 2 400 points écrite à la
main) : **140 Ko → 51 Ko** en JSON. Coordonnées à 4 décimales (1/10 000 de largeur de carte =
0,1 px sur la texture 1024 px), pression à 2 décimales. Comparaison pixel à pixel : seuls des
pixels isolés de bord de trait changent ; à l'œil, même zoomé ×5, les deux dessins sont identiques.
PostgreSQL compresse ensuite tout seul les grosses valeurs (TOAST) : ~15–25 Ko stockés.

Sans arrondi, une face écrite à la main pèse autant qu'une photo : c'est le premier poste de
volume si les élèves écrivent leurs cartes au stylet. L'arrondi se fait **à la fin du trait**,
dans l'éditeur : ce qu'on voit à l'écran est exactement ce qui est enregistré.

### b) Images allégées et rangées à part
- Réduction à **800 px** de grand côté, **WebP qualité 0,8** (repli JPEG 0,8) : ~40–70 Ko, contre
  ~250 Ko aujourd'hui (1000 px JPEG 0,85, encodé en base64 dans la carte).
- Stockées dans leur propre table, en binaire (`bytea`, pas de base64 : −25 %), **dédoublonnées
  par empreinte SHA-256** : une image envoyée à 3 classes n'existe qu'une fois.
- La carte ne contient plus que `src: "img:<empreinte SHA-256>"` — la même référence en local et sur le serveur, donc rien à réécrire au passage en ligne. Le navigateur télécharge l'image une seule fois
  (avec le jeton), puis la garde dans IndexedDB : une image ne change jamais.
- Plafonds réglables dans `~/api/.env` : 150 Ko par image, **8 Mo par élève**, 400 Mo pour toute la
  table. Plafond atteint → l'ajout de photo est refusé avec un message clair ; réviser, créer des
  cartes texte/dessin et les jeux de l'atelier continuent.

### c) Historique des révisions purgé à 12 mois
Comme le `journal` de l'atelier. Les statistiques du prof (7 jours, taux de réussite) n'utilisent
que le récent ; les compteurs `vues / ok / ko` de chaque carte restent, eux, pour toujours.

### Estimation après garde-fous (64 élèves)
| Poste | Par an |
|---|---|
| Cartes du prof (1 200, dont 20 % illustrées) | ~15 Mo |
| Cartes d'élèves (100 par élève, moitié manuscrites) | ~15–25 Mo |
| Photos d'élèves (20 par élève) | ~50–80 Mo |
| Boîtes + historique 12 mois | ~25 Mo |
| **Total** | **~100–150 Mo/an**, plafonné par la purge des départs |

Régime stable sur plusieurs années : **~300–400 Mo sur 1 Go**. Mémoire et CPU : la 3D tourne
chez l'élève ; le serveur ne lit et n'écrit que de petits JSON et sert des images une seule fois
par poste.

## 3. Schéma (ajouté à `api/schema.sql`, tout en `if not exists`)

| Table | Rôle |
|---|---|
| `leitner_cartes` | contenu d'une carte (recto/verso jsonb, tags). `etablissement_id`, `auteur_id`, `proprietaire_id` (null = carte du prof, appartient à l'établissement comme les modèles MakeCode ; sinon carte d'élève, cascade) |
| `leitner_paquets` / `leitner_paquets_cartes` | paquets de cartes préparés par le prof |
| `leitner_paquets_classes` / `leitner_paquets_eleves` | à qui un paquet est envoyé (classe entière ou certains élèves) |
| `leitner_boites` | une ligne par (élève, carte) : boîte 0–5, échéance, ordre, vues/ok/ko, `retiree` (carte supprimée par l'élève, ne revient pas) |
| `leitner_revisions` | historique daté, purgé à 12 mois |
| `leitner_images` | binaire, type, taille, empreinte, `etablissement_id`, `proprietaire_id` |
| `leitner_reglages_classes` | règle d'erreur par classe (retour en boîte 1 / recul d'une boîte) |

## 4. Routes

**Élève**
- `GET  /api/leitner/boite` — boîte + contenus + cartes nouvellement envoyées (elles « tombent du
  ciel » dans la boîte 1, comme aujourd'hui).
- `PUT  /api/leitner/revisions` — lot de déplacements (envoi différé, comme `store.js`).
- `PUT  /api/leitner/carte`, `DELETE /api/leitner/carte/:id` — ses propres cartes ; retirer une
  carte du prof de sa boîte.
- `POST /api/leitner/image`, `GET /api/leitner/image/:id`.

**Enseignant** (portée établissement via `sessionProf()`)
- `GET /api/prof/leitner/classe/:id` — progrès par élève, cartes les plus difficiles.
- `GET /api/prof/leitner/eleve/:id` — boîte d'un élève en lecture seule (« 👀 Boîte »).
- `DELETE /api/prof/leitner/eleve/:id/carte/:carte` — retire une carte écrite par l'élève qui n'a
  pas sa place, avec ses photos (effacées aussitôt), journalisé (ajouté le 5 déc. 2026).
- Paquets : lister, créer/modifier, envoyer à une classe ou à des élèves, retirer.
- `PUT /api/prof/leitner/classe/:id/reglages`.

Les routes `:id` sont numériques, comme toutes celles de l'API ; l'image fera exception (`/api/leitner/image/<empreinte>`, 64 caractères hexadécimaux) : `trouverRoute()` devra accepter ce motif-là.

## 5. Étapes

1. ✅ **Leitner, sans serveur** (fait le 4 déc. 2026) — `src/data/compact.ts` arrondit les traits à
   chaque enregistrement de carte ; `prepareImage()` réduit à 800 px en WebP et range l'image dans
   `src/data/imageStore.ts` (base IndexedDB à part, SHA-256 avec repli JS hors contexte sécurisé) ;
   ménage des images orphelines au démarrage ; la sauvegarde JSON (version 2) embarque les images.
   Mesuré : photo réelle 30 → 7 Ko, photo très bruitée 330 → 108 Ko, carte 347 → 6 Ko hors image.
   Pas de conversion des cartes existantes : ce n'étaient que des exemples.
2. ✅ **API atelier** (fait le 4 déc. 2026, branche `feat/leitner-api` du dépôt de l'atelier, non
   déployée) — 9 tables `leitner_*` à la fin de `api/schema.sql`, 15 routes dans `api/leitner.js`,
   branchées dans `server.js` (réponse binaire pour les images, paramètre `:empreinte`), purge
   nocturne, `leitner.js` ajouté à `FICHIERS_SUIVIS` et aux deux lignes `curl` du README (§ 2.9
   nouveau), réglages dans `.env.example`. Commentaire « 100 Mo » corrigé ; `MC_TABLE_MAX_MO`
   laissé à 40 Mo, largement suffisant.
   Testé sur une vraie base PostgreSQL (PGlite) : 68 vérifications (livraison des paquets, cache
   « depuis », révisions, copie d'une carte du prof, quotas, images, cloisonnement entre
   établissements, suppression d'un élève en cascade) + la purge nocturne. Ce que les essais ont
   corrigé : conflit de types SQL à l'envoi d'image, quota décimal dans `.env`, image trop
   lourde qui coupait la connexion au lieu d'un 413, heure de référence du cache lue trop tôt.
   *Différences avec le § 4* : `POST /api/prof/leitner/cartes` (import en lot, 100 par envoi) en
   plus ; `GET /api/prof/leitner/cartes` et `GET /api/leitner/boite` acceptent `?depuis=` pour ne
   renvoyer que les cartes modifiées ; une révision porte l'état obtenu (boîte, échéance) calculé
   par le navigateur, le serveur ne fait que borner les valeurs.
3. ✅ **Leitner en ligne, côté élève** (fait le 4 déc. 2026) — `src/data/online.ts` : la file
   d'envoi au serveur prend la place d'IndexedDB derrière le `Repo` (`repo.loadOnline`), le moteur
   et l'interface n'ont pas changé. Chaque écriture devient une opération gardée sur le poste
   (cache IndexedDB `leitner-en-ligne`, une entrée par compte) jusqu'à ce que le serveur l'accepte :
   révisions groupées par lots, nouvelle carte précédée de ses photos, copie d'une carte du prof
   (`origine`), retrait. Coupure réseau → pastille 📴, nouvel essai de 3 s à 60 s, rien n'est
   perdu ; page fermée → les révisions partent en `keepalive`. Au démarrage : la file part
   d'abord, puis `GET /boite?depuis=` ; sans réseau, la boîte s'ouvre depuis le cache.
   Connexion : `public/atelier/` (copie de `config.js`, `store.js`, `compte.js` par
   `npm run sync:atelier`) ; `store.js` expose désormais `adresse()`, `jeton()`,
   `sessionExpiree()` et `compte.js` `AtlCompte.ouvrir()` (dépôt de l'atelier, non commité).
   Élève connecté → sa boîte s'ouvre directement ; en sortant : rouvrir, se déconnecter, ou
   « mode libre » (local, pour l'onglet). Non connecté : « Je suis élève » ouvre la connexion de
   l'atelier ; « enseignant·e » reste local jusqu'à l'étape 4.
   Essayé dans le navigateur contre l'API sur PGlite : paquet de la 5A qui tombe du ciel,
   3 révisions (compteurs et historique identiques côté prof), carte avec photo, copie modifiée
   d'une carte du prof, retrait, révision hors ligne → rechargement hors ligne → envoi au retour
   du serveur (avec son heure d'origine), correction du prof reçue par `?depuis=`, nouveau poste
   (cache vide : tout est relu, la photo téléchargée), mode libre, déconnexion.
   *Essai local* : `localStorage.leitner_api_dev = 'http://127.0.0.1:8399'` (localhost seulement).
   *À savoir* : le cache de la boîte reste sur le poste après déconnexion (comme celui de
   l'atelier) ; il n'est lu qu'une fois le même compte reconnecté.
4. ✅ **Leitner en ligne, côté enseignant** (fait le 4 déc. 2026) — un compte « prof » connecté
   arrive sur `src/ui/teacherOnline.ts`, nourri par `src/data/onlineProf.ts` (appels directs à
   l'API, pas de Repo ; cartes de l'établissement en cache avec `?depuis=`). Mêmes écrans que le
   tableau de bord local : onglets = classes de l'atelier, suivi calculé par le serveur
   (répartition, à revoir, 7 jours, réussite, cartes difficiles), règle d'erreur, « Détails » et
   « 👀 Boîte » d'un élève en lecture seule, paquets envoyés (voir, ne plus distribuer). Créer une
   carte et Importer (fenêtre d'import partagée avec le mode local) : on choisit d'abord à qui
   envoyer, puis images → cartes (par lots de 100) → paquet. Nouveau : **🗂 Cartes de
   l'établissement**, la banque commune (recherche, corriger, supprimer, cocher et envoyer à une
   autre classe). Pas de gestion des classes ni des élèves ici : lien vers `prof.html`.
   Sans compte (ou en « mode libre »), le tableau de bord local reste celui d'avant.
   **Pas de bouton « Envoyer mes cartes locales »** : les cartes locales n'étaient que des
   exemples (décision du 4 déc.) ; l'import CSV / tableau collé suffit.
   Essayé dans le navigateur contre l'API sur PGlite : suivi de la 5A conforme aux révisions de
   Léa, détails et boîte en lecture seule, règle « recule d'une boîte » (lue ensuite par la boîte
   de l'élève), carte avec photo envoyée à une seule élève, correction d'une carte (reçue par les
   élèves), suppression (sortie des boîtes et du paquet), sélection de la banque envoyée à la 5B,
   import de 3 cartes ; vérifié ensuite élève par élève ce que chacun reçoit.
5. ✅ **Lien depuis `prof.html`** (fait le 4 déc. 2026) — bouton « 🌸 Boîtes de Leitner » dans la
   barre du tableau de bord de l'atelier ; il suit le filtre de classe (`?classe=<id>`), et Leitner
   s'ouvre directement sur cette classe. Adresse dans `scripts/config.js` de l'atelier (`leitner`,
   vide → bouton caché), recopiée ici par `npm run sync:atelier`. Essayé : `prof.html` servi en
   local sur l'API d'essai → lien sur la 5B → Leitner ouvert sur l'onglet 5B.
6. **Mise en service** — ✅ API déployée le 5 déc. 2026 (empreinte vérifiée), Leitner publié sur
   GitHub Pages ; ✅ poste partagé : la copie locale d'un élève est effacée à sa déconnexion
   (`nettoyerPoste`) ; ✅ registre et mention aux familles mis à jour (voir § 6). Reste : essai
   avec une classe, puis les autres.

## 6. Hors code

- ✅ **Registre des traitements** (5 déc. 2026, `documents-rgpd/` de l'atelier, hors dépôt) : § 5.7
  « Boîte à savoirs », durées, droits, sécurité, AIPD, points d'attention ; version du 5 oct. rangée
  dans `anciennes-versions/`. **Mention aux familles** : partie « La boîte à savoirs » ; sa version
  courte est aussi celle de la fenêtre de connexion (`scripts/compte.js` de l'atelier).
- Consigne aux élèves avant la première séance : ni photo de personne, ni information personnelle
  sur les cartes. L'enseignant ne peut pas modifier une carte d'élève, mais il peut la **retirer**
  (« 🗑 Retirer cette carte » dans la boîte de l'élève) : effacée avec ses photos, journalisé.

## 7. Choix validés le 4 déc. 2026

1. Les cartes du prof appartiennent à l'**établissement** (un collègue peut les réutiliser), comme
   les modèles MakeCode.
2. Une carte du prof corrigée après envoi est **mise à jour chez les élèves**, sauf s'ils en ont
   fait leur propre copie modifiée.
3. Les élèves peuvent **ajouter des photos**, dans la limite de 8 Mo chacun.
4. Le prof voit les **cartes créées par ses élèves** (lecture seule). Complété le 5 déc. 2026 : il
   peut retirer une carte qui n'a pas sa place (RGPD : agir sans supprimer le compte).
