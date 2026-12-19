// =====================================================================
//  SmartHome - application web (navigateur)
//  Modules : icons.js (icônes), ui.js (fenêtres, notifications),
//            charts.js (graphes). Aucune donnée n'est insérée dans le
//            HTML sans passer par esc().
// =====================================================================
/* global io */
import { injectIcons, hydrateIcons, icon } from './icons.js';
import { $, $$, esc, toast, confirmDialog, promptPassword, criticalDialog, animateNumber, beep } from './ui.js';
import { METRICS, renderChart, stats } from './charts.js';
import { surOnglet, retirerKora, quandFermee } from './assistant-widget.js';

let me = null;
let socket = null;
let live = { telemetry: null, state: null, online: false };
let settings = {};
let alerts = [];
let currentTab = 'dash';
let serverDown = false;
const spark = { temp: [], hum: [], light: [], gas: [], soil: [] };
const SPARK_POINTS = 40;

// ---------------------------------------------------------------------
// Thème
// ---------------------------------------------------------------------
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#f3f5f8' : '#07090d';
  $$('#themeSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.themeV === theme)));
  try { localStorage.setItem('sh-theme', theme); } catch { /* navigation privée */ }
  if (currentTab === 'history' && lastHistory) drawChart();
}
const savedTheme = (() => { try { return localStorage.getItem('sh-theme'); } catch { return null; } })();

// ---------------------------------------------------------------------
// Appels à l'API
// ---------------------------------------------------------------------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && url !== '/api/login') {
    showLogin('Votre session a expiré, reconnectez-vous.');
    throw Object.assign(new Error('Connexion requise'), { silent: true });
  }
  if (res.status === 403 && data.mustChange) {
    forcePasswordChange();
    throw Object.assign(new Error(data.error), { silent: true });
  }
  if (!res.ok) throw Object.assign(new Error(data.error || `Erreur ${res.status}`), { status: res.status, data });
  return data;
}

const fail = (title, err) => { if (!err.silent) toast({ type: 'error', title, text: err.message }); };

// ---------------------------------------------------------------------
// Connexion
// ---------------------------------------------------------------------
function showLogin(message = '') {
  socket?.disconnect();
  socket = null;
  me = null;
  retirerKora();
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  setLoginMsg(message, message ? 'info' : 'error');
  $('#loginForm').username.focus();
}

function setLoginMsg(text, kind = 'error') {
  const el = $('#loginMsg');
  el.innerHTML = text ? `${icon(kind === 'error' ? 'alert' : 'info', 'sm')}<span>${esc(text)}</span>` : '';
  el.classList.toggle('mute', kind !== 'error');
}

let lockTimer = null;
function startLockCountdown(secs) {
  const btn = $('#loginBtn');
  clearInterval(lockTimer);
  btn.disabled = true;
  const tick = () => {
    if (secs <= 0) { clearInterval(lockTimer); btn.disabled = false; btn.textContent = 'Se connecter'; setLoginMsg(''); return; }
    btn.textContent = `Réessayer dans ${secs--} s`;
  };
  setLoginMsg('Trop d\'essais : connexion temporairement bloquée par sécurité.');
  tick();
  lockTimer = setInterval(tick, 1000);
}

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  const btn = $('#loginBtn');
  if (!f.username.value || !f.password.value) { setLoginMsg('Saisissez votre identifiant et votre mot de passe.'); return; }
  btn.disabled = true;
  btn.innerHTML = '<span class="spin"></span>';
  try {
    const user = await api('POST', '/api/login', { username: f.username.value.trim(), password: f.password.value });
    f.password.value = '';
    setLoginMsg('');
    btn.disabled = false; btn.textContent = 'Se connecter';
    me = user;
    if (user.mustChange) await forcePasswordChange();
    else startApp();
  } catch (err) {
    f.password.value = '';
    if (err.status === 429) return startLockCountdown(err.data?.retryIn || 60);
    btn.disabled = false; btn.textContent = 'Se connecter';
    setLoginMsg(err.message);
    f.password.focus();
  }
});

$$('.login .reveal').forEach(b => b.addEventListener('click', () => {
  const input = b.previousElementSibling;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  b.innerHTML = icon(show ? 'eyeOff' : 'eye');
}));

let forcing = false;
async function forcePasswordChange() {
  if (forcing) return;
  forcing = true;
  socket?.disconnect();
  await promptPassword({
    title: 'Choisissez votre mot de passe',
    text: 'Par sécurité, le mot de passe provisoire doit être remplacé avant d\'accéder à la maison.',
    askCurrent: true, dismissable: false, okLabel: 'Valider',
    onSubmit: async v => {
      try { await api('PUT', '/api/me/password', v); return null; }
      catch (err) { return err.message; }
    },
  });
  forcing = false;
  toast({ type: 'ok', title: 'Mot de passe enregistré' });
  me = await api('GET', '/api/me');
  startApp();
}

