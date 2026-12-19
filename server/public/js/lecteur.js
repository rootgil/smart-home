// Lecteur de musique de la page /voix : liste des chansons du serveur (server/sons/) et commandes.
// Le son lui-même est joué par sons.js ; ici, seulement l'affichage. La voix et les boutons agissent
// sur le même lecteur, donc « mets de la musique » s'affiche aussi ici.
/* global Sons */
import { icon } from './icons.js';

const $ = id => document.getElementById(id);
const chansons = $('chansons'), lecteur = $('lecteur'), avance = $('avance'), volume = $('volume');
let fichiers = [], glisse = false;       // glisse : l'utilisateur déplace le curseur de lecture

// « Artiste - Titre.mp3 » -> { artiste, titre }
function decrire(fichier) {
  const nom = fichier.replace(/\.[a-z0-9]+$/i, ''), i = nom.indexOf(' - ');
  return i > 0 ? { artiste: nom.slice(0, i).trim(), titre: nom.slice(i + 3).trim() } : { artiste: '', titre: nom };
}
const duree = s => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––');

// --- onglets ---
const onglets = document.querySelectorAll('[data-onglet]');
function ouvrir(nom) {
  onglets.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.onglet === nom)));
  $('log').hidden = $('effacer').hidden = nom !== 'conversation';
  $('musique').hidden = nom !== 'musique';
  if (nom === 'musique') charger();
}
onglets.forEach(b => b.addEventListener('click', () => ouvrir(b.dataset.onglet)));

// --- liste des chansons ---
async function charger() {
  try {
    const r = await fetch('/api/music');
    if (!r.ok) return;
    fichiers = await r.json();
  } catch { return; }                    // serveur injoignable : on garde la liste affichée
  $('nbChansons').textContent = fichiers.length || '';
  $('sansChanson').hidden = fichiers.length > 0;
  chansons.replaceChildren(...fichiers.map((f, i) => {
    const { artiste, titre } = decrire(f);
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.className = 'chanson'; b.dataset.fichier = f;
    b.innerHTML = `<span class="ico"></span><span class="txt"><b></b><small></small></span>`;
    b.querySelector('b').textContent = titre;
    b.querySelector('small').textContent = artiste;
    b.addEventListener('click', () => {
      Sons.deverrouiller();
      if (Sons.etat().fichier === f) Sons.basculer();
      else Sons.jouer({ son: 'musique', fichiers, debut: i });
    });
    li.append(b);
    return li;
  }));
  afficher(Sons.etat());
}

// --- lecteur ---
let iconePlay = '', annonce = null;
function afficher(e) {
  const son = !!e.genre && !e.pause;     // l'application le montre sur le bouton micro
  if (son !== annonce) { annonce = son; window.parent.postMessage({ type: 'voix:son', joue: son }, location.origin); }
  lecteur.hidden = !e.genre;
  const musique = e.genre === 'musique', joue = musique && !e.pause;
  for (const b of chansons.querySelectorAll('.chanson')) {
    const actuelle = musique && b.dataset.fichier === e.fichier, nom = actuelle && joue ? 'pause' : 'play';
    b.toggleAttribute('aria-current', actuelle);
    const ico = b.querySelector('.ico');
    if (ico.dataset.nom !== nom) { ico.dataset.nom = nom; ico.innerHTML = icon(nom, 'sm'); }
  }
  if (!e.genre) return;
  const { artiste, titre } = musique ? decrire(e.fichier) : { artiste: 'Ambiance', titre: e.nom };
  $('titre').textContent = titre;
  $('artiste').textContent = e.bloque ? 'Touchez ▶ pour autoriser le son' : artiste;
  for (const id of ['precedent', 'lire', 'suivant', 'temps']) $(id).hidden = !musique;
  const nom = joue ? 'pause' : 'play';
  if (iconePlay !== nom) { iconePlay = nom; $('lire').innerHTML = icon(nom); $('lire').setAttribute('aria-label', joue ? 'Pause' : 'Lecture'); }
  if (document.activeElement !== volume) volume.value = e.volume;
  if (!musique || glisse) return;
  avance.max = Number.isFinite(e.duree) ? e.duree : 0;
  avance.value = e.temps;
  avance.setAttribute('aria-valuetext', `${duree(e.temps)} sur ${duree(e.duree)}`);
  $('ecoule').textContent = duree(e.temps);
  $('total').textContent = duree(e.duree);
}
Sons.onChange(afficher);

$('lire').addEventListener('click', () => Sons.basculer());
$('suivant').addEventListener('click', () => Sons.suivante(fichiers));
$('precedent').addEventListener('click', () => Sons.precedente());
$('stop').addEventListener('click', () => Sons.arreter());
avance.addEventListener('input', () => { glisse = true; $('ecoule').textContent = duree(Number(avance.value)); });
avance.addEventListener('change', () => { glisse = false; Sons.aller(Number(avance.value)); });
volume.addEventListener('input', () => Sons.reglerVolume(Number(volume.value)));

charger();
