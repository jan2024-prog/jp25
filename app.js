/* ==========================================================================
   JP25 — Logique du site (JavaScript « Vanilla », sans framework)
   Sommaire : 1. Configuration  2. Outils  3. Navigation  4. Compte à rebours
   5. Chargement public  6. Vœux  7. Direct  8. Administration  9. Démarrage

   Règle de sécurité : on n'utilise JAMAIS innerHTML. Tout texte venant de la
   base passe par textContent, il ne peut donc pas être exécuté (anti-XSS).
   ========================================================================== */
'use strict';

/* ---------------------------------------------------------------------------
   1. CONFIGURATION — à modifier par vous
   La clé « anon » (ou « publishable ») est faite pour être publique : ce sont
   les règles RLS qui protègent les données.
   Ne mettez JAMAIS ici la clé « service_role » (ou « secret »).
   ------------------------------------------------------------------------- */
const CONFIG = {
  SUPABASE_URL: 'https://zvlxwfrppyowdupdyrag.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_01M4vxPsVt-lZmZ8quaELQ_do8ZXlwz',
  BUCKET: 'medias',
  BUCKET_VOEUX: 'voeux', // bucket privé des photos jointes aux vœux
  // Date de repli, utilisée tant qu'aucune date n'est enregistrée dans l'admin.
  // Anniversaire : 1er janvier 2027 à minuit (format AAAA-MM-JJTHH:MM:SS+01:00).
  DATE_REPLI: '2027-01-01T00:00:00+02:00',
  // Fréquence d'actualisation du statut du direct (en millisecondes).
  ACTUALISATION_MS: 45000,
  // Photos livrées avec le site (dossier « images »). Pour chaque rôle, elles
  // sont remplacées dès que vous ajoutez une photo de ce rôle dans l'admin.
  PHOTOS_LOCALES: {
    avatar: ['images/avatar.jpg'],
    accueil: [1, 2, 3, 4].map((n) => `images/accueil-${n}.jpg`),
    amis: [1, 2, 3, 4, 5].map((n) => `images/amis-${n}.jpg`),
    galerie: [1, 2].map((n) => `images/galerie-${n}.jpg`),
    fond: [] // l'image par défaut est déjà écrite dans index.html
  }
};

const estConfigure = !CONFIG.SUPABASE_URL.includes('VOTRE-PROJET')
  && !CONFIG.SUPABASE_ANON_KEY.startsWith('VOTRE_');

// « db » est notre client Supabase (null tant que les clés manquent).
const db = estConfigure && window.supabase
  ? window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY)
  : null;

/* ---------------------------------------------------------------------------
   2. OUTILS
   ------------------------------------------------------------------------- */
const $ = (selecteur, racine = document) => racine.querySelector(selecteur);
const $$ = (selecteur, racine = document) => Array.from(racine.querySelectorAll(selecteur));

/** Crée un élément HTML. Les textes sont toujours insérés sans interprétation. */
function el(balise, attributs = {}, ...enfants) {
  const noeud = document.createElement(balise);
  for (const [cle, valeur] of Object.entries(attributs)) {
    if (valeur === null || valeur === undefined || valeur === false) continue;
    if (cle.startsWith('on')) noeud.addEventListener(cle.slice(2), valeur);
    else if (cle === 'class') noeud.className = valeur;
    else noeud.setAttribute(cle, valeur === true ? '' : valeur);
  }
  // append() transforme les chaînes en nœuds texte : aucun HTML n'est exécuté.
  noeud.append(...enfants.filter((e) => e !== null && e !== undefined && e !== false));
  return noeud;
}

/** Affiche un état (chargement, vide ou erreur) dans une zone. */
function afficherEtat(zone, message, type = 'vide') {
  zone.replaceChildren(el('p', { class: `etat etat--${type}` }, message));
}

function afficherStatut(zone, message, erreur = false) {
  zone.textContent = message;
  zone.classList.toggle('est-erreur', erreur);
}

/** N'accepte que les adresses https (bloque « javascript: » et consorts). */
function urlSure(texte) {
  try {
    const url = new URL(texte);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

// Jour d'un événement (« vendredi 1 janvier 2027 »), sans décalage horaire.
const formatJour = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
});
const FUSEAU_FETE = '+02:00'; // heure de Butembo
const formatDateCourte = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit'
});

const urlPublique = (chemin) =>
  db.storage.from(CONFIG.BUCKET).getPublicUrl(chemin).data.publicUrl;

/** Exécute une requête Supabase et transforme l'erreur en exception. */
async function requete(promesse) {
  const { data, error } = await promesse;
  if (error) throw error;
  return data;
}

/** Effet d'apparition au défilement. */
const observateur = 'IntersectionObserver' in window
  ? new IntersectionObserver((entrees) => {
      entrees.filter((e) => e.isIntersecting).forEach((e) => {
        e.target.classList.add('est-visible');
        observateur.unobserve(e.target);
      });
    }, { threshold: 0.05 })
  : null;

function reveler(noeud) {
  if (observateur) {
    noeud.classList.add('reveler');
    observateur.observe(noeud);
  }
  return noeud;
}

/* ---------------------------------------------------------------------------
   3. NAVIGATION (onglet actif, vue #admin)
   ------------------------------------------------------------------------- */
function initNavigation() {
  // Met en évidence la rubrique visible à l'écran.
  if ('IntersectionObserver' in window) {
    const espion = new IntersectionObserver((entrees) => {
      entrees.filter((e) => e.isIntersecting).forEach((e) => {
        $$('#menu li a').forEach((lien) => {
          lien.toggleAttribute('aria-current', false);
          if (lien.hash === `#${e.target.id}`) lien.setAttribute('aria-current', 'true');
        });
      });
    }, { rootMargin: '-40% 0px -55% 0px' });
    $$('main > section').forEach((s) => espion.observe(s));
  }

  // L'espace admin s'affiche quand l'adresse se termine par #admin.
  const appliquerRoute = () => {
    const admin = location.hash === '#admin';
    const etaitAdmin = document.body.classList.contains('mode-admin');
    document.body.classList.toggle('mode-admin', admin);
    $('#admin').hidden = !admin;
    if (admin) {
      window.scrollTo(0, 0);
    } else if (etaitAdmin) {
      // Retour au site : on recharge les contenus qui viennent d'être modifiés.
      chargerContenuPublic();
      document.getElementById(location.hash.slice(1))?.scrollIntoView();
    }
  };
  window.addEventListener('hashchange', appliquerRoute);
  appliquerRoute();
}

/** Partage : sur téléphone la photo part avec le message, sinon simple lien WhatsApp. */
function initPartage() {
  const adresse = location.origin + location.pathname;
  const message = `Janvier Mutenyo célèbre son jubilé d’argent (25ᵉ anniversaire) et lance officiellement sa carrière `
    + `dans le développement Web et Mobile. Découvrez l'invitation JP25 et laissez un message. Bonne fête et bonne année 2027 ! ${adresse}`;
  const lien = $('#btn-whatsapp');
  lien.href = `https://wa.me/?text=${encodeURIComponent(message)}`;

  // La photo est chargée à l'avance : au clic, le partage doit démarrer tout de suite.
  let photo = null;
  if (navigator.canShare && window.matchMedia('(pointer: coarse)').matches) {
    fetch('images/partage.jpg')
      .then((reponse) => (reponse.ok ? reponse.blob() : null))
      .then((blob) => {
        if (blob) photo = new File([blob], 'jp25.jpg', { type: 'image/jpeg' });
      })
      .catch((erreur) => console.error(erreur));
  }

  lien.addEventListener('click', (e) => {
    if (!photo || !navigator.canShare({ files: [photo] })) return; // on suit le lien
    e.preventDefault();
    navigator.share({ files: [photo], text: message }).catch((erreur) => {
      if (erreur.name !== 'AbortError') location.href = lien.href; // AbortError : partage annulé
    });
  });
}

/** Quelques confettis à l'ouverture, puis on les retire. */
function lancerConfettis() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const zone = $('#confettis');
  const couleurs = ['#c9a45c', '#4d8ae0', '#ffffff'];
  for (let i = 0; i < 40; i++) {
    const confetti = el('i');
    confetti.style.left = `${Math.random() * 100}%`;
    confetti.style.background = couleurs[i % couleurs.length];
    confetti.style.animationDelay = `${Math.random() * 1.2}s`;
    zone.append(confetti);
  }
  setTimeout(() => zone.replaceChildren(), 4500);
}

/* ---------------------------------------------------------------------------
   4. COMPTE À REBOURS
   ------------------------------------------------------------------------- */
let dateCible = new Date(CONFIG.DATE_REPLI);

