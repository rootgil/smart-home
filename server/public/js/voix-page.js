// Habillage de la page /voix : icônes, bouton Fermer, options repliables.
// La logique de l'assistante reste dans voix.js.
import { injectIcons, hydrateIcons } from './icons.js';

injectIcons();
hydrateIcons();

// Bouton Fermer et touche Échap : c'est l'application qui range le panneau
const fermer = () => window.parent.postMessage({ type: 'voix:fermer' }, location.origin);
document.getElementById('fermer').addEventListener('click', fermer);
document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });

// Options d'écoute : ouvertes en grand, repliées dans le panneau et sur téléphone
const reglages = document.getElementById('reglages');
const petit = matchMedia('(max-width: 900px)');
const plier = () => { reglages.open = !petit.matches; };
plier();
petit.addEventListener('change', plier);
