// Constantes globales du moteur (unités : 1 = largeur d'une carte)

export const CARD = {
  W: 1.0, // largeur
  H: 0.64, // hauteur
  T: 0.014, // épaisseur
  R: 0.05, // rayon des coins
};

export const COMPARTMENTS = [
  { label: '1', name: 'Tous les jours', color: '#f6b3c2', interval: 1 },
  { label: '2', name: 'Tous les 2 jours', color: '#f8cba3', interval: 2 },
  { label: '3', name: 'Tous les 4 jours', color: '#f3e19b', interval: 4 },
  { label: '4', name: 'Chaque semaine', color: '#b8dfbf', interval: 7 },
  { label: '5', name: 'Toutes les 2 semaines', color: '#b5d3ef', interval: 14 },
  { label: '✿', name: 'Acquis', color: '#d6c3ef', interval: 45 },
];
export const ACQUIS = COMPARTMENTS.length - 1;

export const BOX = {
  compInnerW: CARD.W + 0.16,
  wallT: 0.05,
  wallH: 0.4,
  floorT: 0.06,
  frontZ: 1.3, // face avant extérieure (fixe : la boîte grandit vers l'arrière)
  spacing: 0.034, // écart entre deux cartes rangées
  minDepth: 1.1,
  margin: 0.24,
  lean: -0.16, // inclinaison des cartes rangées (rad)
  dueRaise: 0.15, // les cartes à réviser dépassent
  maxVisiblePerComp: 40,
};

export const PHYS = {
  gravity: -16,
  cardDensity: 1.0,
  linearDamping: 0.35,
  angularDamping: 0.9,
};

export const PALETTE = {
  ink: '#4a3a4f',
  paper: '#fffaf2',
  table: '#ecd3bb',
  boxWood: '#f3e3cf',
  boxPaint: '#cfe6dc',
  pink: '#f6b8c9',
};

export const PENCIL_COLORS = [
  { name: 'Prune', value: '#4a3a4f' },
  { name: 'Framboise', value: '#e0607e' },
  { name: 'Mandarine', value: '#f08a4b' },
  { name: 'Miel', value: '#e8b931' },
  { name: 'Sauge', value: '#5aa46b' },
  { name: 'Lagon', value: '#4a8fd0' },
  { name: 'Lavande', value: '#8b6cc9' },
];