function majDecompte() {
  const restant = dateCible.getTime() - Date.now();
  const termine = !(restant > 0);

  // Le 1er janvier 2027, toute la journée (heure du visiteur).
  const maintenant = new Date();
  const jourJ = maintenant.getFullYear() === 2027 && maintenant.getMonth() === 0 && maintenant.getDate() === 1;
  $('#message-anniversaire').hidden = !jourJ;

  $('#decompte-titre').hidden = termine && jourJ; // le message suffit
  $('#decompte-titre').textContent = termine ? 'Merci d’avoir fêté avec moi !' : 'La fête commence dans';
  $('#decompte-cases').hidden = termine;
  if (termine) return;

  const total = Math.floor(restant / 1000);
  const valeurs = {
    jours: Math.floor(total / 86400),
    heures: Math.floor((total % 86400) / 3600),
    minutes: Math.floor((total % 3600) / 60),
    secondes: total % 60
  };
  for (const [unite, valeur] of Object.entries(valeurs)) {
    $(`[data-unite="${unite}"]`).textContent = String(valeur).padStart(2, '0');
  }
}

/* ---------------------------------------------------------------------------
   5. CHARGEMENT DES CONTENUS PUBLICS
   Les filtres « publie = true » sont répétés ici : un admin connecté voit
   aussi les brouillons à travers l'API, mais pas sur le site public.
   ------------------------------------------------------------------------- */
let validationVoeux = false; // réglage « Valider les vœux » de l'admin

async function chargerConfig() {
  const config = await requete(db.from('config_event').select('*').eq('id', 1).maybeSingle());
  if (!config) return;
  validationVoeux = config.moderation_active;

  // Textes personnalisables depuis l'admin (sinon ceux de index.html restent).
  if (config.texte_accueil) $('#texte-accueil').textContent = config.texte_accueil;
  if (config.texte_amis) $('#texte-amis').textContent = config.texte_amis;

  afficherDirect(config);
}

/** Affiche les photos de Supabase, complétées par celles du dossier « images ». */
function afficherPhotos(photos) {
  const parRole = (role) => {
    const enLigne = photos.filter((p) => p.role === role)
      .map((p) => ({ src: urlPublique(p.chemin), legende: p.legende }));
    return enLigne.length ? enLigne : CONFIG.PHOTOS_LOCALES[role].map((src) => ({ src }));
  };
  const figure = (photo, texte) => el('figure', {},
    el('img', { src: photo.src, alt: photo.legende || texte, loading: 'lazy' }),
    photo.legende ? el('figcaption', {}, photo.legende) : null);

  // Arrière-plan : la photo « fond » la plus récente remplace l'image par défaut.
  const [fond] = parRole('fond');
  if (fond) {
    $('#fond-large').srcset = fond.src;
    $('#fond-mobile').src = fond.src;
  }

  // Avatar : le plus récent.
  const [avatar] = parRole('avatar');
  const image = $('#avatar');
  if (avatar) {
    image.onload = () => { image.hidden = false; $('#avatar-secours').hidden = true; };
    image.onerror = () => { image.hidden = true; $('#avatar-secours').hidden = false; };
    image.src = avatar.src;
  }

  const accueil = parRole('accueil');
  $('#photos-accueil').hidden = !accueil.length;
  $('#photos-accueil').replaceChildren(...accueil.map((p) => figure(p, 'Photo de Janvier Mutenyo')));

  const remplir = (zone, role, texte) => {
    const liste = parRole(role);
    if (!liste.length) return afficherEtat(zone, 'Les premières photos seront bientôt disponibles.');
    zone.replaceChildren(...liste.map((p) => reveler(figure(p, texte))));
  };
  remplir($('#amis'), 'amis', 'Janvier Mutenyo avec ses amis');
  remplir($('#galerie'), 'galerie', 'Photo de la galerie JP25');
}

async function chargerPhotos() {
  try {
    afficherPhotos(await requete(db.from('photos').select('*')
      .eq('publie', true).order('created_at', { ascending: false })));
  } catch (erreur) {
    console.error(erreur);
    afficherPhotos([]); // serveur indisponible : on garde les photos locales
  }
}

/** Fonction commune au parcours et au programme (deux frises chronologiques). */
async function chargerFrise({ table, zone, tris, vide, contenu }) {
  try {
    let q = db.from(table).select('*').eq('publie', true);
    tris.forEach((colonne) => { q = q.order(colonne); });
    const lignes = await requete(q);
    if (!lignes.length) return afficherEtat(zone, vide);
    zone.replaceChildren(el('ol', { class: 'frise' },
      ...lignes.map((ligne) => reveler(el('li', {}, ...contenu(ligne))))));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, 'Cette rubrique n’a pas pu être chargée. Actualisez la page.', 'erreur');
  }
}

const chargerParcours = () => chargerFrise({
  table: 'parcours',
  zone: $('#liste-parcours'),
  tris: ['ordre', 'created_at'],
  vide: 'Le récit de mon parcours est en cours d’écriture.',
  contenu: (p) => [
    el('span', { class: 'frise__repere' }, p.periode),
    el('h3', {}, p.titre),
    el('span', {
      class: p.type_etape.startsWith('Carrière') ? 'etiquette etiquette--carriere' : 'etiquette'
    }, p.type_etape),
    p.recit ? el('p', {}, p.recit) : null,
    p.photo_chemin
      ? el('img', { class: 'frise__photo', src: urlPublique(p.photo_chemin), alt: p.titre, loading: 'lazy' })
      : null
  ]
});

/** Tri commun : par date puis par heure (les éléments sans date en premier). */
const parDateEtHeure = (x, y) =>
  `${x.jour || ''} ${x.heure || ''}`.localeCompare(`${y.jour || ''} ${y.heure || ''}`);

const libelleJour = (jour) =>
  formatJour.format(new Date(`${jour}T12:00:00Z`)).replace(/ 1 /, ' 1er ');

/** Programme : une frise par journée. */
async function chargerProgramme() {
  const zone = $('#liste-programme');
  try {
    const lignes = await requete(db.from('programme').select('*').eq('publie', true));
    if (!lignes.length) return afficherEtat(zone, 'Le programme sera dévoilé bientôt.');
    lignes.sort(parDateEtHeure);

    const jours = [...new Set(lignes.map((l) => l.jour || ''))];
    zone.replaceChildren(...jours.map((jour) => el('div', { class: 'programme__jour' },
      jour ? el('h3', {}, libelleJour(jour)) : null,
      el('ol', { class: 'frise' }, ...lignes.filter((l) => (l.jour || '') === jour).map((a) =>
        reveler(el('li', {},
          el('span', { class: 'frise__repere' }, a.heure.slice(0, 5)),
          el('h4', {}, a.titre),
          a.lieu ? el('span', { class: 'etiquette' }, a.lieu) : null,
          a.description ? el('p', {}, a.description) : null)))))));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, 'Cette rubrique n’a pas pu être chargée. Actualisez la page.', 'erreur');
  }
}

const chargerAmbitions = async () => {
  const zone = $('#liste-ambitions');
  const vide = 'Mes ambitions seront bientôt présentées ici.';
  try {
    const lignes = await requete(db.from('ambitions').select('*')
      .eq('publie', true).order('ordre').order('created_at'));
    if (!lignes.length) return afficherEtat(zone, vide);
    zone.replaceChildren(...lignes.map((a) => reveler(el('article', { class: 'ambition' },
      el('h3', {}, a.titre),
      a.description ? el('p', {}, a.description) : null))));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, vide);
  }
};

/** Les événements : plusieurs fêtes possibles, gérées depuis l'admin. */
async function chargerEvenements() {
  const zone = $('#liste-evenements');
  const vide = 'Les informations pratiques arrivent bientôt.';
  try {
    const liste = await requete(db.from('evenements').select('*')
      .eq('publie', true).order('jour').order('heure').order('ordre'));
    if (!liste.length) return afficherEtat(zone, vide);

    // Le compte à rebours vise la prochaine fête dont l'heure est connue.
    const dates = liste.filter((e) => e.heure)
      .map((e) => new Date(`${e.jour}T${e.heure}${FUSEAU_FETE}`));
    if (dates.length) {
      dateCible = dates.find((d) => d.getTime() > Date.now()) || dates[dates.length - 1];
      majDecompte();
    }

    zone.replaceChildren(...liste.map((e) => {
      const maps = urlSure(e.lien_maps);
      const ligne = (terme, texte) => el('div', {}, el('dt', {}, terme), el('dd', {}, texte));
      return reveler(el('article', { class: 'carte evenement' },
        el('h3', {}, e.titre),
        e.invites ? el('p', { class: 'evenement__invites' }, e.invites) : null,
        el('dl', {},
          ligne('Date', formatJour.format(new Date(`${e.jour}T12:00:00Z`)).replace(/ 1 /, ' 1er ')),
          ligne('Heure', e.heure ? e.heure.slice(0, 5).replace(':', ' h ') : 'À confirmer'),
          ligne('Lieu', e.lieu || 'À confirmer'),
          e.dress_code ? ligne('Tenue', e.dress_code) : null),
        maps ? el('a', { class: 'btn btn--plein btn--petit', href: maps.href, target: '_blank',
          rel: 'noopener noreferrer' }, 'Ouvrir dans Google Maps') : null));
    }));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, vide);
  }
}

