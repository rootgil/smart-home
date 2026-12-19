// =====================================================================
//  Kora dans l'application. Un seul cadre (iframe /voix), chargé à la
//  première ouverture et jamais rechargé : il s'affiche en petit (bouton
//  micro, par-dessus la page) ou en grand (onglet Kora). Changer de page
//  ou d'affichage ne coupe donc ni la musique, ni l'écoute continue.
// =====================================================================
const fab = document.getElementById('assistFab');
const panel = document.getElementById('assistPanel');
const pc = matchMedia('(min-width: 901px)');     // téléphone : toujours plein écran, avec un bouton Fermer
let cadre = null, grand = false, revenir = () => {};

function charger() {
  if (cadre) return;
  cadre = document.createElement('iframe');
  cadre.src = '/voix?widget';
  cadre.title = 'Kora, assistante vocale';
  cadre.allow = 'microphone; autoplay';
  cadre.addEventListener('load', adapter);
  panel.append(cadre);
}
// en grand sur PC, la page montre son titre à la place de l'en-tête du panneau
function adapter() { cadre?.contentDocument?.documentElement.classList.toggle('grand', grand && pc.matches); }
pc.addEventListener('change', adapter);

function afficher(ouvert) {
  if (ouvert) charger();
  panel.hidden = !ouvert;
  panel.classList.toggle('grand', grand);
  document.body.classList.toggle('assist-open', ouvert);
  document.body.classList.toggle('kora-grand', grand);
  fab.setAttribute('aria-expanded', String(ouvert));
  fab.setAttribute('aria-label', ouvert ? 'Fermer Kora' : 'Parler à Kora');
  adapter();
}

/** Appelé à chaque changement d'onglet : Kora en grand sur le sien, rangée sur les autres. */
export function surOnglet(nom) {
  if (nom === 'kora') { grand = true; afficher(true); }
  else if (grand) { grand = false; afficher(false); }
}
/** Déconnexion : on retire le cadre (musique et micro compris). */
export function retirerKora() {
  grand = false;
  cadre?.remove(); cadre = null;
  fab.classList.remove('joue');
  afficher(false);
}
/** Ce que fait le bouton Fermer quand Kora est en grand (téléphone). */
export function quandFermee(f) { revenir = f; }

function fermer() {
  if (panel.hidden) return;
  if (grand) { if (!pc.matches) revenir(); return; }
  afficher(false);
  fab.focus();
}
fab.addEventListener('click', () => {
  if (!panel.hidden) { fermer(); return; }
  afficher(true);
  cadre.focus();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
// messages du cadre : bouton Fermer (ou Échap), et musique en cours (note sur le bouton micro)
window.addEventListener('message', e => {
  if (e.origin !== location.origin || e.source !== cadre?.contentWindow) return;
  if (e.data?.type === 'voix:fermer') fermer();
  if (e.data?.type === 'voix:son') fab.classList.toggle('joue', e.data.joue === true);
});