async function logout() {
  await api('POST', '/api/logout').catch(() => {});
  showLogin('Vous êtes déconnecté.');
}
$$('[data-logout]').forEach(b => b.addEventListener('click', logout));
$$('[data-theme-toggle]').forEach(b => b.addEventListener('click', () =>
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light')));
$$('#themeSeg button').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.themeV)));

// ---------------------------------------------------------------------
// Démarrage de l'application
// ---------------------------------------------------------------------
async function startApp() {
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  const isAdmin = me.role === 'admin';
  $$('[data-username]').forEach(el => { el.textContent = me.username; });
  $$('[data-role]').forEach(el => { el.textContent = isAdmin ? 'Administrateur' : 'Membre'; });
  $$('[data-avatar]').forEach(el => { el.textContent = me.username.slice(0, 1); });
  $$('.admin-only').forEach(el => el.classList.toggle('hidden', !isAdmin));

  try {
    [settings, live] = await Promise.all([api('GET', '/api/settings'), api('GET', '/api/state')]);
  } catch (err) { return fail('Chargement impossible', err); }
  seedSparks();
  renderAll();
  loadAlerts();
  connectSocket();
  const fromHash = location.hash.slice(1);
  openTab(['dash', 'lamps', 'alerts', 'history', 'settings', 'kora'].includes(fromHash) ? fromHash : 'dash');
}

function connectSocket() {
  socket?.disconnect();
  socket = io({ withCredentials: true });
  socket.on('snapshot', s => { live = s; renderAll(); });
  socket.on('telemetry', t => { live.telemetry = t; pushSpark(t); renderTelemetry(); });
  socket.on('state', s => { const prev = live.state; live.state = s; renderState(prev); });
  socket.on('status', s => {
    if (s.online !== live.online) toast({ type: s.online ? 'ok' : 'warn', title: s.online ? 'Maison en ligne' : 'Maison hors ligne' });
    live.online = s.online; renderOnline();
  });
  socket.on('alert', onAlert);
  socket.on('alert_update', a => {
    const i = alerts.findIndex(x => x.id === a.id);
    if (i >= 0) alerts[i] = a;
    renderAlerts();
  });
  socket.on('connect', () => {
    if (!serverDown) return;
    // retour après une coupure : on recharge l'état et les alertes manquées
    serverDown = false;
    renderOnline();
    api('GET', '/api/state').then(s => { live = s; renderAll(); }).catch(() => {});
    loadAlerts();
    toast({ type: 'ok', title: 'Connexion au serveur rétablie', ms: 2500 });
  });
  socket.on('disconnect', reason => {
    serverDown = true;
    renderOnline();
    // le serveur a coupé (déconnexion ou mot de passe changé ailleurs) : on vérifie la session
    if (reason === 'io server disconnect') api('GET', '/api/me').catch(() => {});
  });
  let retrying = false;
  socket.on('connect_error', () => {
    serverDown = true;
    renderOnline();
    if (retrying) return;
    retrying = true;
    // session expirée pendant la coupure : Socket.IO ne réessaie pas, /api/me renverra vers la connexion
    const retry = ms => setTimeout(() => { retrying = false; if (me && socket && !socket.connected) socket.connect(); }, ms);
    api('GET', '/api/me').then(() => retry(3000)).catch(err => { if (!err.silent) retry(5000); });
  });
}

// ---------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------
function openTab(name) {
  currentTab = name;
  $$('[data-tab]').forEach(b => {
    if (b.dataset.tab === name) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  $$('.view').forEach(v => v.classList.toggle('hidden', v.id !== `view-${name}`));
  history.replaceState(null, '', `#${name}`);
  window.scrollTo({ top: 0 });
  surOnglet(name);
  if (name === 'history') loadHistory();
  if (name === 'settings') loadSettingsTab();
  if (name === 'alerts') renderAlerts();
}
$$('[data-tab]').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab)));
quandFermee(() => openTab('dash'));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => openTab(b.dataset.goto)));

// ---------------------------------------------------------------------
// Accueil
// ---------------------------------------------------------------------
const pad = n => String(n).padStart(2, '0');
const DAYS = ['DIM.', 'LUN.', 'MAR.', 'MER.', 'JEU.', 'VEN.', 'SAM.'];