async function chargerContenuPublic() {
  const zones = ['#liste-evenements', '#liste-parcours', '#liste-ambitions', '#galerie', '#liste-voeux', '#liste-programme'];

  if (!db) {
    // Clés absentes (ou CDN bloqué) : on l'explique au lieu de laisser la page vide.
    const message = estConfigure
      ? 'Connexion au serveur impossible. Vérifiez votre réseau puis actualisez.'
      : 'Contenu bientôt disponible (Supabase n’est pas encore configuré).';
    zones.filter((z) => z !== '#galerie').forEach((z) => afficherEtat($(z), message));
    afficherPhotos([]);
    afficherDirect({ statut_direct: 'OFFLINE' });
    return;
  }

  await Promise.all([
    chargerConfig().catch((erreur) => {
      console.error(erreur);
      afficherDirect({ statut_direct: 'OFFLINE' });
    }),
    chargerParcours(),
    chargerAmbitions(),
    chargerEvenements(),
    chargerPhotos(),
    chargerVoeux(),
    chargerProgramme()
  ]);
}

/* ---------------------------------------------------------------------------
   6. VŒUX (livre d'or)
   ------------------------------------------------------------------------- */
/** Le bucket des vœux est privé : on demande des liens temporaires (1 heure). */
async function liensPhotosVoeux(voeux, duree = 3600) {
  const chemins = voeux.flatMap((v) => [v.photo_chemin, v.audio_chemin]).filter(Boolean);
  if (!chemins.length) return {};
  const { data, error } = await db.storage.from(CONFIG.BUCKET_VOEUX).createSignedUrls(chemins, duree);
  if (error) { console.error(error); return {}; }
  return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
}

const lecteurVocal = (lien, nom) => lien
  ? el('audio', { class: 'voeu__son', controls: true, preload: 'none', src: lien,
      'aria-label': `Message vocal de ${nom}` })
  : null;

/* --- Enregistrement du message vocal ------------------------------------- */
const DUREE_VOCAL = 60; // secondes
// Le format dépend du téléphone : on prend le premier que le navigateur sait produire.
const FORMATS_VOCAL = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'];
const EXTENSIONS_VOCAL = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' };

/** Range un vocal dans le bucket privé et renvoie son chemin. */
async function envoyerVocal(son) {
  const chemin = `public/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${EXTENSIONS_VOCAL[son.type]}`;
  await requete(db.storage.from(CONFIG.BUCKET_VOEUX).upload(chemin, son, { contentType: son.type }));
  return chemin;
}

function initVocal(prefixe) {
  const boutonMicro = $(`#${prefixe}-micro`);
  const etat = $(`#${prefixe}-micro-etat`);
  const ecoute = $(`#${prefixe}-ecoute`);
  const lecteur = $('audio', ecoute);
  let enregistreur = null;
  let demande = false; // autorisation du micro en attente
  let son = null;

  const garder = (blob) => {
    if (lecteur.src) URL.revokeObjectURL(lecteur.src);
    son = blob;
    ecoute.hidden = !son;
    if (son) lecteur.src = URL.createObjectURL(son);
    else lecteur.removeAttribute('src');
  };

  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) $(`#${prefixe}-vocal`).hidden = true;

  boutonMicro.addEventListener('click', async () => {
    if (enregistreur) return enregistreur.stop();
    if (demande) return;
    demande = true;
    let flux;
    try {
      flux = await navigator.mediaDevices.getUserMedia({ audio: true });
      const format = FORMATS_VOCAL.find((f) => MediaRecorder.isTypeSupported(f));
      const rec = new MediaRecorder(flux, { mimeType: format, audioBitsPerSecond: 32000 });
      const morceaux = [];
      let reste = DUREE_VOCAL;
      const afficher = () => { etat.textContent = `Enregistrement... ${reste} s restantes`; };
      const minuterie = setInterval(() => {
        reste -= 1;
        afficher();
        if (reste <= 0) rec.stop();
      }, 1000);
      rec.addEventListener('dataavailable', (e) => morceaux.push(e.data));
      rec.addEventListener('stop', () => {
        clearInterval(minuterie);
        flux.getTracks().forEach((t) => t.stop()); // libère le micro
        enregistreur = null;
        boutonMicro.textContent = 'Recommencer';
        boutonMicro.setAttribute('aria-pressed', 'false');
        etat.textContent = 'Écoutez votre vocal avant de l’envoyer.';
        garder(new Blob(morceaux, { type: (rec.mimeType || format).split(';')[0] }));
      });
      garder(null);
      rec.start();
      enregistreur = rec;
      boutonMicro.textContent = 'Arrêter';
      boutonMicro.setAttribute('aria-pressed', 'true');
      afficher();
    } catch (erreur) {
      console.error(erreur);
      flux?.getTracks().forEach((t) => t.stop());
      etat.textContent = 'Impossible d’utiliser le micro. Autorisez-le dans votre navigateur, ou ouvrez le site dans Chrome.';
    } finally {
      demande = false;
    }
  });

  const vider = () => {
    garder(null);
    etat.textContent = '';
    boutonMicro.textContent = 'Enregistrer ma voix';
  };
  $(`#${prefixe}-effacer-son`).addEventListener('click', vider);

  return { son: () => son, enCours: () => Boolean(enregistreur), vider };
}

/** « Combien de personnes ont écrit, et qui ? » */
function afficherAuteurs(voeux) {
  // Une même personne (même nom, sans tenir compte des majuscules) compte une fois.
  const noms = [...new Map(voeux.map((v) => [v.nom.trim().toLocaleLowerCase('fr'), v.nom.trim()])).values()];
  const zone = $('#voeux-auteurs');
  zone.hidden = !noms.length;
  if (!noms.length) return;
  zone.replaceChildren(
    el('p', { class: 'auteurs__total' },
      noms.length === 1 ? '1 personne a envoyé ses vœux' : `${noms.length} personnes ont envoyé leurs vœux`),
    el('ul', {}, ...noms.map((nom) => el('li', {}, nom))));
}

/* --- Réactions et commentaires ------------------------------------------- */
const REACTIONS = { coeur: ['❤️', 'J’adore'], fete: ['🎉', 'Fête'], bravo: ['👏', 'Bravo'], merci: ['🙏', 'Merci'] };

function lireLocal(cle) {
  try { return localStorage.getItem(cle); } catch { return null; }
}
function ecrireLocal(cle, valeur) {
  try { localStorage.setItem(cle, valeur); } catch { /* navigation privée */ }
}

/** Identifiant aléatoire de l'appareil (ne contient aucune information personnelle). */
let visiteur = lireLocal('jp25-visiteur');
if (!visiteur) {
  visiteur = 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));
  ecrireLocal('jp25-visiteur', visiteur);
}
const mesReactions = new Set((lireLocal('jp25-reactions') || '').split(',').filter(Boolean));

/** Renvoie null si la base n'est pas encore à jour : les boutons sont alors masqués. */
async function chargerEchanges(voeux) {
  const ids = voeux.map((v) => v.id);
  try {
    const [reactions, commentaires] = await Promise.all([
      requete(db.from('reactions').select('voeu_id, emoji').in('voeu_id', ids)),
      requete(db.from('commentaires').select('*').in('voeu_id', ids).order('created_at'))
    ]);
    return { reactions, commentaires };
  } catch (erreur) {
    console.error(erreur);
    return null;
  }
}

function boutonReaction(voeu, code, total) {
  const cle = `${voeu.id}:${code}`;
  const [symbole, nom] = REACTIONS[code];
  const compte = el('span', {}, total ? String(total) : '');
  const b = el('button', { type: 'button', class: 'reaction', 'aria-label': nom,
    'aria-pressed': String(mesReactions.has(cle)) }, `${symbole} `, compte);

  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      const ajoutee = await requete(db.rpc('reagir', { p_voeu: voeu.id, p_emoji: code, p_visiteur: visiteur }));
      total = Math.max(0, total + (ajoutee ? 1 : -1));
      compte.textContent = total ? String(total) : '';
      if (ajoutee) mesReactions.add(cle); else mesReactions.delete(cle);
      b.setAttribute('aria-pressed', String(ajoutee));
      ecrireLocal('jp25-reactions', [...mesReactions].join(','));
    } catch (erreur) {
      console.error(erreur);
    } finally {
      b.disabled = false;
    }
  });
  return b;
}

const ligneCommentaire = (c) => el('li', {}, el('strong', {}, c.nom), ` ${c.texte}`);

