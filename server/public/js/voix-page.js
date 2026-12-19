// Coque de la page /voix : mêmes icônes, logo, thème et barre latérale que l'application.
// La logique de l'assistant reste dans voix.js.
import { injectIcons, hydrateIcons } from './icons.js';

const $$ = sel => document.querySelectorAll(sel);

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#f3f5f8' : '#07090d';
  try { localStorage.setItem('sh-theme', theme); } catch { /* navigation privée */ }
}
let saved = null;
try { saved = localStorage.getItem('sh-theme'); } catch { /* navigation privée */ }
applyTheme(saved || 'dark');

injectIcons();
hydrateIcons();

$$('[data-theme-toggle]').forEach(b => b.addEventListener('click', () =>
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')));

$$('[data-logout]').forEach(b => b.addEventListener('click', async () => {
  await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  location.href = '/app';
}));

// Mode widget (page ouverte dans le panneau flottant de l'application) : bouton Fermer et touche Échap
if (document.documentElement.classList.contains('widget')) {
  const fermer = () => window.parent.postMessage({ type: 'voix:fermer' }, location.origin);
  document.getElementById('fermer').addEventListener('click', fermer);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
}

// Réglages de l'appareil : ouverts sur PC, repliés sur téléphone (la pièce reste visible en résumé)
const reglages = document.getElementById('reglages');
const choix = document.getElementById('piece');
const pieceNom = document.getElementById('pieceNom');
const petitEcran = matchMedia('(max-width: 900px)');
const plier = () => { reglages.open = !petitEcran.matches; };
plier();
petitEcran.addEventListener('change', plier);
const nommer = () => { pieceNom.textContent = choix.options[choix.selectedIndex]?.text || ''; };
choix.addEventListener('change', nommer);
nommer();   // voix.js (déjà exécuté) a remis la pièce enregistrée

fetch('/api/me', { credentials: 'same-origin' })
  .then(r => (r.ok ? r.json() : null))
  .then(me => {
    if (!me || !me.username) return;
    $$('[data-username]').forEach(el => { el.textContent = me.username; });
    $$('[data-role]').forEach(el => { el.textContent = me.role === 'admin' ? 'Administrateur' : 'Membre'; });
    $$('[data-avatar]').forEach(el => { el.textContent = me.username.slice(0, 1); });
  })
  .catch(() => {});
