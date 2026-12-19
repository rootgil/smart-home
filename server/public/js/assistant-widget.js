// =====================================================================
//  Assistant vocal en widget : bouton flottant (en bas à droite) qui
//  ouvre la page /voix en mode widget dans un panneau, par-dessus
//  l'application (plein écran sur téléphone). Le panneau est seulement
//  masqué à la fermeture : la musique et l'écoute continue se poursuivent.
// =====================================================================
const fab = document.getElementById('assistFab');
const panel = document.getElementById('assistPanel');

function ouvrir() {
  if (!panel.firstElementChild) {
    const f = document.createElement('iframe');
    f.src = '/voix?widget';
    f.title = 'Assistant vocal';
    f.allow = 'microphone; autoplay';
    panel.append(f);
  }
  panel.hidden = false;
  document.body.classList.add('assist-open');
  fab.setAttribute('aria-expanded', 'true');
  fab.setAttribute('aria-label', "Fermer l'assistant vocal");
  panel.firstElementChild.focus();
}

function fermer() {
  if (panel.hidden) return;
  panel.hidden = true;
  document.body.classList.remove('assist-open');
  fab.setAttribute('aria-expanded', 'false');
  fab.setAttribute('aria-label', "Ouvrir l'assistant vocal");
  fab.focus();
}

fab.addEventListener('click', () => (panel.hidden ? ouvrir() : fermer()));
document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
// bouton Fermer (ou Échap) à l'intérieur du panneau
window.addEventListener('message', e => {
  if (e.origin === location.origin && e.data?.type === 'voix:fermer') fermer();
});