function zoneEchanges(voeu, { reactions, commentaires }) {
  const siens = commentaires.filter((c) => c.voeu_id === voeu.id);
  let total = siens.length;
  const titre = () => (total ? `Commentaires (${total})` : 'Commenter');
  const resume = el('summary', {}, titre());
  const liste = el('ul', {}, ...siens.map(ligneCommentaire));
  const nom = el('input', { type: 'text', maxlength: 60, required: true, placeholder: 'Votre nom',
    'aria-label': 'Votre nom', value: lireLocal('jp25-nom') });
  const texte = el('input', { type: 'text', maxlength: 300, required: true,
    placeholder: 'Votre commentaire', 'aria-label': 'Votre commentaire' });
  const envoi = el('button', { type: 'submit', class: 'btn btn--plein btn--petit' }, 'Publier');
  const statut = el('p', { class: 'statut', role: 'status' });
  const form = el('form', {}, nom, texte, envoi, statut);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const commentaire = { voeu_id: voeu.id, nom: nom.value.trim(), texte: texte.value.trim() };
    if (!commentaire.nom || !commentaire.texte) return;
    envoi.disabled = true;
    afficherStatut(statut, '');
    try {
      await requete(db.from('commentaires').insert(commentaire));
      liste.append(ligneCommentaire(commentaire));
      total += 1;
      resume.textContent = titre();
      texte.value = '';
      ecrireLocal('jp25-nom', commentaire.nom);
    } catch (erreur) {
      console.error(erreur);
      afficherStatut(statut, 'Le commentaire n’est pas parti. Réessayez.', true);
    } finally {
      envoi.disabled = false;
    }
  });

  return el('div', { class: 'echanges' },
    el('div', { class: 'reactions' }, ...Object.keys(REACTIONS).map((code) =>
      boutonReaction(voeu, code, reactions.filter((r) => r.voeu_id === voeu.id && r.emoji === code).length))),
    el('details', { class: 'commentaires' }, resume, liste, form));
}

async function chargerVoeux() {
  const zone = $('#liste-voeux');
  try {
    const voeux = await requete(db.from('voeux')
      .select('*')
      .eq('approuve', true)
      .order('created_at', { ascending: false })
      .limit(200));

    afficherAuteurs(voeux);

    if (!voeux.length) return afficherEtat(zone, 'Aucun vœu publié pour l’instant. Écrivez le premier !');

    const photos = await liensPhotosVoeux(voeux);
    const echanges = await chargerEchanges(voeux);
    zone.replaceChildren(...voeux.map((v) => reveler(el('blockquote', { class: 'carte voeu' },
      photos[v.photo_chemin]
        ? el('img', { class: 'voeu__photo', src: photos[v.photo_chemin], alt: `Photo de ${v.nom}`, loading: 'lazy' })
        : null,
      el('p', {}, v.message),
      lecteurVocal(photos[v.audio_chemin], v.nom),
      el('footer', {},
        el('strong', {}, v.nom),
        v.relation ? `, ${v.relation}` : '',
        el('br'),
        el('time', { datetime: v.created_at }, formatDateCourte.format(new Date(v.created_at)))),
      echanges ? zoneEchanges(v, echanges) : null
    ))));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, 'Les vœux n’ont pas pu être chargés. Actualisez la page.', 'erreur');
  }
}