function renderClock() {
  const d = new Date();
  $('[data-now]').textContent = `${DAYS[d.getDay()]} ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const h = d.getHours();
  const hello = h < 5 ? 'Bonne nuit' : h < 18 ? 'Bonjour' : 'Bonsoir';
  $('[data-greeting]').textContent = me ? `${hello}, ${me.username}` : hello;
}
setInterval(renderClock, 20_000);

function renderAll() { renderClock(); renderOnline(); renderTelemetry(); renderState(); }

function renderOnline() {
  const usable = live.online && !serverDown;
  $$('[data-online-chip]').forEach(chip => {
    chip.className = `chip ${usable ? 'ok live' : 'bad'}`;
    chip.lastElementChild.textContent = serverDown ? 'Serveur injoignable' : live.online ? 'En ligne' : 'Hors ligne';
  });
  $('#serverStrip').classList.toggle('hidden', !serverDown);
  $('#offlineStrip').classList.toggle('hidden', live.online || serverDown);
  $$('[data-offline-strip]').forEach(el => el.classList.toggle('hidden', live.online || serverDown));
  $$('[data-ctl]').forEach(c => c.classList.toggle('off', !usable));
  $$('[data-ctl] button, .scene').forEach(b => { b.disabled = !usable; });
}

async function seedSparks() {
  try {
    const d = new Date();
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const rows = await api('GET', `/api/history/measurements?from=${day}&to=${day}`);
    for (const k of Object.keys(spark)) spark[k] = rows.slice(-SPARK_POINTS).map(r => r[k]).filter(v => typeof v === 'number');
    renderTelemetry();
  } catch { /* sans historique, les courbes se rempliront en direct */ }
}

function pushSpark(t) {
  for (const k of Object.keys(spark)) {
    if (typeof t[k] !== 'number') continue;
    spark[k].push(t[k]);
    if (spark[k].length > SPARK_POINTS) spark[k].shift();
  }
}

function drawSpark(svgLine, values) {
  if (!svgLine) return;
  if (values.length < 2) { svgLine.setAttribute('points', ''); return; }
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${24 - ((v - min) / span) * 22}`);
  svgLine.setAttribute('points', pts.join(' '));
}

function renderTelemetry() {
  const t = live.telemetry || {};
  const set = (key, decimals = 0) => {
    const box = $(`[data-kpi="${key}"]`);
    animateNumber($('[data-v]', box), t[key], decimals);
    drawSpark($('polyline', box), spark[key] || []);
    return box;
  };
  set('temp', 1); set('hum'); set('soil');
  const lightBox = $('[data-kpi="light"]');
  if (t.lightDigital === 1) {   // module lumière tout ou rien : Jour / Nuit au lieu d'un %
    const v = $('[data-v]', lightBox);
    cancelAnimationFrame(Number(v.dataset.raf || 0)); v.dataset.v = '';
    v.textContent = typeof t.light === 'number' ? (t.light < (settings.lightDark ?? 30) ? 'Nuit' : 'Jour') : '–';
    $('small', lightBox).hidden = true;
    drawSpark($('polyline', lightBox), spark.light || []);
  } else {
    $('small', lightBox).hidden = false;
    set('light');
  }
  set('gas').classList.toggle('alert', (t.gas ?? 0) > (settings.gasLimit ?? 1800));
  $('[data-kpi="soil"]').classList.toggle('alert', typeof t.soil === 'number' && t.soil < (settings.soilDry ?? 40));
  $('[data-fan-info]').textContent = `En auto : marche à ${settings.tempOn} °C, arrêt à ${settings.tempOff} °C.`;
  $('[data-light-now]').textContent = typeof t.light === 'number'
    ? (t.light < (settings.lightDark ?? 30) ? 'Capteur : il fait sombre (lampes allumées en automatique)'
                                            : 'Capteur : il fait jour (lampes éteintes en automatique)')
    : 'Capteur : pas encore de mesure';
  $('[data-water-info]').textContent = typeof t.soil === 'number'
    ? `Auto : arrose sous ${settings.soilDry} %, s'arrête à ${settings.soilTarget} %`
    : `Auto à ${pad(settings.waterHour ?? 7)}:${pad(settings.waterMin ?? 0)} (pas de capteur de sol)`;
}

const setChip = (el, cls, text) => { el.className = `chip ${cls}`; el.textContent = text; };

// Modules non câblés sur la carte (liste « modules » publiée par l'ESP32) : atténués + puce
function renderModules(mods) {
  $$('[data-module]').forEach(el => {
    const absent = !!mods && mods[el.dataset.module] === false;
    el.classList.toggle('absent', absent);
    let chip = el.querySelector(':scope > .absent-chip, :scope > .card-head > .absent-chip');
    if (absent && !chip) {
      chip = document.createElement('span');
      chip.className = 'chip absent-chip';
      chip.textContent = 'Non installé';
      (el.querySelector(':scope > .card-head') || el).append(chip);
    } else if (!absent && chip) chip.remove();
  });
}

