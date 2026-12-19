// Chargé tout en haut de /voix (avant l'affichage). Cette page vit dans l'application (cadre de
// assistant-widget.js) : ouverte seule, elle renvoie vers l'onglet Kora. Elle suit le thème choisi.
(() => {
  if (window.parent === window) { location.replace('/app#kora'); return; }
  const suivre = t => { if (t) document.documentElement.dataset.theme = t; };
  try { suivre(localStorage.getItem('sh-theme')); } catch { /* navigation privée */ }
  addEventListener('storage', e => { if (e.key === 'sh-theme') suivre(e.newValue); });
})();