function initFormulaireVoeu() {
  const form = $('#form-voeu');
  const bouton = $('button[type="submit"]', form);
  const statut = $('#voeu-statut');
  let dernierEnvoi = 0;
  let photo = null; // fichier choisi par l'invité
  const vocal = initVocal('voeu');

  const apercu = $('#voeu-apercu');
  const choisirPhoto = (fichier) => {
    const image = $('img', apercu);
    if (image.src) URL.revokeObjectURL(image.src);
    photo = fichier || null;
    apercu.hidden = !photo;
    if (photo) image.src = URL.createObjectURL(photo);
    else image.removeAttribute('src');
    $('#voeu-camera').value = '';
    $('#voeu-galerie').value = '';
  };
  ['#voeu-camera', '#voeu-galerie'].forEach((s) =>
    $(s).addEventListener('change', (e) => { if (e.target.files[0]) choisirPhoto(e.target.files[0]); }));
  $('#voeu-retirer').addEventListener('click', () => choisirPhoto(null));

  form.message.addEventListener('input', () => {
    $('#voeu-compteur').textContent = `${form.message.value.length} / 600`;
  });

  form.addEventListener('submit', async (evenement) => {
    evenement.preventDefault();
    const nom = form.nom.value.trim();
    const message = form.message.value.trim();

    if (form.site.value) return; // Un robot a rempli le champ piège.
    if (vocal.enCours()) return afficherStatut(statut, 'Arrêtez d’abord l’enregistrement.', true);
    const son = vocal.son();
    if (!nom || (message.length < 2 && !son)) {
      return afficherStatut(statut, 'Indiquez votre nom, puis un message écrit ou vocal.', true);
    }
    if (!db) return afficherStatut(statut, 'L’envoi n’est pas encore activé sur ce site.', true);
    if (Date.now() - dernierEnvoi < 30000) {
      return afficherStatut(statut, 'Patientez 30 secondes avant un nouvel envoi.', true);
    }

    bouton.disabled = true;
    bouton.textContent = 'Envoi en cours...';
    afficherStatut(statut, '');
    try {
      // Pas de .select() ici : un vœu en attente n'est pas lisible par le public.
      // « approuve » et « created_at » sont fixés par la base de données.
      const voeu = { nom, message: message.length < 2 ? '🎤 Message vocal' : message, relation: form.relation.value.trim() || null };
      if (photo) {
        // La photo est réduite en JPEG (ce qui retire aussi la position GPS).
        const image = await reduireImage(photo, 900, 'image/jpeg');
        const chemin = `public/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
        await requete(db.storage.from(CONFIG.BUCKET_VOEUX)
          .upload(chemin, image, { contentType: 'image/jpeg' }));
        voeu.photo_chemin = chemin;
      }
      if (son) voeu.audio_chemin = await envoyerVocal(son);
      await requete(db.from('voeux').insert(voeu));
      dernierEnvoi = Date.now();
      form.reset();
      choisirPhoto(null);
      vocal.vider();
      $('#voeu-compteur').textContent = '0 / 600';
      afficherStatut(statut, validationVoeux
        ? 'Merci, votre vœu est envoyé ! Il sera visible après ma validation.'
        : 'Merci, votre vœu est publié !');
      chargerVoeux();
    } catch (erreur) {
      console.error(erreur);
      afficherStatut(statut, 'L’envoi a échoué. Vérifiez votre connexion et réessayez.', true);
    } finally {
      bouton.disabled = false;
      bouton.textContent = 'Envoyer mon vœu';
    }
  });
}

/* ---------------------------------------------------------------------------
   7. EN DIRECT
   ------------------------------------------------------------------------- */

/** Transforme un lien YouTube ou Facebook en adresse intégrable (sinon null). */
function urlIntegrable(url) {
  const hote = url.hostname.replace(/^(www|m)\./, '');
  let id = null;
  if (hote === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  if (hote === 'youtube.com') {
    id = url.searchParams.get('v') || url.pathname.match(/^\/(?:live|embed|shorts)\/([^/]+)/)?.[1];
  }
  if (id && /^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
  if (hote === 'facebook.com' && /\/(videos|watch|live)/.test(url.pathname)) {
    return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url.href)}&show_text=false`;
  }
  return null; // Google Meet, Zoom, etc. : on propose un simple bouton.
}

let signatureDirect = '';

function afficherDirect(config) {
  const statut = ['LIVE', 'REPLAY'].includes(config.statut_direct) ? config.statut_direct : 'OFFLINE';
  const url = urlSure(config.url_direct);
  const signature = JSON.stringify([statut, url?.href, config.message_attente]);
  if (signature === signatureDirect) return; // Rien n'a changé : on ne coupe pas la vidéo.
  signatureDirect = signature;

  const badge = $('#badge-direct');
  badge.className = `badge badge--${statut.toLowerCase()}`;
  badge.textContent = { LIVE: 'En direct', REPLAY: 'Rediffusion', OFFLINE: 'Hors ligne' }[statut];

  const zone = $('#zone-direct');
  if (statut === 'OFFLINE') {
    return afficherEtat(zone, config.message_attente || 'Le direct n’a pas encore commencé. Revenez le jour J !');
  }
  if (!url) return afficherEtat(zone, 'Le lien vidéo arrive dans un instant.');

  const integration = urlIntegrable(url);
  zone.replaceChildren(
    integration
      ? el('iframe', {
          src: integration,
          title: statut === 'LIVE' ? 'Direct JP25' : 'Rediffusion JP25',
          allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
          allowfullscreen: true,
          referrerpolicy: 'strict-origin-when-cross-origin'
        })
      : el('p', { class: 'etat' }, 'La vidéo s’ouvre dans un nouvel onglet.'),
    el('a', { class: 'btn btn--or', href: url.href, target: '_blank', rel: 'noopener noreferrer' },
      statut === 'LIVE' ? 'Rejoindre le direct' : 'Revoir la fête')
  );
}

/* --- Chat en direct ------------------------------------------------------ */
const INTERVALLE_CHAT = 4000; // millisecondes entre deux vérifications
const derniersMessages = () => requete(db.from('messages_direct')
  .select('*').order('created_at', { ascending: false }).limit(100));

let reponseA = null; // message auquel on est en train de répondre
const extrait = (texte) => (texte.length > 80 ? `${texte.slice(0, 80)}…` : texte);

function choisirReponse(message) {
  reponseA = message;
  $('#chat-reponse').hidden = !message;
  $('#chat-reponse-texte').textContent = message ? `Réponse à ${message.nom} : ${extrait(message.texte)}` : '';
  if (message) $($('#chat-nom').value ? '#chat-texte' : '#chat-nom').focus();
}

/** Un message du chat, avec la citation de celui auquel il répond. */
function ligneChat(m, parId, liens) {
  const origine = parId.get(m.reponse_a);
  return el('li', { 'data-id': m.id },
    origine
      ? el('div', { class: 'chat__citation', 'data-ref': origine.id }, `${origine.nom} : ${extrait(origine.texte)}`)
      : null,
    el('strong', {}, m.nom), ` ${m.texte}`,
    lecteurVocal(liens[m.audio_chemin], m.nom),
    el('button', { type: 'button', class: 'chat__repondre', 'aria-label': `Répondre à ${m.nom}`,
      onclick: () => choisirReponse(m) }, 'Répondre'));
}

let chargementChat = null; // évite deux chargements en même temps

function chargerChat() {
  if (!db) return Promise.resolve();
  chargementChat ||= actualiserChat().finally(() => { chargementChat = null; });
  return chargementChat;
}

/** Affiche les messages ; le chat reste masqué si la table n'existe pas encore. */
async function actualiserChat() {
  try {
    const messages = (await derniersMessages()).reverse(); // le plus récent en bas
    $('#chat').hidden = false;
    const liste = $('#chat-messages');
    const presents = new Set([...liste.children].map((li) => li.dataset.id));
    const nouveaux = messages.filter((m) => !presents.has(m.id));
    const liens = await liensPhotosVoeux(nouveaux, 6 * 3600);

    // On ne redessine pas les messages déjà affichés : un vocal en cours d'écoute continue.
    const enBas = liste.scrollHeight - liste.scrollTop - liste.clientHeight < 60;
    const gardes = new Set(messages.map((m) => m.id));
    [...liste.children].forEach((li) => { if (!gardes.has(li.dataset.id)) li.remove(); });
    // Un message supprimé disparaît aussi des citations et de la réponse en cours.
    $$('[data-ref]', liste).forEach((c) => { if (!gardes.has(c.dataset.ref)) c.remove(); });
    if (reponseA && !gardes.has(reponseA.id)) choisirReponse(null);
    const parId = new Map(messages.map((m) => [m.id, m]));
    liste.append(...nouveaux.map((m) => ligneChat(m, parId, liens)));
    if (!messages.length) {
      liste.append(el('li', { class: 'chat__vide' }, 'Aucun message pour l’instant. Dites bonjour !'));
    }
    if (enBas && (nouveaux.length || !messages.length)) liste.scrollTop = liste.scrollHeight;
  } catch (erreur) {
    console.error(erreur);
  }
}

function initChat() {
  const form = $('#form-chat');
  const envoi = $('button[type="submit"]', form);
  const statut = $('#chat-statut');
  let dernierEnvoi = 0;
  const vocal = initVocal('chat');
  form.nom.value = lireLocal('jp25-nom') || '';

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const message = { nom: form.nom.value.trim(), texte: form.texte.value.trim() };
    if (vocal.enCours()) return afficherStatut(statut, 'Arrêtez d’abord l’enregistrement.', true);
    const son = vocal.son();
    if (!message.nom || (!message.texte && !son)) {
      return afficherStatut(statut, 'Indiquez votre nom, puis un message écrit ou vocal.', true);
    }
    if (Date.now() - dernierEnvoi < 3000) {
      return afficherStatut(statut, 'Patientez quelques secondes.', true);
    }
    envoi.disabled = true;
    afficherStatut(statut, '');
    try {
      if (son) {
        message.audio_chemin = await envoyerVocal(son);
        message.texte ||= '🎤 Message vocal';
      }
      if (reponseA) message.reponse_a = reponseA.id;
      await requete(db.from('messages_direct').insert(message));
      choisirReponse(null);
      dernierEnvoi = Date.now();
      form.texte.value = '';
      vocal.vider();
      ecrireLocal('jp25-nom', message.nom);
      await chargementChat; // un chargement déjà parti n'a peut-être pas ce message
      await chargerChat();
      const liste = $('#chat-messages');
      liste.scrollTop = liste.scrollHeight;
    } catch (erreur) {
      console.error(erreur);
      afficherStatut(statut, 'Le message n’est pas parti. Réessayez.', true);
    } finally {
      envoi.disabled = false;
    }
  });

  chargerChat();

  $('#chat-annuler-reponse').addEventListener('click', () => choisirReponse(null));

  // Nouveaux messages : on interroge la base seulement quand le chat est à l'écran.
  let visible = false;
  new IntersectionObserver(([entree]) => {
    visible = entree.isIntersecting;
    if (visible) chargerChat();
  }).observe($('#en-direct'));
  setInterval(() => { if (visible && !document.hidden) chargerChat(); }, INTERVALLE_CHAT);
}

async function listerChatAdmin() {
  const zone = $('#admin-chat');
  try {
    const messages = await derniersMessages();
    const liens = await liensPhotosVoeux(messages);
    if (!messages.length) return afficherEtat(zone, 'Aucun message dans le chat.');
    zone.replaceChildren(
      bouton('Actualiser', () => listerChatAdmin()),
      ...messages.map((m) => el('article', { class: 'carte element' },
        el('p', {}, `${m.nom} : ${m.texte}`),
        lecteurVocal(liens[m.audio_chemin], m.nom),
        el('div', { class: 'actions' },
          bouton('Supprimer', () => action(async () => {
            await ecrire(db.from('messages_direct').delete().eq('id', m.id).select());
            if (m.audio_chemin) await requete(db.storage.from(CONFIG.BUCKET_VOEUX).remove([m.audio_chemin]));
            await listerChatAdmin();
            await chargerChat();
          }, 'Message supprimé.'), 'btn--danger')))));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, `Chargement impossible : ${erreur.message}`, 'erreur');
  }
}

/* ---------------------------------------------------------------------------
   8. ADMINISTRATION
   Chaque écriture est revérifiée par Supabase (RLS). Quand une règle bloque une
   modification, la base répond « 0 ligne » sans erreur : on le vérifie.
   ------------------------------------------------------------------------- */
const statutAdmin = () => $('#admin-statut');

/** Lance une action d'admin avec message de succès ou d'échec. */
async function action(travail, succes) {
  try {
    afficherStatut(statutAdmin(), 'Traitement en cours...');
    await travail();
    afficherStatut(statutAdmin(), succes);
  } catch (erreur) {
    console.error(erreur);
    afficherStatut(statutAdmin(), `Échec : ${erreur.message}`, true);
  }
}

async function ecrire(promesse) {
  const lignes = await requete(promesse);
  if (!lignes?.length) throw new Error('aucune ligne modifiée (droits administrateur manquants ?)');
  return lignes;
}

const bouton = (texte, auClic, style = 'btn--clair', attributs = {}) =>
  el('button', { type: 'button', class: `btn btn--petit ${style}`, onclick: auClic, ...attributs }, texte);

/* --- Programme et parcours : un seul code pour les deux tables ----------- */
const EDITEURS = {
  evenements: {
    triParDate: true, // l'ordre suit la date : pas de boutons Monter/Descendre
    champs: [
      { nom: 'titre', libelle: 'Nom de l’événement', max: 120, requis: true },
      { nom: 'invites', libelle: 'Pour qui (invités)', max: 200 },
      { nom: 'jour', libelle: 'Date', type: 'date', requis: true },
      { nom: 'heure', libelle: 'Heure (facultatif)', type: 'time' },
      { nom: 'lieu', libelle: 'Lieu', max: 200 },
      { nom: 'dress_code', libelle: 'Tenue (dress code)', max: 300 },
      { nom: 'lien_maps', libelle: 'Lien Google Maps (https://…)', type: 'url' }
    ],
    resume: (l) => `${l.jour.split('-').reverse().join('/')} : ${l.titre}`,
    detail: (l) => [l.invites, l.heure?.slice(0, 5), l.lieu, l.dress_code].filter(Boolean).join('\n'),
    recharger: () => chargerEvenements()
  },
  ambitions: {
    champs: [
      { nom: 'titre', libelle: 'Ambition', max: 120, requis: true },
      { nom: 'description', libelle: 'Explication', type: 'textarea', max: 1500 }
    ],
    resume: (l) => l.titre,
    detail: (l) => l.description,
    recharger: () => chargerAmbitions()
  },
  programme: {
    triParDate: true,
    champs: [
      { nom: 'jour', libelle: 'Date', type: 'date', requis: true },
      { nom: 'heure', libelle: 'Heure', type: 'time', requis: true },
      { nom: 'titre', libelle: 'Titre', max: 120, requis: true },
      { nom: 'lieu', libelle: 'Lieu', max: 200 },
      { nom: 'description', libelle: 'Description', type: 'textarea', max: 1000 }
    ],
    resume: (l) => `${l.jour ? l.jour.split('-').reverse().join('/') + ' à ' : ''}${l.heure.slice(0, 5)} : ${l.titre}`,
    detail: (l) => [l.lieu, l.description].filter(Boolean).join('\n'),
    recharger: () => chargerProgramme()
  },
  parcours: {
    photo: true, // chaque étape peut avoir une photo
    champs: [

      { nom: 'periode', libelle: 'Période ou année', max: 60, requis: true },
      { nom: 'titre', libelle: 'Titre', max: 120, requis: true },
      { nom: 'recit', libelle: 'Récit', type: 'textarea', max: 3000 },
      { nom: 'type_etape', libelle: 'Type d’étape', type: 'select',
        options: ['Parcours personnel', 'Formation', 'Projet', 'Carrière Web & Mobile'] }
    ],
    resume: (l) => `${l.periode} : ${l.titre}`,
    detail: (l) => l.recit,
    recharger: () => chargerParcours()
  }
};

