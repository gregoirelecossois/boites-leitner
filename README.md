# 🌸 Ma boîte à savoirs — boîtes de Leitner en 3D

Simulation cosy de boîtes de Leitner pour que les élèves révisent en autonomie,
avec un tableau de bord pour les enseignant·es.

```bash
npm install
npm run dev      # http://localhost:5173 (accessible aussi depuis une tablette du même réseau)
npm run build    # version de production dans dist/
```

## Ce qui est en place

**Élève**
- Boîte 3D à 6 compartiments (1 → 5 + « Acquis ✿ »), qui **s'allonge automatiquement** avec le nombre de cartes.
- Cartes 3D (avec épaisseur, coins arrondis, coin corné). Les cartes **à revoir aujourd'hui dépassent** de leur compartiment.
- **Glisser-déposer physique** (moteur Rapier) : la carte se balance en suivant le doigt, tombe, rebondit,
  puis se range d'elle-même. Chaque passage de séparation fait un petit « toc » et allume le compartiment survolé.
- Règle de Leitner appliquée au dépôt : vers la droite = réussite (une boîte à la fois, la carte est
  recalée si on saute des boîtes), vers la gauche = retour en boîte 1 (ou recul d'une boîte, au choix du prof).
  Une carte **n'avance que le jour de sa révision** : avant, elle reste dans sa boîte et l'appli indique
  quand elle reviendra. Les cartes acquises ✿ reviennent tous les 45 jours pour vérifier qu'elles sont toujours sues.
- Une carte tombée hors de la boîte **s'évapore** une fois immobile et revient dans son compartiment d'origine.
- Clic/toucher sur une carte → elle s'agrandit devant l'écran. Retourner : touche **F** / **Espace**, clic sur la
  carte agrandie, ou clic sur le **coin corné**. Puis « ✓ Je savais » (→) ou « ✗ Pas encore » (←).
- **Création de cartes** : bouton « + », pioche de cartes vierges ou clic sur un crayon de la table.
  Crayons de 7 couleurs, surligneur, gomme, 3 épaisseurs, texte tapé (taille automatique), photos
  (fichier, appareil photo du téléphone, glisser-déposer ou Ctrl+V), déplacer/agrandir, couleur du papier,
  annuler/rétablir. Les outils sont de petits objets 3D qui s'inclinent avec l'inertie ; la gomme s'écrase
  et perd des miettes.
- Décor : bonsaï en fleurs, chat endormi (caressez-le 🐾), café fumant, galets empilés, pétales qui tombent.
  Crayons et gomme de la table sont des objets physiques qu'on peut attraper, déplacer et lancer ; s'ils sortent
  de l'écran, ils s'évaporent et réapparaissent à leur place.
- Objets à cliquer, avec un effet de plus en plus fort si l'on enchaîne les clics, puis retour au calme :
  - **galets** : la pile vacille → le galet du haut fait un saut périlleux → les galets s'illuminent →
    la pile s'écroule (on peut alors pichenetter les galets)… puis se reconstruit toute seule ;
  - **café** : « tink » et onde à la surface → cœur dessiné dans la mousse → la vapeur fait des cœurs →
    ça bouillonne et la tasse tremble → ça déborde, flaque sur la table… qui s'évapore, et tout redevient normal.
- Bruitages doux synthétisés (aucun fichier) : sélection, prise, séparation, chute, rangement, retournement,
  crayon, gomme, réussite, évaporation, ronronnement.
- Musique d'ambiance au choix, **Zen** ou **Lo-Fi** (deux morceaux chacun, enchaînés en fondu, dans
  `public/music/`, liste dans `AMBIANCES` de `src/engine/audio.ts`). Elle démarre au premier geste et se met en
  pause quand l'onglet est caché. Les choix (ambiance, musique coupée, volumes) restent sur le poste.
- Tiroir de réglages : un petit bout d'onglet dépasse du bord droit, à toucher ou à tirer. Il contient
  l'ambiance, « Couper la musique », les volumes (musique, bruitages), le **mode Dys** (texte des cartes en
  OpenDyslexic, police sous licence OFL, retenu sur le poste) et le bouton pour sortir. Côté enseignant, les mêmes réglages
  sont dans la fenêtre ⚙️.