function renderState(prev) {
  const s = live.state;
  if (!s) return;
  renderModules(s.modules);
  $$('[data-set]').forEach(b => {
    const on = !!s[b.dataset.set];
    b.setAttribute('aria-checked', String(on));
    $(`[data-lhs="${b.dataset.set}"]`)?.classList.toggle('on', on);
  });
  const lampsOn = ['lamp_salon', 'lamp_cuisine', 'lamp_chambre', 'lamp_ext'].filter(k => s[k]).length;
  $('[data-lamps-count]').textContent = `${lampsOn} / 4 allumée${lampsOn > 1 ? 's' : ''}`;
  $('[data-lamps-all]').setAttribute('aria-checked', String(lampsOn === 4));
  $('[data-lights-auto]').setAttribute('aria-checked', String(s.modes?.lights === 'auto' && s.modes?.ext === 'auto'));
  const lidOpen = s.bin_lid === 'open';
  setChip($('[data-bin-lid]'), lidOpen ? 'accent' : '', lidOpen ? 'Ouverte' : 'Fermée');
  const binBtn = $('[data-bin-toggle]');
  binBtn.textContent = lidOpen ? 'Fermer' : 'Ouvrir';
  binBtn.dataset.next = lidOpen ? 'close' : 'open';
  $$('[data-mode]').forEach(seg => {
    const mode = s.modes?.[seg.dataset.mode];
    $$('button', seg).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.m === mode)));
  });
  $('[data-gate-state]').textContent = s.gate === 'open' ? 'Ouvert' : 'Fermé';
  $$('[data-scenario]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scenario === s.scenario)));

  setChip($('[data-armed]'), s.armed ? 'warn' : 'ok', s.armed ? 'Armée' : 'Désarmée');
  const ALARM_TXT = { fire: 'Incendie', gas: 'Fumée ou gaz', intrusion: 'Intrusion' };
  const active = [];
  for (const k of ['fire', 'gas', 'intrusion']) {
    const on = !!s.alarms?.[k];
    if (on) active.push(ALARM_TXT[k]);
    setChip($(`[data-alarm="${k}"]`), on ? 'bad live' : 'ok', on ? ALARM_TXT[k] : 'RAS');
  }
  setChip($('[data-fire-pump]'), s.fire_pump ? 'bad' : '', s.fire_pump ? 'En marche' : 'Arrêtée');
  $('#alarmStrip').classList.toggle('hidden', active.length === 0);
  ringForActiveAlarms(s.alarms || {});
  $('[data-alarm-text]').innerHTML = active.length ? `<b>Alarme en cours :</b> ${esc(active.join(', '))}` : '';
  if (prev && prev.gate !== s.gate) toast({ type: 'info', title: s.gate === 'open' ? 'Portail ouvert' : 'Portail fermé' });
}

// --- Commandes ---
const LABELS = { lamp_salon: 'Lampe salon', lamp_cuisine: 'Lampe cuisine', lamp_chambre: 'Lampe chambre',
                 lamp_ext: 'Éclairage extérieur', fan: 'Ventilateur', water_pump: 'Pompe d\'arrosage', buzzer: 'Buzzer',
                 lights: 'Éclairage intérieur', ext: 'Extérieur', water: 'Arrosage' };

async function send(cmd, okTitle) {
  try {
    await api('POST', '/api/command', cmd);
    toast({ type: 'ok', title: okTitle, text: 'Commande envoyée à la maison', ms: 2500 });
    return true;
  } catch (err) { fail('Commande refusée', err); return false; }
}

$$('[data-set]').forEach(b => b.addEventListener('click', async () => {
  const value = b.getAttribute('aria-checked') !== 'true';
  b.setAttribute('aria-checked', String(value));         // retour visuel immédiat, l'état réel suit
  const ok = await send({ action: 'set', target: b.dataset.set, value }, `${LABELS[b.dataset.set]} ${value ? 'allumé(e)' : 'éteint(e)'}`);
  if (!ok) b.setAttribute('aria-checked', String(!value)); // échec : on revient à l'état précédent
}));
$$('[data-mode]').forEach(seg => $$('button', seg).forEach(b => b.addEventListener('click', () => {
  if (b.getAttribute('aria-pressed') === 'true') return;
  send({ action: 'mode', target: seg.dataset.mode, value: b.dataset.m },
       `${LABELS[seg.dataset.mode]} : mode ${b.dataset.m === 'auto' ? 'automatique' : 'manuel'}`);
})));
$$('[data-gate]').forEach(b => b.addEventListener('click', () =>
  send({ action: 'gate', value: b.dataset.gate }, b.dataset.gate === 'open' ? 'Ouverture du portail' : 'Fermeture du portail')));