const etatEditeur = { evenements: { lignes: [], id: null }, ambitions: { lignes: [], id: null }, programme: { lignes: [], id: null }, parcours: { lignes: [], id: null } };

function construireFormulaire(table) {
  const form = $(`#form-${table}`);
  const champs = EDITEURS[table].champs.flatMap((c) => {
    const id = `${table}-${c.nom}`;
    const attributs = { id, name: c.nom, required: c.requis, maxlength: c.max };
    let champ;
    if (c.type === 'textarea') champ = el('textarea', { ...attributs, rows: 4 });
    else if (c.type === 'select') champ = el('select', attributs, ...c.options.map((o) => el('option', { value: o }, o)));
    else champ = el('input', { ...attributs, type: c.type || 'text' });
    return [el('label', { for: id }, c.libelle), champ];
  });

  if (EDITEURS[table].photo) {
    champs.push(
      el('label', { for: `${table}-photo` }, 'Photo (facultatif)'),
      el('input', { id: `${table}-photo`, name: 'photo', type: 'file', accept: 'image/jpeg,image/png,image/webp' }),
      el('label', { class: 'case', hidden: true, 'data-retirer': true },
        el('input', { type: 'checkbox', name: 'retirer_photo' }), 'Retirer la photo actuelle'));
  }

  form.append(
    ...champs,
    el('label', { class: 'case' }, el('input', { type: 'checkbox', name: 'publie', checked: true }), 'Visible sur le site'),
    el('button', { type: 'submit', class: 'btn btn--plein' }, 'Ajouter'),
    el('button', { type: 'button', class: 'btn btn--clair', hidden: true, 'data-annuler': true,
      onclick: () => reinitialiser(table) }, 'Annuler la modification')
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const { id, lignes } = etatEditeur[table];
    const valeurs = { publie: form.elements.publie.checked };
    EDITEURS[table].champs.forEach((c) => {
      valeurs[c.nom] = form.elements[c.nom].value.trim() || null;
    });
    if (!id) valeurs.ordre = lignes.reduce((max, l) => Math.max(max, l.ordre), 0) + 10;

    const envoi = $('button[type="submit"]', form);
    envoi.disabled = true;
    const fichier = form.elements.photo?.files[0];
    const ancienne = lignes.find((l) => l.id === id)?.photo_chemin;

    action(async () => {
      let nouveau = null;
      if (fichier) {
        const image = await reduireImage(fichier);
        const extension = image.type.split('/')[1].replace('jpeg', 'jpg');
        nouveau = `${table}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
        await requete(db.storage.from(CONFIG.BUCKET).upload(nouveau, image, { contentType: image.type }));
        valeurs.photo_chemin = nouveau;
      } else if (form.elements.retirer_photo?.checked) {
        valeurs.photo_chemin = null;
      }
      try {
        await ecrire(id
          ? db.from(table).update(valeurs).eq('id', id).select()
          : db.from(table).insert(valeurs).select());
      } catch (erreur) {
        if (nouveau) await db.storage.from(CONFIG.BUCKET).remove([nouveau]);
        throw erreur;
      }
      // L'ancien fichier n'est plus utilisé : on le supprime.
      if (ancienne && valeurs.photo_chemin !== undefined) {
        await db.storage.from(CONFIG.BUCKET).remove([ancienne]);
      }
      reinitialiser(table);
      await listerEditeur(table);
    }, id ? 'Modification enregistrée.' : 'Élément ajouté.').finally(() => { envoi.disabled = false; });
  });
}

function reinitialiser(table) {
  const form = $(`#form-${table}`);
  etatEditeur[table].id = null;
  form.reset();
  $('button[type="submit"]', form).textContent = 'Ajouter';
  $('[data-annuler]', form).hidden = true;
  const retirer = $('[data-retirer]', form);
  if (retirer) retirer.hidden = true;
}

function modifier(table, ligne) {
  const form = $(`#form-${table}`);
  etatEditeur[table].id = ligne.id;
  EDITEURS[table].champs.forEach((c) => {
    const valeur = ligne[c.nom] ?? '';
    form.elements[c.nom].value = c.type === 'time' ? valeur.slice(0, 5) : valeur;
  });
  form.elements.publie.checked = ligne.publie;
  const retirer = $('[data-retirer]', form);
  if (retirer) {
    form.elements.photo.value = '';
    form.elements.retirer_photo.checked = false;
    retirer.hidden = !ligne.photo_chemin;
  }
  $('button[type="submit"]', form).textContent = 'Enregistrer les modifications';
  $('[data-annuler]', form).hidden = false;
  form.scrollIntoView({ block: 'start' });
}

/** Déplace un élément d'un cran, puis renumérote toute la liste. */
function deplacer(table, index, sens) {
  const lignes = [...etatEditeur[table].lignes];
  [lignes[index], lignes[index + sens]] = [lignes[index + sens], lignes[index]];
  $$(`#admin-${table} button`).forEach((b) => { b.disabled = true; }); // évite les doubles clics
  action(async () => {
    await Promise.all(lignes.map((l, i) =>
      ecrire(db.from(table).update({ ordre: (i + 1) * 10 }).eq('id', l.id).select())));
  }, 'Ordre mis à jour.').then(() => listerEditeur(table));
}

async function listerEditeur(table) {
  const zone = $(`#admin-${table}`);
  const { resume, detail, triParDate } = EDITEURS[table];
  try {
    const q = db.from(table).select('*').order('ordre');
    const lignes = await requete(q.order(table === 'programme' ? 'heure' : 'created_at'));
    if (triParDate) lignes.sort(parDateEtHeure);
    etatEditeur[table].lignes = lignes;
    if (!lignes.length) return afficherEtat(zone, 'Rien pour l’instant. Remplissez le formulaire ci-dessus.');

    zone.replaceChildren(...lignes.map((l, i) => el('article', { class: 'carte element' },
      el('h4', {}, resume(l) + (l.publie ? '' : ' (masqué)')),
      detail(l) ? el('p', {}, detail(l)) : null,
      l.photo_chemin ? el('img', { src: urlPublique(l.photo_chemin), alt: '', loading: 'lazy' }) : null,
      el('div', { class: 'actions' },
        triParDate ? null : bouton('Monter', () => deplacer(table, i, -1), 'btn--clair', { disabled: i === 0 }),
        triParDate ? null : bouton('Descendre', () => deplacer(table, i, 1), 'btn--clair', { disabled: i === lignes.length - 1 }),
        bouton('Modifier', () => modifier(table, l)),
        bouton('Supprimer', () => {
          if (!confirm(`Supprimer définitivement « ${resume(l)} » ?`)) return;
          action(async () => {
            await ecrire(db.from(table).delete().eq('id', l.id).select());
            if (l.photo_chemin) await db.storage.from(CONFIG.BUCKET).remove([l.photo_chemin]);
            if (etatEditeur[table].id === l.id) reinitialiser(table);
            await listerEditeur(table);
          }, 'Élément supprimé.');
        }, 'btn--danger'))
    )));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, `Chargement impossible : ${erreur.message}`, 'erreur');
  }
}

/* --- Import du parcours depuis un fichier Word ---------------------------- */
// Bibliothèque « mammoth » : chargée seulement quand l'admin importe un document.
const URL_MAMMOTH = 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js';

function chargerMammoth() {
  if (window.mammoth) return Promise.resolve();
  return new Promise((ok, echec) => {
    const script = el('script', { src: URL_MAMMOTH });
    script.onload = () => ok();
    script.onerror = () => { script.remove(); echec(new Error('lecteur Word inaccessible, vérifiez votre connexion')); };
    document.head.append(script);
  });
}

/** Découpe les lignes du document en étapes : une ligne « année : titre » en ouvre une. */
function decouperEtapes(lignes) {
  const annee = '(?:19|20)\\d{2}';
  const mois = '(?:(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\\s+)?';
  const entete = new RegExp(
    `^(?:depuis\\s+|en\\s+)?(${mois}${annee}(?:\\s*(?:-|–|—|à)\\s*(?:${mois}${annee}|aujourd['’]hui|présent))?)`
    + `\\s*(?:[:|–—-]\\s*(.*))?$`, 'i');

  const etapes = [];
  let courante = null;
  for (const ligne of lignes) {
    const trouve = ligne.match(entete);
    if (trouve) {
      courante = { periode: trouve[1], titre: (trouve[2] || '').trim(), recit: [] };
      etapes.push(courante);
    } else if (courante) {
      // Année seule sur sa ligne : la ligne suivante sert de titre.
      if (!courante.titre) courante.titre = ligne;
      else courante.recit.push(ligne);
    }
    // Ce qui précède la première année (titre du document…) est ignoré.
  }
  return etapes.map((e) => ({
    periode: e.periode.slice(0, 60),
    titre: (e.titre || e.periode).slice(0, 120),
    recit: e.recit.join('\n').slice(0, 3000) || null,
    coupe: e.titre.length > 120 || e.recit.join('\n').length > 3000
  }));
}

/** Lit le .docx et renvoie ses paragraphes en texte brut (jamais de HTML affiché). */
async function lireLignesWord(fichier) {
  await chargerMammoth();
  const { value } = await window.mammoth.convertToHtml({ arrayBuffer: await fichier.arrayBuffer() });
  // DOMParser crée un document inerte : aucun script n'y est exécuté.
  const doc = new DOMParser().parseFromString(value, 'text/html');
  doc.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
  return $$('h1, h2, h3, h4, h5, h6, p, li', doc.body)
    .filter((n) => !n.querySelector('p, li')) // évite de lire deux fois un même texte
    .flatMap((n) => n.textContent.split('\n'))
    .map((t) => t.trim())
    .filter(Boolean);
}

function initImportWord() {
  const form = $('#form-import');
  const apercu = $('#import-apercu');
  const types = EDITEURS.parcours.champs.find((c) => c.nom === 'type_etape').options;
  $('#import-type').append(...types.map((t) => el('option', { value: t }, t)));
  let etapes = [];

  const afficherApercu = () => {
    if (!etapes.length) return apercu.replaceChildren();
    const ajouter = bouton(`Ajouter ces ${etapes.length} étape(s)`, () => {
      ajouter.disabled = true;
      action(async () => {
        const type = $('#import-type').value;
        const existantes = await requete(db.from('parcours').select('ordre'));
        const depart = existantes.reduce((max, l) => Math.max(max, l.ordre), 0);
        // Un seul envoi : tout est ajouté, ou rien.
        await ecrire(db.from('parcours').insert(etapes.map(({ periode, titre, recit }, i) => ({
          periode, titre, recit, type_etape: type, ordre: depart + (i + 1) * 10
        }))).select());
        etapes = [];
        form.reset();
        afficherApercu();
        await listerEditeur('parcours');
      }, 'Parcours importé.').finally(() => { ajouter.disabled = false; });
    }, 'btn--plein');

    apercu.replaceChildren(
      el('p', {}, 'Aperçu : rien n’est encore enregistré.'),
      ...etapes.map((e, i) => el('article', { class: 'carte element' },
        el('h4', {}, `${e.periode} : ${e.titre}`),
        e.recit ? el('p', {}, e.recit) : null,
        e.coupe ? el('small', {}, 'Texte trop long : il a été raccourci.') : null,
        el('div', { class: 'actions' },
          bouton('Retirer de l’import', () => { etapes.splice(i, 1); afficherApercu(); }))
      )),
      ajouter
    );
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fichier = $('#import-fichier').files[0];
    if (!fichier) return;
    etapes = [];
    afficherApercu();
    action(async () => {
      if (!/\.docx$/i.test(fichier.name)) throw new Error('choisissez un fichier .docx (pas .doc)');
      if (fichier.size > 5 * 1024 * 1024) throw new Error('document trop lourd (5 Mo maximum)');
      etapes = decouperEtapes(await lireLignesWord(fichier));
      if (!etapes.length) throw new Error('aucune ligne commençant par une année n’a été trouvée');
      afficherApercu();
    }, 'Document lu. Vérifiez l’aperçu puis confirmez.');
  });
}

/* --- Photos -------------------------------------------------------------- */

/** Réduit les grandes images avant l'envoi (économise les données mobiles). */
async function reduireImage(fichier, tailleMax = 1600, format = 'image/webp') {
  if (fichier.type === 'image/gif' && format === 'image/webp') return fichier; // on garde l'animation
  const image = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  const echelle = Math.min(1, tailleMax / Math.max(image.width, image.height));
  const toile = el('canvas', {
    width: Math.round(image.width * echelle), height: Math.round(image.height * echelle)
  });
  toile.getContext('2d').drawImage(image, 0, 0, toile.width, toile.height);
  const blob = await new Promise((ok) => toile.toBlob(ok, format, 0.82));
  return blob || fichier;
}

function initFormulairePhoto() {
  const form = $('#form-photo');

  const envoyerUne = async (fichier, role, legende) => {
    const image = await reduireImage(fichier);
    if (image.size > 5 * 1024 * 1024) throw new Error(`${fichier.name} est trop lourde (5 Mo maximum)`);
    const extension = image.type.split('/')[1].replace('jpeg', 'jpg');
    const chemin = `${role}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;

    await requete(db.storage.from(CONFIG.BUCKET).upload(chemin, image, {
      contentType: image.type, cacheControl: '31536000'
    }));
    try {
      await ecrire(db.from('photos').insert({ chemin, role, legende }).select());
    } catch (erreur) {
      // La fiche n'a pas été créée : on retire le fichier devenu orphelin.
      await db.storage.from(CONFIG.BUCKET).remove([chemin]);
      throw erreur;
    }
  };

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fichiers = Array.from(form.fichier.files);
    if (!fichiers.length) return;
    const envoi = $('button[type="submit"]', form);
    envoi.disabled = true;

    action(async () => {
      try {
        for (const [i, fichier] of fichiers.entries()) {
          envoi.textContent = `Envoi ${i + 1} sur ${fichiers.length}...`;
          await envoyerUne(fichier, form.role.value, form.legende.value.trim() || null);
        }
        form.reset();
      } finally {
        await listerPhotos(); // montre aussi les photos passées avant une erreur
      }
    }, `${fichiers.length} photo(s) ajoutée(s).`).finally(() => {
      envoi.disabled = false;
      envoi.textContent = 'Envoyer les photos';
    });
  });
}

const ROLES_PHOTO = { accueil: 'Page d’accueil', amis: 'Mes amis', galerie: 'Galerie', avatar: 'Avatar', fond: 'Arrière-plan de l’accueil' };

/** Fiche d'une photo : on peut changer sa rubrique, son texte, ou la supprimer. */
function fichePhoto(p) {
  const role = el('select', { 'aria-label': 'Rubrique' },
    ...Object.entries(ROLES_PHOTO).map(([v, t]) => el('option', { value: v }, t)));
  role.value = p.role;
  const legende = el('input', { type: 'text', maxlength: 200, 'aria-label': 'Texte de la photo',
    placeholder: 'Texte sous la photo', value: p.legende });

  return el('article', { class: 'carte element' },
    el('img', { src: urlPublique(p.chemin), alt: p.legende || '', loading: 'lazy' }),
    role, legende,
    el('div', { class: 'actions' },
      bouton('Enregistrer', () => action(async () => {
        await ecrire(db.from('photos')
          .update({ role: role.value, legende: legende.value.trim() || null })
          .eq('id', p.id).select());
        await listerPhotos();
      }, 'Photo mise à jour.')),
      bouton('Supprimer', () => {
        if (!confirm('Supprimer définitivement cette photo ?')) return;
        action(async () => {
          await ecrire(db.from('photos').delete().eq('id', p.id).select());
          await requete(db.storage.from(CONFIG.BUCKET).remove([p.chemin]));
          await listerPhotos();
        }, 'Photo supprimée.');
      }, 'btn--danger')));
}

async function listerPhotos() {
  const zone = $('#admin-photos');
  try {
    const photos = await requete(db.from('photos').select('*').order('created_at', { ascending: false }));
    if (!photos.length) return afficherEtat(zone, 'Aucune photo. Envoyez la première ci-dessus.');
    zone.replaceChildren(...photos.map(fichePhoto));
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, `Chargement impossible : ${erreur.message}`, 'erreur');
  }
}

/* --- Événement et direct ------------------------------------------------- */

const CHAMPS_TEXTE_CONFIG = ['url_direct', 'message_attente',
  'texte_accueil', 'texte_amis'];

async function remplirConfig() {
  const form = $('#form-config');
  // Le bouton reste bloqué tant que les valeurs actuelles ne sont pas chargées,
  // sinon un formulaire vide pourrait écraser la configuration.
  const envoi = $('button[type="submit"]', form);
  envoi.disabled = true;
  try {
    const c = await requete(db.from('config_event').select('*').eq('id', 1).single());
    CHAMPS_TEXTE_CONFIG.forEach((nom) => { form.elements[nom].value = c[nom] || ''; });
    form.elements.statut_direct.value = c.statut_direct;
    form.elements.moderation_active.checked = c.moderation_active;
    envoi.disabled = false;
  } catch (erreur) {
    console.error(erreur);
    afficherStatut(statutAdmin(), `Configuration illisible : ${erreur.message}`, true);
  }
}

function initFormulaireConfig() {
  const form = $('#form-config');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const champs = form.elements;
    const valeurs = {
      statut_direct: champs.statut_direct.value,
      moderation_active: champs.moderation_active.checked,
      updated_at: new Date().toISOString()
    };
    CHAMPS_TEXTE_CONFIG.forEach((nom) => { valeurs[nom] = champs[nom].value.trim() || null; });
    action(() => ecrire(db.from('config_event').update(valeurs).eq('id', 1).select()),
      'Direct et textes enregistrés.');
  });
}

/* --- Modération des vœux ------------------------------------------------- */
async function listerVoeuxAdmin() {
  const zone = $('#admin-voeux');
  try {
    const voeux = await requete(db.from('voeux').select('*').order('created_at', { ascending: false }));
    if (!voeux.length) return afficherEtat(zone, 'Aucun vœu reçu pour l’instant.');

    const attente = voeux.filter((v) => !v.approuve).length;
    const photos = await liensPhotosVoeux(voeux);
    const commentaires = (await chargerEchanges(voeux))?.commentaires || [];
    zone.replaceChildren(
      el('p', {}, `${voeux.length} vœu(x) reçu(s), dont ${attente} non publié(s).`),
      // Les messages en attente sont affichés en premier.
      ...[...voeux].sort((a, b) => a.approuve - b.approuve).map((v) => el('article', { class: 'carte element' },
        el('h4', {}, `${v.nom}${v.relation ? `, ${v.relation}` : ''} (${v.approuve ? 'publié' : 'non publié'})`),
        photos[v.photo_chemin] ? el('img', { src: photos[v.photo_chemin], alt: `Photo envoyée par ${v.nom}` }) : null,
        el('p', {}, v.message),
        lecteurVocal(photos[v.audio_chemin], v.nom),
        el('small', {}, formatDateCourte.format(new Date(v.created_at))),
        ...commentaires.filter((c) => c.voeu_id === v.id).map((c) => el('div', { class: 'commentaire-admin' },
          el('p', {}, `${c.nom} : ${c.texte}`),
          bouton('Supprimer ce commentaire', () => action(async () => {
            await ecrire(db.from('commentaires').delete().eq('id', c.id).select());
            await listerVoeuxAdmin();
          }, 'Commentaire supprimé.'), 'btn--danger'))),
        el('div', { class: 'actions' },
          bouton(v.approuve ? 'Masquer' : 'Approuver', () => action(async () => {
            await ecrire(db.from('voeux').update({ approuve: !v.approuve }).eq('id', v.id).select());
            await listerVoeuxAdmin();
          }, v.approuve ? 'Vœu masqué.' : 'Vœu publié.'), v.approuve ? 'btn--clair' : 'btn--plein'),
          bouton('Supprimer', () => {
            if (!confirm(`Supprimer définitivement le message de ${v.nom} ?`)) return;
            action(async () => {
              await ecrire(db.from('voeux').delete().eq('id', v.id).select());
              const fichiers = [v.photo_chemin, v.audio_chemin].filter(Boolean);
              if (fichiers.length) await requete(db.storage.from(CONFIG.BUCKET_VOEUX).remove(fichiers));
              await listerVoeuxAdmin();
            }, 'Vœu supprimé.');
          }, 'btn--danger'))
      ))
    );
  } catch (erreur) {
    console.error(erreur);
    afficherEtat(zone, `Chargement impossible : ${erreur.message}`, 'erreur');
  }
}

/* --- Connexion ----------------------------------------------------------- */
const CHARGEURS_ONGLETS = {
  photos: listerPhotos,
  evenements: () => listerEditeur('evenements'),
  ambitions: () => listerEditeur('ambitions'),
  programme: () => listerEditeur('programme'),
  parcours: () => listerEditeur('parcours'),
  config: () => Promise.all([remplirConfig(), listerChatAdmin()]),
  voeux: listerVoeuxAdmin
};
let ongletActif = 'photos';

function ouvrirOnglet(nom) {
  ongletActif = nom;
  $$('[data-onglet]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.onglet === nom)));
  $$('[data-panneau]').forEach((p) => { p.hidden = p.dataset.panneau !== nom; });
  afficherStatut(statutAdmin(), '');
  CHARGEURS_ONGLETS[nom]();
}

let utilisateurAffiche = null;

async function majSession(session) {
  const form = $('#form-connexion');
  const statut = $('#connexion-statut');
  const identifiant = session?.user?.id || null;
  if (identifiant && identifiant === utilisateurAffiche) return; // simple renouvellement du jeton

  let autorise = false;
  if (session) {
    const { data, error } = await db.rpc('is_admin');
    autorise = !error && data === true;
    if (!autorise) {
      afficherStatut(statut, error
        ? 'Vérification impossible. Le script schema.sql a-t-il été exécuté ?'
        : 'Ce compte n’est pas administrateur (voir le README, étape 4).', true);
      await db.auth.signOut();
    }
  }

  utilisateurAffiche = autorise ? identifiant : null;
  form.hidden = autorise;
  $('#tableau-bord').hidden = !autorise;
  if (autorise) {
    form.reset();
    afficherStatut(statut, '');
    $('#admin-qui').textContent = `Connecté : ${session.user.email}`;
    ouvrirOnglet(ongletActif);
  } else {
    // On efface les données d'administration restées à l'écran.
    $$('.admin__liste').forEach((z) => z.replaceChildren());
    $('#form-import').reset();
  }
}

function initAdmin() {
  construireFormulaire('evenements');
  construireFormulaire('ambitions');
  construireFormulaire('programme');
  construireFormulaire('parcours');
  initImportWord();
  initFormulairePhoto();
  initFormulaireConfig();
  $$('[data-onglet]').forEach((b) => b.addEventListener('click', () => ouvrirOnglet(b.dataset.onglet)));

  const form = $('#form-connexion');
  const statut = $('#connexion-statut');

  if (!db) {
    $('button[type="submit"]', form).disabled = true;
    afficherStatut(statut, 'Renseignez d’abord les clés Supabase dans app.js.', true);
    form.addEventListener('submit', (e) => e.preventDefault());
    return;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const envoi = $('button[type="submit"]', form);
    envoi.disabled = true;
    afficherStatut(statut, 'Connexion en cours...');
    const { error } = await db.auth.signInWithPassword({
      email: form.email.value.trim(), password: form.password.value
    });
    envoi.disabled = false;
    if (error) afficherStatut(statut, 'E-mail ou mot de passe incorrect, ou connexion impossible.', true);
    else form.password.value = '';
  });

  $('#btn-deconnexion').addEventListener('click', () => db.auth.signOut());

  // setTimeout : Supabase déconseille d'appeler l'API directement dans ce rappel.
  db.auth.onAuthStateChange((_evenement, session) => setTimeout(() => majSession(session), 0));
}

/* ---------------------------------------------------------------------------
   9. DÉMARRAGE
   ------------------------------------------------------------------------- */
/** Un clic sur une photo l'affiche en grand. */
function initVisionneuse() {
  const boite = $('#visionneuse');
  document.addEventListener('click', (e) => {
    const image = e.target.closest('main .galerie img, .photos-accueil img, .voeu__photo, .frise__photo');
    if (!image || !boite.showModal) return;
    $('img', boite).src = image.src;
    $('img', boite).alt = image.alt;
    boite.showModal();
  });
  boite.addEventListener('click', (e) => { if (e.target === boite) boite.close(); });
}

function demarrer() {
  initVisionneuse();
  initNavigation();
  initPartage();
  initFormulaireVoeu();
  initChat();
  initAdmin();
  lancerConfettis();

  majDecompte();
  setInterval(majDecompte, 1000);

  ['#liste-evenements', '#liste-parcours', '#liste-ambitions', '#galerie', '#amis', '#liste-voeux', '#liste-programme', '#zone-direct']
    .forEach((z) => afficherEtat($(z), 'Chargement...', 'chargement'));
  chargerContenuPublic();

  // Le statut du direct se met à jour tout seul, sans recharger la page.
  if (db) {
    setInterval(() => {
      if (!document.hidden) chargerConfig().catch(console.error);
    }, CONFIG.ACTUALISATION_MS);
  }
}

demarrer();
