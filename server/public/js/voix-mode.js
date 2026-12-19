// Chargé tout en haut de /voix (avant l'affichage) : thème enregistré et mode « widget »
// (page ouverte dans le panneau flottant de l'application : sans menus, avec un bouton Fermer).
(() => {
  const root = document.documentElement;
  try { const t = localStorage.getItem('sh-theme'); if (t) root.dataset.theme = t; } catch { /* navigation privée */ }
  if (new URLSearchParams(location.search).has('widget') && window.parent !== window) root.classList.add('widget');
})();
