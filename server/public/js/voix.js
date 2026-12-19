// Assistant vocal : parole -> texte (navigateur, ou OpenAI par le serveur), POST /api/voice, texte -> parole (navigateur).
// Fonctionne sur PC et sur téléphone. Le micro n'est autorisé par le navigateur qu'en HTTPS
// (ou sur localhost) : voir README, « Le téléphone comme micro et haut-parleur ».
// Un seul appareil, comme une enceinte connectée : les sons demandés (« mets de la pluie ») sont joués ici.
const $ = id => document.getElementById(id);
const log = $('log'), mic = $('mic'), continu = $('continu'), warn = $('warn');
const micLbl = $('micLbl');

function bulle(cls, txt, detail) {
  const li = document.createElement('li'); li.className = cls; li.textContent = txt;
  if (detail) { const s = document.createElement('small'); s.textContent = detail; li.append(s); }
  return li;
}
function ajoute(cls, txt, detail) { log.prepend(bulle(cls, txt, detail)); }

// --- conversation gardée par le serveur : réaffichée au chargement, effaçable ---
const guide = log.querySelector('.guide'), effacer = $('effacer');
(async () => {
  try {
    const r = await fetch('/api/voice/history');
    if (!r.ok) return;
    const echanges = await r.json();
    log.setAttribute('aria-live', 'off');          // un lecteur d'écran ne relit pas tout l'historique
    guide.before(...echanges.reverse().flatMap(e => [bulle('maison', e.kora, e.ts.slice(0, 16)), bulle('moi', e.moi)]));
    setTimeout(() => log.setAttribute('aria-live', 'polite'), 500);
  } catch { /* serveur injoignable : conversation vide */ }
})();
effacer.addEventListener('click', async () => {
  if (!confirm('Effacer toute la conversation avec Kora ?')) return;
  const r = await fetch('/api/voice/history', { method: 'DELETE' }).catch(() => null);
  if (r?.ok) log.replaceChildren(guide); else ajoute('maison', 'La conversation n\'a pas pu être effacée.');
});
function avertir(html) { warn.hidden = false; warn.innerHTML = html; }

// --- liaison temps réel : cet assistant reçoit les sons à jouer ---
const socket = io({ withCredentials: true });
socket.on('connect', () => socket.emit('voix'));
socket.on('connect_error', () => avertir('Connectez-vous d\'abord dans <a href="/app" target="_top">l\'application</a>, puis revenez sur cette page.'));

// --- voix de la réponse ---
let enTrainDeParler = false, sonEnAttente = null;
function dire(txt) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(txt); u.lang = 'fr-FR'; u.rate = 1.1;
  enTrainDeParler = true;
  u.onend = u.onerror = () => { enTrainDeParler = false; if (sonEnAttente) { Sons.jouer(sonEnAttente); sonEnAttente = null; } };
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

// --- sons à jouer sur cet appareil ---
socket.on('son', m => {
  if (m.type === 'arreter') { sonEnAttente = null; Sons.arreter(); }
  else if (m.type === 'suivant') { sonEnAttente = null; Sons.suivante(m.fichiers); }
  else if (m.type === 'volume') Sons.changerVolume(m.sens);
  else if (m.type === 'jouer') {
    if (enTrainDeParler) { sonEnAttente = m; setTimeout(() => { if (sonEnAttente === m) { Sons.jouer(m); sonEnAttente = null; } }, 4000); }
    else Sons.jouer(m);
  }
});