$('[data-water-now]').addEventListener('click', () => send({ action: 'water' }, 'Arrosage lancé'));
// Page Test rapide : interrupteur des 4 lampes, couvercle de la poubelle
$('[data-lamps-all]').addEventListener('click', async e => {
  const b = e.currentTarget;
  const value = b.getAttribute('aria-checked') !== 'true';
  b.setAttribute('aria-checked', String(value));          // retour visuel immédiat
  try {
    await api('POST', '/api/lamps', { value });
    toast({ type: 'ok', title: value ? 'Toutes les lampes allumées' : 'Toutes les lampes éteintes', text: 'Commande envoyée à la maison', ms: 2500 });
  } catch (err) { b.setAttribute('aria-checked', String(!value)); fail('Commande refusée', err); }
});
$('[data-lights-auto]').addEventListener('click', async e => {
  const b = e.currentTarget;
  const auto = b.getAttribute('aria-checked') !== 'true';
  const value = auto ? 'auto' : 'manual';
  b.setAttribute('aria-checked', String(auto));
  try {
    await api('POST', '/api/command', { action: 'mode', target: 'lights', value });
    await api('POST', '/api/command', { action: 'mode', target: 'ext', value });
    toast({ type: 'ok', title: auto ? 'Éclairage automatique' : 'Éclairage manuel',
            text: auto ? 'Les lampes suivent la photorésistance' : 'Les lampes restent comme vous les réglez', ms: 2500 });
  } catch (err) { b.setAttribute('aria-checked', String(!auto)); fail('Commande refusée', err); }
});
$('[data-bin-toggle]').addEventListener('click', e => {
  const value = e.currentTarget.dataset.next === 'close' ? 'close' : 'open';
  send({ action: 'bin', value }, value === 'open' ? 'Ouverture de la poubelle' : 'Fermeture de la poubelle');
});

const SCENE_NAME = { away: 'Absent', night: 'Nuit', home: 'Retour' };
$$('[data-scenario]').forEach(b => b.addEventListener('click', async () => {
  try {
    await api('POST', '/api/scenario', { name: b.dataset.scenario });
    toast({ type: 'ok', title: `Scénario ${SCENE_NAME[b.dataset.scenario]} activé`, ms: 2500 });
  } catch (err) { fail('Scénario refusé', err); }
}));

// ---------------------------------------------------------------------
// Alarmes
// ---------------------------------------------------------------------
const LEVEL = { critical: ['Critique', 'bad'], high: ['Élevé', 'warn'], info: ['Info', ''] };
const STATUS = { new: ['Nouvelle', 'accent'], seen: ['Vue', ''], resolved: ['Résolue', 'ok'] };
const ALERT_ICON = { fire: 'flame', gas: 'gas', intrusion: 'siren', offline: 'wifiOff', bin_full: 'bin',
                     water_skip: 'sprout', auth_lock: 'lock', badge_denied: 'tag', unknown_badge: 'tag' };
let alertFilter = 'all';

async function loadAlerts() {
  try { alerts = await api('GET', '/api/alerts'); renderAlerts(); }
  catch (err) { fail('Alarmes indisponibles', err); }
}

// Alarmes déjà en cours (application ouverte ou rechargée pendant l'alarme) :
// la plateforme sonne aussi, une fois par alarme, même si l'alerte est arrivée avant.
const ringing = new Set();
function ringForActiveAlarms(alarms) {
  const TXT = { fire: 'Incendie en cours dans la maison', gas: 'Détection de fumée ou de gaz dans la maison (MQ-2)', intrusion: 'Intrusion en cours dans la maison' };
  for (const k of Object.keys(TXT)) {
    if (!alarms[k]) { ringing.delete(k); continue; }   // alarme terminée : pourra resonner la prochaine fois
    if (ringing.has(k) || document.querySelector('dialog.dlg.critical[open]')) continue;
    ringing.add(k);
    criticalDialog({ type: k, message: TXT[k], ts: '' }).then(choice => { if (choice === 'view') openTab('alerts'); });
  }
}

function onAlert(a) {
  alerts.unshift(a);
  renderAlerts();
  if (a.level === 'critical') {
    // déjà affichée via l'état de la maison (arrivé avant l'alerte) : pas de seconde fenêtre
    if (ringing.has(a.type) && document.querySelector('dialog.dlg.critical[open]')) return;
    ringing.add(a.type);
    criticalDialog(a).then(choice => { if (choice === 'view') openTab('alerts'); });
  } else {
    if (a.level === 'high') { beep(2); navigator.vibrate?.(300); }   // alerte importante : double bip
    toast({ type: a.level === 'high' ? 'warn' : 'info', title: a.level === 'high' ? 'Alerte' : 'Notification', text: a.message, ms: 6000 });
  }
}

function renderAlerts() {
  const unread = alerts.filter(a => a.status === 'new').length;
  $$('[data-alert-count]').forEach(el => { el.textContent = unread > 99 ? '99+' : unread; el.classList.toggle('hidden', unread === 0); });
  const list = alerts.filter(a => alertFilter === 'all' || (alertFilter === 'open' ? a.status !== 'resolved' : a.status === alertFilter));
  $('#alertList').innerHTML = list.map(a => {
    const [lvlTxt, lvlCls] = LEVEL[a.level] || LEVEL.info;
    const [stTxt, stCls] = STATUS[a.status] || STATUS.new;
    return `<div class="item ${a.status === 'new' ? 'unread' : ''}">
      <div class="ico ${a.status === 'resolved' ? '' : lvlCls}">${icon(ALERT_ICON[a.type] || 'alert')}</div>
      <div class="body"><div class="title">${esc(a.message)}</div>
        <div class="meta"><span class="mono">${esc(a.ts)}</span><span class="chip ${lvlCls}">${lvlTxt}</span><span class="chip ${stCls}">${stTxt}</span></div></div>
      <div class="actions">
        ${a.status === 'new' ? `<button class="btn sm" data-alert="${a.id}" data-st="seen">${icon('eye', 'sm')}Vu</button>` : ''}
        ${a.status !== 'resolved' ? `<button class="btn sm" data-alert="${a.id}" data-st="resolved">${icon('check', 'sm')}Résolu</button>` : ''}
      </div></div>`;
  }).join('') || `<div class="empty">${icon('shield')}<span>Aucune alerte${alertFilter === 'all' ? '' : ' dans ce filtre'}.</span></div>`;
}