**Enseignant·e**
- Progrès par élève : répartition des cartes par boîte, cartes à revoir, activité sur 7 jours, taux de réussite,
  dernière activité, détail carte par carte, et « 👀 Boîte » pour voir la boîte de l'élève en lecture seule.
- Cartes les plus difficiles de la classe.
- Création de cartes avec le même éditeur, envoi à toute la classe ou à certains élèves : elles **tombent du
  ciel** dans la boîte 1 de l'élève à sa prochaine connexion.
- Import de cartes, gestion des classes et des élèves, règle d'erreur par classe, sauvegarde/restauration JSON.
- « 🎒 Ma boîte » : une boîte perso pour réviser de son côté, exactement comme un élève (création de cartes,
  révisions, tiroir de réglages). Elle est privée : ses cartes n'apparaissent ni dans les « Cartes de
  l'établissement » ni dans les statistiques des classes. En ligne, elle est enregistrée sur le serveur avec le
  compte de l'enseignant ; en mode libre, sur le poste. Le bouton du tiroir ramène au tableau de bord.

## Format d'import conseillé

**Un tableau à deux colonnes `recto | verso`.** C'est le format le plus simple à produire :

1. **Copier-coller depuis un tableur** (Excel, LibreOffice, Google Sheets) — le plus rapide : on sélectionne
   les deux colonnes, on colle dans la fenêtre d'import.
2. **Fichier CSV** (`;` ou `,`, guillemets gérés) — un modèle est téléchargeable dans la fenêtre d'import.
3. **Export Quizlet ou Anki** (texte tabulé) : reconnu tel quel, ce qui permet de récupérer des listes existantes.
4. **JSON** : `[{ "recto": "…", "verso": "…" }]`.

Colonnes facultatives : `image_recto`, `image_verso` (adresse web d'une image, ou image embarquée `data:image/webp;base64,…`), `tags`.
La première ligne d'en-tête est détectée automatiquement (recto/question/terme, verso/réponse/définition…).

## Organisation du code

```
src/
  config.ts              dimensions, compartiments, intervalles, couleurs
  data/
    types.ts             modèle (contenu de carte ≠ position de la carte chez l'élève)
    leitner.ts           règles : intervalles, cartes dues, déplacement autorisé
    repo.ts              dépôt en mémoire + données de démo
    db.ts                stockage (IndexedDB) derrière une interface StorageAdapter
    importer.ts          import CSV / tableur / Quizlet / Anki / JSON
  engine/
    game.ts              orchestration : boîte, cartes, saisie, zoom, évaporation, boucle
    physics.ts           Rapier + pilotage « ressort » des objets tenus
    box.ts               boîte qui grandit, séparations, colliders, étiquettes
    cardObject.ts        carte 3D (maillages, textures à la demande, animations)
    editor.ts            éditeur 3D (crayons, gomme, texte, photos)
    faceRenderer.ts      dessin d'une face de carte sur canvas
    decor.ts, props.ts   décor et outils physiques
    toys.ts              galets et tasse de café qui réagissent aux clics
    dissolve.ts          effet d'évaporation partagé (cartes et outils)
    audio.ts             bruitages Web Audio
  ui/                    accueil, interface élève, tableau de bord enseignant
```

## Pour la suite

- **Hébergement des données** : tout passe par `StorageAdapter` (`src/data/db.ts`) ; il suffira d'écrire un
  adaptateur serveur (Supabase, Firebase, API maison…) pour que profs et élèves partagent les données entre
  appareils. Aujourd'hui tout reste dans le navigateur (export/import JSON disponible).
- **Comptes** : l'accueil est un simple choix de prénom, sans mot de passe (à remplacer par une vraie connexion).
- **Poids** : Rapier est embarqué en base64 dans le JS (~5 Mo, ~1,9 Mo compressé) ; on pourra le charger à part.
