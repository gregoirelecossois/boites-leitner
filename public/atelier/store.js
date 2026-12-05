/* Stockage partagé de l'atelier informatique — cache local et synchronisation en ligne.
 *
 * Fichier PARTAGÉ, chargé EN PREMIER dans le <head> des 7 pages : avant le petit script
 * qui applique le mode dys, avant scripts/badges.js, avant le code de jeu. Tout le reste
 * part du principe que window.Store existe déjà et répond de façon SYNCHRONE — c'est la
 * condition pour que rien ne change dans le code des ateliers, qui appelait jusqu'ici un
 * objet `store` local identique dans chacun des six fichiers.
 *
 * Trois modes, décidés au chargement :
 *
 *   LOCAL   scripts/config.js ne donne pas d'API, ou la page est ouverte en file://.
 *           get/set/del tapent directement dans localStorage : comportement d'avant,
 *           au caractère près. L'atelier reste utilisable sans réseau, sur clé USB.
 *
 *   INVITÉ  une API est configurée mais personne n'est connecté. Idem LOCAL : la
 *           progression reste sur le poste. C'est le mode « je teste » / « pas encore
 *           de compte », et scripts/compte.js le signale à l'élève.
 *
 *   COMPTE  un élève est connecté. La vérité vit alors en mémoire (`mem`), doublée
 *           d'un cache localStorage nommé par élève (`atl_data_<id>`) pour que la page
 *           démarre instantanément et survive à une coupure réseau, et poussée vers le
 *           serveur par petits paquets (voir « envoi différé » plus bas).
 *
 * Pourquoi un cache nommé par élève plutôt que les clés brutes : deux élèves qui se
 * suivent sur le même poste ne doivent JAMAIS voir la progression l'un de l'autre, et
 * la progression « invité » du poste ne doit pas se mélanger à celle d'un compte.
 *
 * Ordre de vérité au démarrage : cache → écran visible tout de suite ; puis le serveur
 * répond et complète. On ne recharge la page QUE pendant l'amorçage bloquant (premier
 * passage d'un élève sur ce poste, page encore masquée) : jamais en cours de partie,
 * un rechargement ferait perdre la mission commencée.
 *
 * API publique (window.Store) :
 *   get(k) / set(k,v) / del(k)   l'API historique, synchrone (celle des ateliers)
 *   wipe(prefixe)                efface toutes les clés d'un préfixe (« Reset complet »)
 *   snapshot()                   copie de tout ce qui est rangé, pour inspection
 *   enLigne()                    une API est-elle configurée ?
 *   eleve()                      {id, identifiant, prenom, nom, classe, role,
 *                                etablissement} ou null — tel que le serveur l'a renvoyé
 *   connexion(identifiant, mdp, {rechargement})  Promise → {eleve} — avec `rechargement`,
 *                                la page se recharge ensuite : plus rien ne s'écrit d'ici là
 *   deconnexion()                Promise
 *   changerMdp(nouveau, ancien)  Promise → {eleve} (l'élève choisit son mot de passe)
 *   pousser()                    force l'envoi immédiat des changements en attente
 *   etat()                       'local' | 'invite' | 'ok' | 'envoi' | 'hors-ligne' | 'expire'
 *   serveurLu()                  la lecture du démarrage est-elle revenue ? (vrai sans compte)
 *                                Une page qui attend `store:maj` doit d'abord poser cette
 *                                question : avec un serveur rapide, l'événement peut être
 *                                parti avant que son code ne soit chargé.
 *   surEtat(cb)                  s'abonne aux changements d'état (rappelé aussitôt)
 *
 * Pour une application qui partage les comptes ET appelle ses propres routes de l'API
 * (« Ma boîte à savoirs », dépôt boites-leitner, routes /api/leitner/*) :
 *   adresse()                    adresse de l'API ('' en mode local)
 *   jeton()                      jeton de la session ouverte, ou null
 *   sessionExpiree()             le serveur a refusé le jeton (401) : on retombe en mode
 *                                invité exactement comme si l'atelier l'avait constaté
 */