$('#alertList').addEventListener('click', async e => {
  const b = e.target.closest('[data-alert]');
  if (!b) return;
  b.disabled = true;
  try {
    await api('PATCH', `/api/alerts/${encodeURIComponent(b.dataset.alert)}`, { status: b.dataset.st });
    if (b.dataset.st === 'resolved') toast({ type: 'ok', title: 'Alerte résolue', ms: 2500 });
  } catch (err) { b.disabled = false; fail('Action impossible', err); }
});
$$('#alertFilter button').forEach(b => b.addEventListener('click', () => {
  alertFilter = b.dataset.f;
  $$('#alertFilter button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  renderAlerts();
}));

// ---------------------------------------------------------------------
// Historique
// ---------------------------------------------------------------------
let metric = 'climate';
let period = '24h';
let lastHistory = null;

$('#metricSeg').innerHTML = Object.entries(METRICS)
  .map(([k, m]) => `<button data-metric="${k}" aria-pressed="${k === metric}">${esc(m.label)}</button>`).join('');
$$('#metricSeg button').forEach(b => b.addEventListener('click', () => {
  metric = b.dataset.metric;
  $$('#metricSeg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  if (lastHistory) drawChart();
}));
$$('#periodSeg button').forEach(b => b.addEventListener('click', () => {
  period = b.dataset.p;
  $$('#periodSeg button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  $('#customDates').classList.toggle('hidden', period !== 'custom');
  loadHistory();
}));
['#hFrom', '#hTo'].forEach(id => $(id).addEventListener('change', () => { if (period === 'custom') loadHistory(); }));

const dayStr = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
$('#hFrom').value = dayStr(new Date(Date.now() - 6 * 864e5));
$('#hTo').value = dayStr(new Date());

const tsStr = d => `${dayStr(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

function periodRange() {
  const now = new Date();
  if (period === '1h') return { from: dayStr(new Date(now - 36e5)), to: dayStr(now), since: tsStr(new Date(now - 36e5)) };
  if (period === '24h') return { from: dayStr(new Date(now - 864e5)), to: dayStr(now), since: tsStr(new Date(now - 864e5)) };
  if (period === '7d') return { from: dayStr(new Date(now - 6 * 864e5)), to: dayStr(now), since: '' };
  let from = $('#hFrom').value, to = $('#hTo').value;
  if (from > to) [from, to] = [to, from];
  return { from, to, since: '' };
}

let historyReq = 0;
async function loadHistory() {
  const { from, to, since } = periodRange();
  // since est appliqué par le serveur AVANT l'échantillonnage : la période 1 h garde sa précision
  const qs = `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}${since ? `&since=${encodeURIComponent(since)}` : ''}`;
  const req = ++historyReq;
  try {
    const [rows, actions] = await Promise.all([
      api('GET', `/api/history/measurements?${qs}`),
      api('GET', `/api/history/actions?${qs}`),
    ]);
    if (req !== historyReq) return;          // une demande plus récente est en cours
    lastHistory = rows;
    drawChart();
    renderActions(actions);
  } catch (err) { fail('Historique indisponible', err); }
}

function drawChart() {
  const m = METRICS[metric];
  const fmt = (v, d) => (v === undefined || v === null ? '–' : v.toFixed(d));
  const main = m.series[0];
  const st = stats(lastHistory, main.key);
  const unit = main.unit ? ` ${main.unit}` : '';
  $('#stats').innerHTML = [['Dernière', 'last'], ['Minimum', 'min'], ['Moyenne', 'avg'], ['Maximum', 'max']]
    .map(([lbl, k]) => `<div class="stat"><div class="label">${lbl} · ${esc(main.label)}</div>
      <div class="v">${st ? esc(fmt(st[k], main.decimals)) : '–'}<span class="mute small">${esc(unit)}</span></div></div>`).join('');
  $('#legend').innerHTML = m.series.map((s, i) => `<span><i class="${i ? 'a2' : ''}"></i>${esc(s.label)}${s.unit ? ` (${esc(s.unit)})` : ''}</span>`).join('') +
    (m.threshold ? `<span><i class="th"></i>${esc(m.threshold.label)}</span>` : '');
  $('#pointsInfo').textContent = `${lastHistory.length} POINTS`;
  renderChart($('#chart'), lastHistory, metric, settings);
}

const SOURCE = { app: ['Appli', 'accent'], badge: ['Badge', 'ok'], auto: ['Auto', ''], auth: ['Sécurité', 'warn'] };
const ACTION_ICON = { set: 'bulb', mode: 'sliders', gate: 'gate', water: 'sprout', scenario: 'home', alert: 'bell',
                      settings: 'sliders', badge: 'tag', user: 'users', login: 'user', logout: 'logout',
                      login_failed: 'lock', password: 'key', ack: 'shield' };

function renderActions(actions) {
  $('#actionsInfo').textContent = `${actions.length} ENTRÉES`;
  $('#actionList').innerHTML = actions.map(a => {
    const [srcTxt, srcCls] = SOURCE[a.source] || [esc(a.source), ''];
    return `<div class="item">
      <div class="ico ${a.action === 'login_failed' ? 'warn' : ''}">${icon(ACTION_ICON[a.action] || 'activity')}</div>
      <div class="body"><div class="title">${esc(a.detail || a.action)}</div>
        <div class="meta"><span class="mono">${esc(a.ts)}</span><span>${esc(a.actor)}</span></div></div>
      <div class="actions"><span class="chip ${srcCls}">${srcTxt}</span></div></div>`;
  }).join('') || `<div class="empty">${icon('calendar')}<span>Rien sur cette période.</span></div>`;
}

// ---------------------------------------------------------------------
// Réglages
// ---------------------------------------------------------------------
async function loadSettingsTab() {
  applyTheme(document.documentElement.dataset.theme);
  if (me.role !== 'admin') return;
  try {
    settings = await api('GET', '/api/settings');
    const f = $('#settingsForm');
    for (const [k, v] of Object.entries(settings)) if (f.elements[k]) f.elements[k].value = v;
    const [badges, users, voix] = await Promise.all([api('GET', '/api/badges'), api('GET', '/api/users'), api('GET', '/api/voice/options')]);
    $('#voixOpenAI').setAttribute('aria-checked', String(voix.openai));
    $('#voixOpenAI').disabled = !voix.cle;
    if (!voix.cle) $('#voixOpenAIHint').textContent = 'Ajoutez OPENAI_API_KEY dans server/.env, puis redémarrez le serveur.';
    renderBadges(badges);
    renderUsers(users);
  } catch (err) { fail('Réglages indisponibles', err); }
}

$('#settingsForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  const btn = $('[type="submit"]', e.target);
  btn.disabled = true;
  try {
    settings = await api('PUT', '/api/settings', body);
    toast({ type: 'ok', title: 'Réglages enregistrés', text: 'Envoyés à la maison.' });
    renderTelemetry();
  } catch (err) { fail('Réglages refusés', err); }
  btn.disabled = false;
});

$('#voixOpenAI').addEventListener('click', async e => {
  const b = e.currentTarget, value = b.getAttribute('aria-checked') !== 'true';
  b.setAttribute('aria-checked', String(value));          // retour visuel immédiat
  try {
    settings = await api('PUT', '/api/settings', { voixOpenAI: value });
    toast({ type: 'ok', title: value ? 'Kora écoute avec OpenAI' : 'Kora écoute avec le navigateur', ms: 2500 });
  } catch (err) { b.setAttribute('aria-checked', String(!value)); fail('Réglage refusé', err); }
});

function renderBadges(list) {
  $('#badgeList').innerHTML = list.map(b => `<div class="item">
      <div class="ico ${b.active ? 'accent' : ''}">${icon('tag')}</div>
      <div class="body"><div class="title">${esc(b.label)}</div>
        <div class="meta"><span class="mono">${esc(b.uid)}</span><span class="chip ${b.active ? 'ok' : 'bad'}">${b.active ? 'Actif' : 'Révoqué'}</span></div></div>
      <div class="actions">
        <button class="btn sm" data-badge="${esc(b.uid)}" data-active="${b.active ? 0 : 1}">${b.active ? 'Révoquer' : 'Réactiver'}</button>
        <button class="btn sm icon-only ghost" data-delbadge="${esc(b.uid)}" data-label="${esc(b.label)}" aria-label="Supprimer le badge">${icon('trash', 'sm')}</button>
      </div></div>`).join('') || `<div class="empty">${icon('tag')}<span>Aucun badge enregistré.</span></div>`;
}

$('#badgeForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    renderBadges(await api('POST', '/api/badges', body));
    e.target.reset();
    toast({ type: 'ok', title: 'Badge ajouté', text: body.label });
  } catch (err) { fail('Badge refusé', err); }
});

$('#badgeList').addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t) return;
  try {
    if (t.dataset.badge) {
      const revoke = t.dataset.active === '0';
      if (revoke && !await confirmDialog({ title: 'Révoquer ce badge ?', iconName: 'tag', okLabel: 'Révoquer', danger: true,
        text: `Le badge <span class="mono">${esc(t.dataset.badge)}</span> n'ouvrira plus le portail.` })) return;
      renderBadges(await api('PATCH', `/api/badges/${encodeURIComponent(t.dataset.badge)}`, { active: !revoke }));
      toast({ type: 'ok', title: revoke ? 'Badge révoqué' : 'Badge réactivé' });
    }
    if (t.dataset.delbadge) {
      if (!await confirmDialog({ title: `Supprimer le badge « ${t.dataset.label} » ?`, danger: true, okLabel: 'Supprimer',
        text: `Le badge <span class="mono">${esc(t.dataset.delbadge)}</span> ne pourra plus ouvrir le portail. Cette action est enregistrée dans le journal.` })) return;
      renderBadges(await api('DELETE', `/api/badges/${encodeURIComponent(t.dataset.delbadge)}`));
      toast({ type: 'ok', title: 'Badge supprimé' });
    }
  } catch (err) { fail('Action impossible', err); }
});