// --- envoi d'une phrase, avec mesure du temps ---
async function envoyer(txt, ecouteMs) {
  Sons.deverrouiller();
  ajoute('moi', txt);
  const t0 = performance.now();
  try {
    const r = await fetch('/api/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: txt }) });
    if (r.status === 401 || r.status === 403) {
      avertir('Connectez-vous d\'abord dans <a href="/app" target="_top">l\'application</a>, puis revenez sur cette page.');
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
// Deux moteurs pour le bouton « Parler » : le navigateur (par défaut) ou OpenAI (Réglages > Kora, admin).
// L'écoute continue utilise toujours le navigateur : avec OpenAI, il faudrait lui envoyer tout ce qui se dit.
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let parOpenAI = false;
let arreterEcoute = null;   // fonction d'arrêt de l'écoute en cours, null au repos

function etatMicro(texte) { mic.classList.toggle('on', !!texte); micLbl.textContent = texte || 'Parler'; }

async function lireOptions() {
  try {
    const r = await fetch('/api/voice/options');
    if (r.ok) parOpenAI = (await r.json()).openai;
  } catch { /* serveur injoignable : on garde le réglage connu */ }
  const possible = window.isSecureContext && (SR || parOpenAI);
  mic.disabled = !possible;
  continu.disabled = !(window.isSecureContext && SR);
  if (continu.disabled) continu.checked = false;
  if (possible) warn.hidden = true;
  else if (!window.isSecureContext) avertir('Micro bloqué : le navigateur ne l\'autorise qu\'en HTTPS (ou sur le PC du serveur). Vous pouvez quand même écrire la commande.');
  else avertir('Reconnaissance vocale indisponible sur ce navigateur : utilisez Google Chrome (ou écrivez la commande).');
}
socket.on('connect', lireOptions);
socket.on('options', lireOptions);
lireOptions();

// Moteur 1 : le navigateur. Seules les phrases validées partent (jamais un texte provisoire, qui peut être coupé).
function ecouterNavigateur() {
  const rec = new SR(), enContinu = continu.checked;
  let actif = true, finParole = null;
  rec.lang = 'fr-FR'; rec.continuous = enContinu; rec.interimResults = false;
  rec.onspeechend = () => { finParole = performance.now(); };
  rec.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (!e.results[i].isFinal) continue;
      let txt = e.results[i][0].transcript.trim();
      if (enContinu) {
        // mot d'éveil « Kora » (variantes de la reconnaissance : Cora, Korah, Corá, Quora…) ou « maison »
        const sansAccent = txt.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const m = sansAccent.match(/^(?:(?:ok|hey|dis|bonjour)[ ,]+)?(?:kora|korah|cora|corah|corra|quora|kaura|caura|maison)\b[ ,.!?]*(.*)$/i);
        if (!m) continue;
        txt = txt.slice(txt.length - m[1].length);   // la suite, avec ses accents d'origine
      }
      if (txt) envoyer(txt, finParole && Math.round(performance.now() - finParole));
    }
  };
  rec.onend = () => {
    if (actif && enContinu && continu.checked) { try { rec.start(); return; } catch { /* on s'arrête */ } }
    arreterEcoute = null; etatMicro('');
  };
  rec.onerror = e => {
    if (e.error === 'not-allowed') { actif = false; ajoute('maison', 'Autorisez le micro dans le navigateur.'); }
    else if (e.error === 'network') { actif = false; ajoute('maison', 'La reconnaissance vocale du navigateur a besoin d\'Internet.'); }
  };
  arreterEcoute = () => { actif = false; rec.stop(); };
  etatMicro('J\'écoute…');
  rec.start();
}

// Moteur 2 : OpenAI. On enregistre jusqu'au silence (ou un second appui), le serveur fait transcrire le son.
const SILENCE_MS = 1200, ATTENTE_MAX_MS = 6000, DUREE_MAX_MS = 15000;
async function ecouterOpenAI() {
  let annule = false;
  arreterEcoute = () => { annule = true; };
  etatMicro('J\'écoute…');
  let flux;
  try { flux = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { arreterEcoute = null; etatMicro(''); ajoute('maison', 'Autorisez le micro dans le navigateur.'); return; }
  const liberer = () => flux.getTracks().forEach(t => t.stop());
  if (annule) { liberer(); arreterEcoute = null; etatMicro(''); return; }

  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  const enr = new MediaRecorder(flux, type ? { mimeType: type } : {});
  const morceaux = [];
  const ctx = new AudioContext(), analyse = ctx.createAnalyser();
  ctx.createMediaStreamSource(flux).connect(analyse);
  const ondes = new Float32Array(analyse.fftSize);
  const debut = performance.now();
  let plancher = 0.02, aParle = false, dernierSon = debut, envoyerSon = true;
  const finir = garder => { if (enr.state === 'inactive') return; envoyerSon = garder; enr.stop(); };

  const mesure = setInterval(() => {
    analyse.getFloatTimeDomainData(ondes);
    const niveau = Math.sqrt(ondes.reduce((s, v) => s + v * v, 0) / ondes.length), t = performance.now();
    plancher = Math.min(plancher, Math.max(niveau, 0.003));   // bruit de fond de la pièce
    if (niveau > Math.max(0.012, plancher * 3)) { aParle = true; dernierSon = t; }
    if (aParle ? t - dernierSon > SILENCE_MS : t - debut > ATTENTE_MAX_MS) finir(aParle);
    else if (t - debut > DUREE_MAX_MS) finir(true);
  }, 50);

  enr.ondataavailable = e => { if (e.data.size) morceaux.push(e.data); };
  enr.onstop = async () => {
    clearInterval(mesure); liberer(); ctx.close();
    try {
      if (!envoyerSon) { ajoute('maison', 'Je n\'ai rien entendu. Touchez le micro et réessayez.'); return; }
      mic.disabled = true; etatMicro('Je transcris…');
      const t0 = performance.now(), son = new Blob(morceaux, { type: enr.mimeType });
      const r = await fetch('/api/voice/audio', { method: 'POST', headers: { 'Content-Type': son.type }, body: son });
      const d = await r.json();
      if (!r.ok) ajoute('maison', d.error || 'Transcription impossible.');
      else if (!d.text) ajoute('maison', 'Je n\'ai rien compris. Réessayez.');
      else await envoyer(d.text, Math.round(performance.now() - t0));
    } catch { ajoute('maison', 'Serveur injoignable.'); }
    finally { mic.disabled = false; arreterEcoute = null; etatMicro(''); }
  };
  arreterEcoute = () => finir(true);
  enr.start();
}

mic.addEventListener('click', () => {
  Sons.deverrouiller();
  if (arreterEcoute) { arreterEcoute(); return; }
  if ('speechSynthesis' in window) speechSynthesis.cancel();   // Kora se tait pour ne pas s'entendre elle-même
  if (parOpenAI && !continu.checked) ecouterOpenAI(); else ecouterNavigateur();
});