window.Store = (function(){
'use strict';

/* ---------------------------------------------------------------------------
   1. Mode de fonctionnement
   --------------------------------------------------------------------------- */
var CFG   = window.ATELIER_CONFIG || {};
var API   = (location.protocol === 'file:') ? '' : String(CFG.api || '').replace(/\/+$/, '');
var CLOUD = !!API;

/* Les clés qui appartiennent à l'élève et le suivent de poste en poste. Tout le reste
   (clés d'un autre script, essais divers) reste strictement local au navigateur.
   ⚠ Liste jumelle de PREFIXES dans api/server.js : les deux doivent bouger ensemble.
   `pc_` appartient à l'application « Le PC », qui charge ce même fichier.
   `comp_` : évaluations posées par le professeur (suivi des compétences). L'élève les
   reçoit pour les afficher ; le serveur écarte toute écriture qui viendrait de lui. */
var PREFIXES = ['ms_','kb_','tt_','df_','nv_','ml_','pc_','badges_','a11y_','comp_'];
function aMoi(k){
  for(var i=0;i<PREFIXES.length;i++) if(k.indexOf(PREFIXES[i])===0) return true;
  return false;
}

var CLE_SESSION = 'atl_session';
var CLE_CACHE   = 'atl_data_';      /* + identifiant numérique de l'élève */

/* ---------------------------------------------------------------------------
   2. Accès brut au localStorage — toujours enveloppé : certaines configurations
      (file://, navigation privée verrouillée, quota plein) le font lever.
   --------------------------------------------------------------------------- */
var repli = {};   /* dernier filet quand localStorage est indisponible */

function brutGet(k){ try{ var v=localStorage.getItem(k); return v===null?(k in repli?repli[k]:null):v; }catch(e){ return (k in repli)?repli[k]:null; } }
function brutSet(k,v){ repli[k]=v; try{ localStorage.setItem(k,v); }catch(e){} }
function brutDel(k){ delete repli[k]; try{ localStorage.removeItem(k); }catch(e){} }
function brutCles(){
  var out=[], k;
  try{ for(k in localStorage) if(Object.prototype.hasOwnProperty.call(localStorage,k)) out.push(k); }catch(e){}
  for(k in repli) if(out.indexOf(k)<0) out.push(k);
  return out;
}

/* ---------------------------------------------------------------------------
   3. Session
   --------------------------------------------------------------------------- */
/* `eleve` est recopié tel quel depuis la réponse du serveur : c'est lui qui décide de ce
   qu'il y met (dont `role` et `etablissement`), et une liste de champs tenue ici en
   double se serait tôt ou tard mise à en perdre un en silence. */
var session = null;   /* {jeton, eleve:{id,identifiant,prenom,nom,classe,role,etablissement}} */

(function chargerSession(){
  if(!CLOUD) return;
  try{
    var s = JSON.parse(brutGet(CLE_SESSION)||'null');
    if(s && s.jeton && s.eleve && s.eleve.id) session = s;
  }catch(e){}
})();

function poserSession(s){
  session = s;
  if(s) brutSet(CLE_SESSION, JSON.stringify(s)); else brutDel(CLE_SESSION);
}

/* ---------------------------------------------------------------------------
   4. Données
   `mem` n'existe qu'en mode COMPTE. Ailleurs il vaut null et get/set/del tapent
   directement dans localStorage, exactement comme avant l'arrivée des comptes.
   --------------------------------------------------------------------------- */
var mem = null;
var versionServeur = 0;
var sale = {};      /* clés modifiées, pas encore acceptées par le serveur */
var supprimees = {};

function cleCache(){ return CLE_CACHE + (session ? session.eleve.id : '0'); }

function lireCache(){
  try{
    var c = JSON.parse(brutGet(cleCache())||'null');
    if(c && typeof c.d === 'object' && c.d){ versionServeur = c.v|0; return c.d; }
  }catch(e){}
  return null;
}
function ecrireCache(){
  if(!mem) return;
  brutSet(cleCache(), JSON.stringify({ v: versionServeur, d: mem, t: Date.now() }));
}

var cacheAuDemarrage = null;
if(CLOUD && session){
  cacheAuDemarrage = lireCache();
  mem = cacheAuDemarrage || {};
}

/* ---------------------------------------------------------------------------
   5. Amorçage bloquant
   Premier passage d'un élève sur ce poste : aucun cache, le jeu démarrerait au
   niveau 1 avant que le serveur n'ait répondu. On masque la page le temps de la
   réponse (4 s maximum, on ne bloque jamais un élève sur un réseau capricieux).
   --------------------------------------------------------------------------- */
var amorcageBloquant = !!(CLOUD && session && !cacheAuDemarrage);
var masqueOte = false;

/* Tant que cet indicateur est faux, on ne SAIT PAS où en est l'élève : ni cache, ni
   réponse du serveur. Les ateliers, eux, démarrent quand même et écrivent aussitôt
   leurs valeurs par défaut (ms_curlevel=1, etc.). Ces écritures-là ne doivent ni
   partir vers le serveur, ni survivre à l'hydratation — sans quoi un élève arrivant
   sur un poste neuf verrait sa progression remise à zéro par son propre démarrage. */
var baseConnue = !amorcageBloquant;

/* Vrai tant que la lecture du serveur, au démarrage, n'est pas revenue — même quand le
   cache du poste existe (baseConnue). Ce cache peut être ancien, ou ne pas contenir une
   clé : la page y écrit alors aussitôt sa valeur par défaut (ms_curlevel=1, la
   progression vide de « Le PC »…). Partie au bout de 2,5 s, cette écriture écrasait la
   vraie progression dès que le serveur mettait un peu de temps à se réveiller. Pendant
   la lecture, on garde donc les écritures sans les envoyer ; à la réponse, le serveur
   l'emporte sur toute clé qu'il connaît (cf. appliquerServeur). */
var lectureEnCours = !!(CLOUD && session);

/* Vrai entre une connexion suivie d'un rechargement (la pastille) et ce rechargement.
   La page affiche encore ce qu'elle avait chargé SANS compte — la partie du poste, ou
   rien. Si elle réagit à la connexion (« Le PC » recopie le prénom du compte, ce qui
   réécrit toute sa progression), cette écriture partait sur le compte au départ de la
   page et effaçait sa vraie progression : visible dès qu'un réseau lent laisse à la page
   le temps de réagir avant le rechargement. Plus rien ne s'écrit donc d'ici là. */
var fige = false;

if(amorcageBloquant){
  try{
    var st = document.createElement('style');
    st.id = 'atl-boot-style';
    st.textContent =
      'html.atl-boot body{visibility:hidden!important}'+
      'html.atl-boot::before{content:"Chargement de ta progression…";position:fixed;inset:0;z-index:2147483647;'+
        'display:flex;align-items:center;justify-content:center;background:#f4f7fb;color:#22303f;'+
        'font-family:"Nunito",system-ui,sans-serif;font-weight:800;font-size:1.05rem}';
    (document.head||document.documentElement).appendChild(st);
    document.documentElement.classList.add('atl-boot');
  }catch(e){ amorcageBloquant = false; }
  setTimeout(oterMasque, 4000);
}
function oterMasque(){
  if(masqueOte) return; masqueOte = true;
  try{
    document.documentElement.classList.remove('atl-boot');
    var st = document.getElementById('atl-boot-style');
    if(st && st.parentNode) st.parentNode.removeChild(st);
  }catch(e){}
}

/* ---------------------------------------------------------------------------
   6. API de stockage — synchrone, c'est tout l'intérêt
   --------------------------------------------------------------------------- */
function get(k){
  if(mem) return Object.prototype.hasOwnProperty.call(mem,k) ? mem[k] : null;
  return brutGet(k);
}

function set(k,v){
  if(fige) return;
  v = String(v);
  if(mem){
    if(mem[k] === v) return;
    mem[k] = v; delete supprimees[k];
    if(!baseConnue) return;          /* démarrage à vide : écriture volatile */
    ecrireCache();
    if(aMoi(k)){ sale[k] = true; programmerEnvoi(); }
  }else{
    brutSet(k,v);
  }
}

function del(k){
  if(fige) return;
  if(mem){
    if(!Object.prototype.hasOwnProperty.call(mem,k) && !sale[k]) return;
    delete mem[k]; delete sale[k];
    if(!baseConnue) return;
    ecrireCache();
    if(aMoi(k)){ supprimees[k] = true; programmerEnvoi(); }
  }else{
    brutDel(k);
  }
}

/* Efface toutes les clés d'un préfixe. Balayage par préfixe et non par liste : une
   liste finit toujours par oublier une clé ajoutée plus tard. */
function wipe(pfx){
  if(fige) return;
  var i, k;
  if(mem){
    var touche = false;
    for(k in mem) if(Object.prototype.hasOwnProperty.call(mem,k) && k.indexOf(pfx)===0){
      delete mem[k];
      if(aMoi(k) && baseConnue){ supprimees[k]=true; delete sale[k]; }
      touche = true;
    }
    if(touche && baseConnue){ ecrireCache(); programmerEnvoi(); }
  }else{
    var cles = brutCles();
    for(i=0;i<cles.length;i++) if(cles[i].indexOf(pfx)===0) brutDel(cles[i]);
  }
}

function snapshot(){
  var out = {}, k, cles, i;
  if(mem){
    for(k in mem) if(Object.prototype.hasOwnProperty.call(mem,k)) out[k]=mem[k];
  }else{
    cles = brutCles();
    for(i=0;i<cles.length;i++) if(aMoi(cles[i])) out[cles[i]] = brutGet(cles[i]);
  }
  return out;
}

/* ---------------------------------------------------------------------------
   7. État visible (scripts/compte.js affiche la pastille correspondante)
   --------------------------------------------------------------------------- */
var etatCourant = !CLOUD ? 'local' : (session ? 'ok' : 'invite');
var abonnes = [];

function etat(){ return etatCourant; }
function poserEtat(e){
  if(e === etatCourant) return;
  etatCourant = e;
  for(var i=0;i<abonnes.length;i++){ try{ abonnes[i](e); }catch(err){} }
}
function surEtat(cb){
  if(typeof cb !== 'function') return;
  abonnes.push(cb);
  try{ cb(etatCourant); }catch(e){}
}

/* ---------------------------------------------------------------------------
   8. Réseau
   --------------------------------------------------------------------------- */
function req(methode, chemin, corps, opts){
  opts = opts || {};
  var init = { method: methode, headers: {}, cache: 'no-store' };
  if(session && session.jeton) init.headers['Authorization'] = 'Bearer ' + session.jeton;
  if(corps !== undefined){ init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(corps); }
  if(opts.keepalive) init.keepalive = true;
  /* Une lecture qui ne revient jamais retiendrait les écritures indéfiniment : au-delà
     du délai, on abandonne comme pour une panne réseau. */
  if(opts.delai && typeof AbortController === 'function'){
    var ctrl = new AbortController();
    init.signal = ctrl.signal;
    setTimeout(function(){ ctrl.abort(); }, opts.delai);
  }

  return fetch(API + chemin, init).then(function(rep){
    return rep.text().then(function(txt){
      var j = null;
      try{ j = txt ? JSON.parse(txt) : {}; }catch(e){ j = {}; }
      if(!rep.ok){
        var err = new Error(j.erreur || ('HTTP ' + rep.status));
        err.statut = rep.status;
        throw err;
      }
      return j;
    });
  });
}

/* Session refusée par le serveur (expirée, compte supprimé ou désactivé) : on
   retombe proprement en mode invité plutôt que d'insister avec un jeton mort. */
function sessionPerdue(){
  lectureEnCours = false;
  poserSession(null);
  mem = null; sale = {}; supprimees = {}; baseConnue = true;
  poserEtat('expire');
  oterMasque();
}

/* ---------------------------------------------------------------------------
   9. Envoi différé
   Un élève enchaîne les missions vite : on regroupe les écritures (2,5 s de calme)
   sans jamais laisser passer plus de 15 s sans point de sauvegarde, et on vide la
   file au moment où la page se ferme (keepalive : la requête survit à la fermeture).
   --------------------------------------------------------------------------- */
var ATTENTE = 2500, PLAFOND = 15000;
var minuteur = null, premierSale = 0, enVol = false, aRefaire = false, echecs = 0;

function riens(){
  var k;
  for(k in sale) if(sale[k]) return false;
  for(k in supprimees) if(supprimees[k]) return false;
  return true;
}

function programmerEnvoi(){
  if(!mem || !session) return;
  if(lectureEnCours) return;   /* rien ne part avant d'avoir lu le serveur */
  if(!premierSale) premierSale = Date.now();
  poserEtat('envoi');
  var reste = Math.max(0, Math.min(ATTENTE, premierSale + PLAFOND - Date.now()));
  if(minuteur) clearTimeout(minuteur);
  minuteur = setTimeout(envoyer, reste);
}

function envoyer(opts){
  opts = opts || {};
  if(minuteur){ clearTimeout(minuteur); minuteur = null; }
  if(!mem || !session || lectureEnCours || fige) return Promise.resolve();
  if(riens()){ premierSale = 0; poserEtat('ok'); return Promise.resolve(); }
  if(enVol){ aRefaire = true; return Promise.resolve(); }

  var majs = {}, dels = [], k;
  for(k in sale) if(sale[k] && Object.prototype.hasOwnProperty.call(mem,k)) majs[k] = mem[k];
  for(k in supprimees) if(supprimees[k]) dels.push(k);

  enVol = true;
  return req('PUT', '/api/progression', { majs: majs, suppressions: dels }, opts)
    .then(function(r){
      /* On ne vide QUE ce qui vient de partir : une écriture arrivée pendant le
         vol reste marquée sale et repartira au tour suivant. */
      for(var k2 in majs) if(sale[k2] && mem[k2] === majs[k2]) delete sale[k2];
      for(var i=0;i<dels.length;i++) if(!Object.prototype.hasOwnProperty.call(mem,dels[i])) delete supprimees[dels[i]];
      versionServeur = r.version|0;
      ecrireCache();
      echecs = 0; premierSale = 0;
      poserEtat(riens() ? 'ok' : 'envoi');
    })
    .catch(function(err){
      if(err.statut === 401 || err.statut === 403){ sessionPerdue(); return; }
      echecs++;
      poserEtat('hors-ligne');
      /* Reprise en douceur : 3 s, 6 s, 12 s… plafonnées à une minute. */
      var delai = Math.min(60000, 3000 * Math.pow(2, Math.min(echecs, 5)));
      if(minuteur) clearTimeout(minuteur);
      minuteur = setTimeout(envoyer, delai);
    })
    .then(function(){
      enVol = false;
      if(aRefaire){ aRefaire = false; programmerEnvoi(); }
    });
}

/* ---------------------------------------------------------------------------
   10. Hydratation depuis le serveur
   --------------------------------------------------------------------------- */
function appliquerServeur(donnees, version){
  var k, garde = {};
  /* Les écritures locales pas encore envoyées sont plus récentes que ce que répond
     le serveur : on les remet par-dessus. Sauf au tout premier chargement d'un poste
     neuf (baseConnue faux), où « local » ne veut rien dire d'autre que « valeurs par
     défaut du jeu » : là, le serveur a raison sur toute la ligne.
     Même chose, clé par clé, pour ce qui a été écrit PENDANT la lecture du démarrage
     (lectureEnCours) : c'est la page qui démarrait sur un cache ancien. Le serveur
     l'emporte sur toute clé qu'il connaît ; une clé qu'il ignore est neuve, on la
     garde et on l'envoie. */
  var connue = function(k){ return Object.prototype.hasOwnProperty.call(donnees,k) && donnees[k] !== null; };
  if(baseConnue){
    for(k in sale) if(sale[k]){
      if(lectureEnCours && connue(k)){ delete sale[k]; continue; }
      garde[k] = Object.prototype.hasOwnProperty.call(mem||{},k) ? mem[k] : null;
    }
    for(k in supprimees) if(supprimees[k]){
      if(lectureEnCours && connue(k)){ delete supprimees[k]; continue; }
      garde[k] = null;
    }
  }else{
    sale = {}; supprimees = {};
  }

  var avant = JSON.stringify(mem || {});
  mem = {};
  for(k in donnees) if(Object.prototype.hasOwnProperty.call(donnees,k) && donnees[k] !== null) mem[k] = String(donnees[k]);
  for(k in garde){ if(garde[k] === null) delete mem[k]; else mem[k] = garde[k]; }

  versionServeur = version|0;
  baseConnue = true;
  ecrireCache();
  return JSON.stringify(mem) !== avant;
}

function hydrater(){
  if(!CLOUD || !session) return Promise.resolve(false);
  return req('GET', '/api/moi', undefined, { delai: 30000 }).then(function(r){
    if(r.eleve) poserSession({ jeton: session.jeton, eleve: r.eleve });
    var change = appliquerServeur(r.progression || {}, r.version || 0);
    lectureEnCours = false;
    poserEtat(riens() ? 'ok' : 'envoi');
    if(!riens()) programmerEnvoi();
    return change;
  }).catch(function(err){
    if(err.statut === 401 || err.statut === 403){ sessionPerdue(); return false; }
    /* Serveur injoignable : on ne saura pas mieux avant longtemps. Les écritures
       retenues repartent comme avant, avec la reprise en douceur d'envoyer(). */
    lectureEnCours = false;
    poserEtat('hors-ligne');
    if(baseConnue && !riens()) programmerEnvoi();
    return false;
  });
}

/* Rechargement au plus une fois par onglet : si l'écriture du cache échoue (mode
   privé verrouillé), on ne veut surtout pas d'une page qui se recharge en boucle. */
function dejaRecharge(){ try{ return sessionStorage.getItem('atl_reload') === '1'; }catch(e){ return false; } }
function marquerRecharge(){ try{ sessionStorage.setItem('atl_reload','1'); }catch(e){} }

function amorcer(essai){
  hydrater().then(function(change){
    if(baseConnue){
      /* Le jeu a démarré sur des valeurs par défaut avant que le serveur ne réponde :
         on repart proprement. La page est encore masquée, rien n'est perdu. */
      if(amorcageBloquant && change && !dejaRecharge()){ marquerRecharge(); location.reload(); return; }
      oterMasque();
      try{ document.dispatchEvent(new CustomEvent('store:maj')); }catch(e){}
      return;
    }
    /* Poste neuf ET serveur injoignable : on montre quand même la page — mieux vaut
       un atelier jouable qu'un écran figé — et on retente pendant une minute. Rien
       n'est envoyé tant qu'on ignore ce que le serveur détient (cf. baseConnue). */
    oterMasque();
    if(essai < 6) setTimeout(function(){ amorcer(essai + 1); }, 10000);
  });
}

if(CLOUD && session) amorcer(0);

/* ---------------------------------------------------------------------------
   Battement de présence
   Dit au tableau de bord enseignant où en est l'élève EN CE MOMENT, pour qu'un
   professeur voie d'un coup d'œil qui bloque et sur quoi. Rien à câbler dans les
   ateliers : on déduit l'atelier du nom de fichier (scripts/ateliers.js) et le
   niveau des clés déjà présentes. Silencieux tant que personne n'est connecté.
   --------------------------------------------------------------------------- */
var BATTEMENT_MS = 45000;
var aBattu = false;   /* cette page a-t-elle déjà réclamé la présence ? cf. quitter() */

var NULLE_PART = { atelier: null, niveau: null, mission: null };

function ouSuisJe(){
  var a = window.ATELIER_PAR_FICHIER ? window.ATELIER_PAR_FICHIER(location.pathname) : null;
  if(a){
    var n = parseInt(get(a.id + '_curlevel') || '1', 10) || 1;
    return {
      atelier: a.id,
      niveau: n,
      mission: parseInt(get(a.id + '_step_l' + n) || '0', 10) || 0
    };
  }
  /* Application LIÉE (« Le PC ») : elle n'est pas servie depuis ce dépôt, son nom de
     fichier ne nous apprend rien, et elle ne range pas sa progression en niveaux. Elle
     se déclare donc elle-même. Contrat : renvoyer { atelier, niveau, mission }, avec un
     `atelier` que scripts/ateliers.js connaît (window.APPS_LIEES). Tout le reste est
     ignoré — une application tierce ne décide pas de ce qu'affiche le tableau de bord. */
  var d = null;
  try{ d = typeof window.ATELIER_POSITION === 'function' ? window.ATELIER_POSITION() : null; }
  catch(e){ d = null; }
  if(!d || !d.atelier) return NULLE_PART;
  return {
    atelier: String(d.atelier).slice(0, 40),
    niveau: parseInt(d.niveau, 10) || 1,
    mission: parseInt(d.mission, 10) || 0
  };
}

function battre(){
  if(!mem || !session || document.visibilityState === 'hidden') return;
  var ou = ouSuisJe();
  /* Une page qui ne sait pas dire OÙ elle est ne réclame pas la présence : la page
     d'accueil, et toute application extérieure qui partage les comptes (« Le PC »).
     Ce n'est pas de la coquetterie — la ligne de présence est UNIQUE par élève
     (clé primaire compte_id) et s'écrase à chaque battement. Sans ce garde-fou, un
     élève qui garde un second onglet ouvert, ce qui est la norme en classe, efface
     toutes les 45 secondes le « N3 · M2 » que le tableau de bord vient d'afficher :
     il disparaît de l'écran du professeur alors qu'il travaille. */
  if(!ou.atelier) return;
  aBattu = true;
  req('POST', '/api/presence', ou).catch(function(){ /* sans conséquence */ });
}

/* Départ annoncé : sans lui, un élève qui ferme son onglet resterait affiché
   « en ce moment » jusqu'à la péremption côté serveur — le tableau de bord
   montrerait quelqu'un au travail alors qu'il est sorti. keepalive permet à la
   requête de survivre à la fermeture de la page. */
function quitter(){
  if(!mem || !session) return;
  /* Symétrique du garde-fou de battre() : seule une page qui a RÉCLAMÉ la présence a le
     droit de l'effacer. Sinon fermer un second onglet — l'accueil, « Le PC » — sortirait
     du tableau de bord un élève resté en plein atelier dans le premier. */
  if(!aBattu) return;
  var corps = { parti: true, jeton: session.jeton };

  /* sendBeacon d'abord, et ce n'est pas un détail : fermer complètement le navigateur
     tue le processus avant qu'un fetch, même en keepalive, n'ait eu le temps de partir.
     C'est le cas le plus banal en classe — l'élève ferme sa fenêtre au milieu d'une
     mission — et c'était justement celui qui échouait. sendBeacon est fait pour ça :
     le navigateur prend la requête en charge et la remet lui-même.
     Le type text/plain évite la requête préliminaire CORS, que la page n'est plus là
     pour attendre ; le jeton voyage dans le corps, faute d'en-tête possible. */
  try{
    if(navigator.sendBeacon){
      var ok = navigator.sendBeacon(API + '/api/presence',
        new Blob([JSON.stringify(corps)], { type: 'text/plain;charset=UTF-8' }));
      if(ok) return;
    }
  }catch(e){}

  req('POST', '/api/presence', corps, { keepalive: true }).catch(function(){});
}

if(CLOUD && session){
  /* Battement immédiat, et non deux secondes plus tard : c'est ce qui permet
     d'annoncer aussi le départ sur pagehide sans faire clignoter l'élève hors du
     tableau de bord quand il passe simplement d'un atelier au suivant. Le trou
     entre le départ de l'ancienne page et le battement de la nouvelle tombe sous
     la centaine de millisecondes, là où le tableau n'interroge que toutes les
     dix secondes. */
  battre();
  /* Second battement de sécurité. Le départ de la page précédente part en keepalive
     et rien ne garantit qu'il arrive AVANT le battement de celle-ci : s'il arrive
     après, il effacerait une présence pourtant bien réelle. Ce rappel la rétablit
     en une seconde et demie au lieu de quarante-cinq. */
  setTimeout(battre, 1500);
  setInterval(battre, BATTEMENT_MS);

  /* Les deux signaux, parce qu'aucun ne couvre tous les cas :
       pagehide          fermeture de fenêtre ou d'onglet sur ordinateur — le seul
                         fiable là-dessus, visibilitychange n'est pas garanti ;
       visibilitychange  téléphone verrouillé, changement d'application, onglet
                         mis en arrière-plan — là où pagehide, lui, ne vient pas.
     Envoyer le départ deux fois ne coûte rien : effacer une ligne déjà effacée
     est sans effet. */
  window.addEventListener('pagehide', quitter);
  document.addEventListener('visibilitychange', function(){
    if(document.visibilityState === 'visible') battre(); else quitter();
  });
}

/* Dernière chance avant fermeture / changement d'onglet. */
function vider(){
  if(mem && session && !riens()) envoyer({ keepalive: true });
}
if(CLOUD){
  window.addEventListener('pagehide', vider);
  window.addEventListener('visibilitychange', function(){ if(document.visibilityState === 'hidden') vider(); });
  window.addEventListener('online', function(){ if(mem && session && !riens()){ echecs = 0; envoyer(); } });
}

/* ---------------------------------------------------------------------------
   11. Connexion / déconnexion
   --------------------------------------------------------------------------- */
function connexion(identifiant, motdepasse, opts){
  if(!CLOUD) return Promise.reject(new Error('Aucun serveur configuré.'));
  return req('POST', '/api/connexion', { identifiant: identifiant, motdepasse: motdepasse })
    .then(function(r){
      /* Avant poserEtat('ok') : c'est lui qui prévient la page de la connexion. */
      if(opts && opts.rechargement) fige = true;
      poserSession({ jeton: r.jeton, eleve: r.eleve });
      mem = {}; sale = {}; supprimees = {}; versionServeur = 0; baseConnue = true;
      appliquerServeur(r.progression || {}, r.version || 0);
      lectureEnCours = false;   /* la réponse de connexion EST la lecture du serveur */
      poserEtat('ok');
      return { eleve: r.eleve };
    });
}

/* L'élève choisit lui-même son mot de passe. `ancien` n'est demandé par le serveur que
   pour un changement VOLONTAIRE : à la première connexion, le mot de passe temporaire
   vient de servir à entrer, on ne le refait pas taper. Le jeton courant survit — le
   serveur ne ferme que les AUTRES sessions — donc rien à refaire côté client sinon
   rafraîchir le profil, qui ne porte plus le drapeau « doit changer ». */
function changerMdp(nouveau, ancien){
  if(!CLOUD || !session) return Promise.reject(new Error('Aucune session ouverte.'));
  return req('POST', '/api/mdp', { nouveau: nouveau, ancien: ancien || undefined })
    .then(function(r){
      if(r && r.eleve) poserSession({ jeton: session.jeton, eleve: r.eleve });
      return { eleve: session.eleve };
    });
}

/* On pousse ce qui traîne AVANT d'effacer quoi que ce soit : un élève qui se
   déconnecte à la fin de l'heure ne doit pas laisser sa dernière mission au poste. */
function deconnexion(){
  if(!session) return Promise.resolve();
  var fin = function(){
    var c = cleCache();
    poserSession(null);
    brutDel(c);
    mem = null; sale = {}; supprimees = {}; versionServeur = 0;
    poserEtat(CLOUD ? 'invite' : 'local');
  };
  return envoyer().then(function(){ return req('POST','/api/deconnexion',{}); })
                  .catch(function(){})
                  .then(fin);
}

/* ---------------------------------------------------------------------------
   12. Surface publique
   --------------------------------------------------------------------------- */
return {
  get: get, set: set, del: del, wipe: wipe, snapshot: snapshot,
  enLigne: function(){ return CLOUD; },
  eleve: function(){ return session ? session.eleve : null; },
  connexion: connexion, deconnexion: deconnexion, changerMdp: changerMdp,
  pousser: function(){ return envoyer(); },
  etat: etat, surEtat: surEtat,
  serveurLu: function(){ return !lectureEnCours; },
  adresse: function(){ return API; },
  jeton: function(){ return session ? session.jeton : null; },
  sessionExpiree: function(){ if(session) sessionPerdue(); },
  prefixes: PREFIXES,
  _m: repli   /* compatibilité : les ateliers remettaient `store._m={}` dans wipe() */
};
})();