function renderUsers(list) {
  $('#userList').innerHTML = list.map(u => `<div class="item">
      <div class="ico ${u.role === 'admin' ? 'accent' : ''}">${icon(u.role === 'admin' ? 'shield' : 'user')}</div>
      <div class="body"><div class="title">${esc(u.username)}${u.id === me.id ? ' <span class="mute small">(vous)</span>' : ''}</div>
        <div class="meta"><span class="chip ${u.role === 'admin' ? 'accent' : ''}">${u.role === 'admin' ? 'Admin' : 'Membre'}</span>
          ${u.must_change ? '<span class="chip warn">Mot de passe à changer</span>' : ''}
          <span class="mono">depuis ${esc(String(u.created_at).slice(0, 10))}</span></div></div>
      <div class="actions">${u.id === me.id ? '' : `
        <button class="btn sm" data-pwd="${u.id}" data-name="${esc(u.username)}">${icon('key', 'sm')}Réinitialiser</button>
        <button class="btn sm icon-only ghost" data-deluser="${u.id}" data-name="${esc(u.username)}" aria-label="Supprimer le compte">${icon('trash', 'sm')}</button>`}
      </div></div>`).join('');
}

$('#userForm').addEventListener('submit', async e => {
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try {
    renderUsers(await api('POST', '/api/users', body));
    e.target.reset();
    toast({ type: 'ok', title: 'Compte créé', text: body.username });
  } catch (err) { fail('Compte refusé', err); }
});

