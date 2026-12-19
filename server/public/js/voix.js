// Assistant vocal : parole -> texte (navigateur), POST /api/voice, texte -> parole (navigateur).
// Fonctionne sur PC et sur téléphone. Le micro n'est autorisé par le navigateur qu'en HTTPS
// (ou sur localhost) : voir README, « Le téléphone comme micro et haut-parleur ».
// Chaque appareil choisit sa pièce : il reçoit les sons demandés pour cette pièce (« mets de la pluie dans la chambre »).
const $ = id => document.getElementById(id);
const log = $('log'), mic = $('mic'), continu = $('continu'), rapide = $('rapide'), warn = $('warn');
const choixPiece = $('piece'), lecture = $('lecture'), stop = $('stop');
const micLbl = $('micLbl'), vide = $('vide'), silence = $('silence');

function ajoute(cls, txt, detail) {
  const li = document.createElement('li'); li.className = cls; li.textContent = txt;
  if (detail) { const s = document.createElement('small'); s.textContent = detail; li.append(s); }
  log.prepend(li);
  if (vide) vide.hidden = true;
}
function avertir(html) { warn.hidden = false; warn.innerHTML = html; }

// --- pièce de cet appareil (gardée dans le navigateur) ---
choixPiece.value = localStorage.getItem('sh-piece') || 'salon';
const socket = io({ withCredentials: true });
const annoncerPiece = () => socket.emit('piece', choixPiece.value);
socket.on('connect', annoncerPiece);
socket.on('connect_error', () => avertir('Connectez-vous d\'abord dans <a href="/app">l\'application</a>, puis revenez sur cette page.'));
choixPiece.addEventListener('change', () => { localStorage.setItem('sh-piece', choixPiece.value); annoncerPiece(); Sons.deverrouiller(); });

// --- voix de la réponse ---
let enTrainDeParler = false, sonEnAttente = null;
function dire(txt) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(txt); u.lang = 'fr-FR'; u.rate = 1.1;
  enTrainDeParler = true;
  u.onend = u.onerror = () => { enTrainDeParler = false; if (sonEnAttente) { Sons.jouer(sonEnAttente); sonEnAttente = null; } };
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

// --- sons reçus pour cette pièce ---
socket.on('son', m => {
  if (m.type === 'arreter') { sonEnAttente = null; Sons.arreter(); }
  else if (m.type === 'volume') Sons.changerVolume(m.sens);
  else if (m.type === 'jouer') {
    if (enTrainDeParler) { sonEnAttente = m; setTimeout(() => { if (sonEnAttente === m) { Sons.jouer(m); sonEnAttente = null; } }, 4000); }
    else Sons.jouer(m);
  }
});
Sons.onChange(nom => {
  lecture.hidden = stop.hidden = !nom; lecture.textContent = nom ? `♪ ${nom}` : '';
  if (silence) silence.hidden = !!nom;
});
stop.addEventListener('click', () => Sons.arreter());

// --- envoi d'une phrase, avec mesure du temps ---
async function envoyer(txt, ecouteMs) {
  Sons.deverrouiller();
  ajoute('moi', txt);
  const t0 = performance.now();
  try {
    const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: txt, piece: choixPiece.value }) });
    if (r.status === 401 || r.status === 403) {
      avertir('Connectez-vous d\'abord dans <a href="/app">l\'application</a>, puis revenez sur cette page.');
      return;
    }
    const d = await r.json();
    const aller = Math.round(performance.now() - t0);
    const phrase = d.phrase || d.error || 'Réponse inattendue du serveur.';
    dire(phrase);
    const parts = [];
    if (ecouteMs != null) parts.push(`écoute ${ecouteMs} ms`);
    parts.push(`serveur ${aller} ms${d.ms != null ? ` (calcul ${d.ms} ms)` : ''}`);
    ajoute('maison', phrase, parts.join(' · '));
  } catch { ajoute('maison', 'Serveur injoignable.'); }
}

$('f').addEventListener('submit', e => {
  e.preventDefault();
  const i = $('t');
  if (i.value.trim()) envoyer(i.value.trim());
  i.value = '';
});

// --- reconnaissance vocale ---
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!window.isSecureContext) {
  mic.disabled = true;
  avertir('Micro bloqué : le navigateur ne l\'autorise qu\'en HTTPS (ou sur le PC du serveur). Vous pouvez quand même écrire la commande.');
} else if (!SR) {
  mic.disabled = true;
  avertir('Reconnaissance vocale indisponible sur ce navigateur : utilisez Google Chrome (ou écrivez la commande).');
} else {
  const rec = new SR(); rec.lang = 'fr-FR'; let actif = false;
  // Réponse rapide : on n'attend pas que le service de reconnaissance « valide » la phrase
  // (souvent 0,5 à 1 s de silence) ; si le texte provisoire ne bouge plus pendant ATTENTE_MS, on l'envoie.
  const ATTENTE_MS = 450;
  let envoyes = new Set(), minuterie = null, tChangement = 0, dernierTexte = '';

  function traiter(txt, index, ecouteMs) {
    if (envoyes.has(index)) return;
    txt = txt.trim();
    if (continu.checked) {
      const m = txt.match(/^(ok |hey )?maison[ ,]*(.*)$/i);
      if (!m) return;
      txt = m[2];
      if (!txt) return;   // « maison » seul : on attend la suite
    }
    envoyes.add(index);
    envoyer(txt, ecouteMs);
    if (!continu.checked) { actif = false; rec.abort(); }
  }

  rec.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const txt = e.results[i][0].transcript;
      if (e.results[i].isFinal) {
        clearTimeout(minuterie);
        traiter(txt, i, Math.round(performance.now() - tChangement));
      } else if (rapide.checked) {
        if (txt !== dernierTexte) { dernierTexte = txt; tChangement = performance.now(); }
        clearTimeout(minuterie);
        minuterie = setTimeout(() => traiter(txt, i, ATTENTE_MS), ATTENTE_MS);
      } else {
        tChangement = performance.now();
      }
    }
  };
  rec.onend = () => {
    clearTimeout(minuterie);
    if (actif && continu.checked) { try { rec.start(); } catch { /* déjà relancé */ } }
    else { actif = false; mic.classList.remove('on'); micLbl.textContent = 'Parler'; }
  };
  rec.onerror = e => { if (e.error === 'not-allowed') { actif = false; ajoute('maison', 'Autorisez le micro dans le navigateur.'); } };
  mic.addEventListener('click', () => {
    Sons.deverrouiller();
    if (actif) { actif = false; rec.stop(); return; }
    actif = true; envoyes = new Set(); dernierTexte = '';
    rec.continuous = continu.checked; rec.interimResults = rapide.checked;
    mic.classList.add('on'); micLbl.textContent = 'J\'écoute…'; rec.start();
  });
}