$('#userList').addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t) return;
  try {
    if (t.dataset.pwd) {
      const done = await promptPassword({
        title: 'Réinitialiser le mot de passe',
        text: `Pour le compte <b>${esc(t.dataset.name)}</b>. Il devra le changer à sa prochaine connexion.`,
        onSubmit: async v => {
          try { await api('PUT', `/api/users/${encodeURIComponent(t.dataset.pwd)}/password`, { password: v.password }); return null; }
          catch (err) { return err.message; }
        },
      });
      if (done) { toast({ type: 'ok', title: 'Mot de passe réinitialisé', text: t.dataset.name }); renderUsers(await api('GET', '/api/users')); }
    }
    if (t.dataset.deluser) {
      if (!await confirmDialog({ title: `Supprimer le compte « ${t.dataset.name} » ?`, danger: true, okLabel: 'Supprimer',
        text: 'Ses sessions ouvertes seront fermées immédiatement.' })) return;
      renderUsers(await api('DELETE', `/api/users/${encodeURIComponent(t.dataset.deluser)}`));
      toast({ type: 'ok', title: 'Compte supprimé' });
    }
  } catch (err) { fail('Action impossible', err); }
});

$('#changeMyPwd').addEventListener('click', async () => {
  const done = await promptPassword({
    title: 'Changer mon mot de passe',
    text: 'Vos autres appareils connectés seront déconnectés.',
    askCurrent: true,
    onSubmit: async v => {
      try { await api('PUT', '/api/me/password', v); return null; }
      catch (err) { return err.message; }
    },
  });
  if (done) toast({ type: 'ok', title: 'Mot de passe modifié' });
});

// ---------------------------------------------------------------------
// Lancement
// ---------------------------------------------------------------------
injectIcons();
hydrateIcons();
applyTheme(savedTheme || 'dark');   // thème sombre par défaut (charte), clair au choix dans les réglages
// Session déjà ouverte ? (appel direct : un 401 ici est normal, pas une expiration)
fetch('/api/me', { credentials: 'same-origin' })
  .then(async res => {
    if (res.status === 401) return showLogin();
    const u = await res.json();
    me = u;
    if (res.status === 403 || u.mustChange) forcePasswordChange(); else startApp();
  })
  .catch(() => showLogin('Serveur injoignable.'));
