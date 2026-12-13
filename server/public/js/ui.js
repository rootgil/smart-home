// =====================================================================
//  Composants d'interface : notifications, fenêtres, animations
//  Remplace les boîtes natives alert/confirm/prompt du navigateur.
//  Toute donnée insérée dans du HTML passe par esc() (anti-XSS).
// =====================================================================
import { icon } from './icons.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------
const TOAST_ICON = { ok: 'checkCircle', error: 'alert', warn: 'alert', info: 'info' };
const MAX_TOASTS = 4;

function toastHost() {
  let host = $('#toasts');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toasts';
    host.className = 'toasts';
    host.setAttribute('aria-live', 'polite');
    document.body.append(host);
  }
  return host;
}

/** Affiche une notification qui disparaît seule (pause au survol). */
export function toast({ type = 'info', title, text = '', ms = 4000 }) {
  const host = toastHost();
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `${icon(TOAST_ICON[type] || 'info')}
    <div><div class="t">${esc(title)}</div>${text ? `<div class="s">${esc(text)}</div>` : ''}</div>
    <button class="x" aria-label="Fermer">${icon('x', 'sm')}</button>
    <span class="bar"></span>`;
  const bar = $('.bar', el);
  bar.style.animationDuration = `${ms}ms`;

  // Minuterie en JavaScript (la barre n'est qu'un indicateur visuel) : la durée reste
  // correcte même quand le système demande de réduire les animations.
  let timer, remaining = ms, startedAt = 0;
  const close = () => {
    if (el.classList.contains('out')) return;
    clearTimeout(timer);
    el.classList.add('out');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400);
  };
  const run = () => { startedAt = Date.now(); timer = setTimeout(close, remaining); };
  el.addEventListener('mouseenter', () => { clearTimeout(timer); remaining -= Date.now() - startedAt; });
  el.addEventListener('mouseleave', run);
  $('.x', el).addEventListener('click', close);
  run();

  host.append(el);
  const max = matchMedia('(max-width: 900px)').matches ? 1 : MAX_TOASTS;   // mobile : une seule à la fois
  while (host.children.length > max) host.firstElementChild.remove();
  return close;
}

// ---------------------------------------------------------------------
// Fenêtres (<dialog> : focus piégé et touche Échap gérés par le navigateur)
// ---------------------------------------------------------------------
function openDialog(html, { cls = '', dismissable = true } = {}) {
  const dlg = document.createElement('dialog');
  dlg.className = `dlg ${cls}`;
  dlg.innerHTML = html;
  document.body.append(dlg);

  let resolveFn;
  const result = new Promise(res => { resolveFn = res; });
  let done = false;

  const close = value => {
    if (done) return;
    done = true;
    dlg.classList.add('closing');
    const finish = () => { dlg.close(); dlg.remove(); };
    if (reducedMotion()) finish();
    else { dlg.addEventListener('animationend', finish, { once: true }); setTimeout(finish, 300); }
    resolveFn(value);
  };

  dlg.addEventListener('cancel', e => { e.preventDefault(); if (dismissable) close(null); });
  // Le navigateur peut fermer une fenêtre malgré tout (2e Échap, geste retour Android) :
  // une fenêtre non fermable est alors rouverte, une fenêtre fermable résout à null.
  dlg.addEventListener('close', () => {
    if (done) return;
    if (dismissable) close(null);
    else dlg.showModal();
  });
  // Clic à l'extérieur du cadre (et non dans sa marge intérieure) : fermeture
  if (dismissable) dlg.addEventListener('click', e => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) close(null);
  });
  dlg.showModal();
  return { dlg, close, result };
}

/** Fenêtre de confirmation. Renvoie true si l'utilisateur confirme.
 *  ATTENTION : `text` est du HTML, toute donnée variable doit y passer par esc(). */
export async function confirmDialog({ title, text = '', okLabel = 'Confirmer', danger = false, iconName }) {
  const { dlg, close, result } = openDialog(`
    <div class="dlg-ico ${danger ? 'bad' : ''}">${icon(iconName || (danger ? 'trash' : 'info'), 'lg')}</div>
    <h2>${esc(title)}</h2>
    <p>${text}</p>
    <div class="dlg-actions">
      <button class="btn" data-v="0">Annuler</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-v="1">${esc(okLabel)}</button>
    </div>`);
  dlg.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => close(b.dataset.v === '1')));
  $('[data-v="1"]', dlg).focus();
  return (await result) === true;
}

/** Note de robustesse 0 à 4 (longueur + variété des caractères). */
export function passwordStrength(p) {
  if (!p) return 0;
  let score = 0;
  if (p.length >= 10) score++;
  if (p.length >= 14) score++;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(r => r.test(p)).length;
  if (kinds >= 2) score++;
  if (kinds >= 3) score++;
  return p.length < 10 ? Math.min(score, 1) || 1 : score;
}
const STRENGTH_LABEL = ['', 'Trop faible', 'Moyen', 'Bon', 'Excellent'];

function passwordField(name, label, autocomplete) {
  return `<label class="field"><span>${label}</span>
    <span class="input">${icon('lock')}
      <input name="${name}" type="password" autocomplete="${autocomplete}" required maxlength="128">
      <button type="button" class="reveal" aria-label="Afficher le mot de passe">${icon('eye')}</button>
    </span></label>`;
}

/**
 * Saisie d'un nouveau mot de passe (avec jauge de robustesse).
 * `onSubmit(values)` peut renvoyer un message d'erreur pour garder la fenêtre ouverte.
 * Renvoie les valeurs saisies, ou null si annulé.
 */
export async function promptPassword({ title, text = '', askCurrent = false, dismissable = true, okLabel = 'Enregistrer', onSubmit }) {
  const { dlg, close, result } = openDialog(`
    <div class="dlg-ico">${icon('key', 'lg')}</div>
    <h2>${esc(title)}</h2>
    <p>${text}</p>
    <form novalidate>
      ${askCurrent ? passwordField('current', 'Mot de passe actuel', 'current-password') : ''}
      ${passwordField('password', 'Nouveau mot de passe', 'new-password')}
      <div class="strength" data-level="0"><i></i><i></i><i></i><i></i></div>
      <div class="strength-label"><span>10 caractères minimum</span><span data-strength></span></div>
      ${passwordField('confirm', 'Confirmer', 'new-password')}
      <div class="dlg-err" role="alert"></div>
      <div class="dlg-actions">
        ${dismissable ? '<button type="button" class="btn" data-cancel>Annuler</button>' : ''}
        <button class="btn primary" type="submit">${esc(okLabel)}</button>
      </div>
    </form>`, { dismissable });

  const form = $('form', dlg);
  const err = $('.dlg-err', dlg);
  const meter = $('.strength', dlg);
  form.password.addEventListener('input', () => {
    const lvl = passwordStrength(form.password.value);
    meter.dataset.level = lvl;
    $('[data-strength]', dlg).textContent = STRENGTH_LABEL[lvl];
  });
  dlg.querySelectorAll('.reveal').forEach(b => b.addEventListener('click', () => {
    const input = b.previousElementSibling;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    b.innerHTML = icon(show ? 'eyeOff' : 'eye');
  }));
  $('[data-cancel]', dlg)?.addEventListener('click', () => close(null));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const values = { password: form.password.value, ...(askCurrent ? { current: form.current.value } : {}) };
    if (askCurrent && !values.current) { err.textContent = 'Saisissez votre mot de passe actuel'; return; }
    if (values.password.length < 10) { err.textContent = 'Le mot de passe doit faire 10 caractères au moins'; return; }
    if (values.password !== form.confirm.value) { err.textContent = 'Les deux mots de passe ne correspondent pas'; return; }
    if (onSubmit) {
      const btn = $('[type="submit"]', form);
      btn.disabled = true;
      const problem = await onSubmit(values);
      btn.disabled = false;
      if (problem) { err.textContent = problem; return; }
    }
    close(values);
  });
  (askCurrent ? form.current : form.password).focus();
  return result;
}

// ---------------------------------------------------------------------
// Alerte critique (incendie, gaz, intrusion) : fenêtre + son
// ---------------------------------------------------------------------
let audioCtx;
function audio() {
  audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
// Les navigateurs n'autorisent le son qu'après un geste de l'utilisateur :
// on prépare l'audio au premier clic ou toucher, pour qu'une alarme puisse sonner ensuite.
['pointerdown', 'keydown'].forEach(ev =>
  document.addEventListener(ev, () => { try { audio(); } catch { /* pas d'audio */ } }, { once: true, capture: true }));

// Alarme de la plateforme : sonne (et fait vibrer le téléphone) en boucle jusqu'à stopAlarm()
let alarmTimer = null;
export function startAlarm() {
  stopAlarm();
  const ring = () => { beep(3); navigator.vibrate?.([300, 150, 300, 150, 300]); };
  ring();
  alarmTimer = setInterval(ring, 1600);
}
export function stopAlarm() {
  clearInterval(alarmTimer);
  alarmTimer = null;
  navigator.vibrate?.(0);
}

export function beep(times = 3) {
  try {
    audio();
    for (let i = 0; i < times; i++) {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = 'square';
      o.frequency.value = i % 2 ? 660 : 880;
      g.gain.value = 0.06;
      o.connect(g).connect(audioCtx.destination);
      const t = audioCtx.currentTime + i * 0.35;
      o.start(t); o.stop(t + 0.22);
    }
  } catch { /* son bloqué tant que l'utilisateur n'a pas interagi avec la page */ }
}

const CRITICAL_TITLE = { fire: 'Incendie détecté', gas: 'Détection de fumée ou de gaz', intrusion: 'Intrusion détectée' };
const CRITICAL_ICON = { fire: 'flame', gas: 'gas', intrusion: 'siren' };

/** Renvoie 'view' si l'utilisateur veut voir les alarmes. */
// Numéro d'urgence proposé dans l'alerte (Bénin : sapeurs-pompiers 118)
const EMERGENCY_CALL = { fire: true, gas: true };

export async function criticalDialog(alert) {
  startAlarm();                                   // la plateforme sonne jusqu'à la fermeture
  const call = EMERGENCY_CALL[alert.type];
  const { dlg, close, result } = openDialog(`
    <div class="dlg-ico bad">${icon(CRITICAL_ICON[alert.type] || 'siren')}</div>
    <h2>${esc(CRITICAL_TITLE[alert.type] || 'Alerte critique')}</h2>
    <p>${esc(alert.message)}</p>
    <p class="mono small">${esc(alert.ts || '')}</p>
    ${call ? `<a class="btn danger block call" href="tel:118" data-v="call">${icon('phone', 'sm')} Appeler les sapeurs-pompiers (118)</a>` : ''}
    <div class="dlg-actions">
      <button class="btn" data-v="close">Fermer</button>
      <button class="btn ${call ? '' : 'danger'}" data-v="view">${icon('bell', 'sm')} Voir les alarmes</button>
    </div>`, { cls: 'critical', dismissable: false });
  // le lien tel: ouvre le composeur du téléphone ; on ferme l'alerte et coupe le son en même temps
  dlg.querySelectorAll('[data-v]').forEach(b => b.addEventListener('click', () => close(b.dataset.v)));
  $(call ? '[data-v="call"]' : '[data-v="view"]', dlg).focus();
  return result.finally(stopAlarm);
}

// ---------------------------------------------------------------------
// Chiffre animé (de l'ancienne valeur vers la nouvelle)
// ---------------------------------------------------------------------
export function animateNumber(el, value, decimals = 0) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) { el.textContent = '–'; el.dataset.v = ''; return; }
  const to = Number(value);
  const from = el.dataset.v === '' || el.dataset.v === undefined ? to : Number(el.dataset.v);
  el.dataset.v = to;
  const fmt = v => v.toFixed(decimals);
  if (from === to || reducedMotion()) { el.textContent = fmt(to); return; }
  const start = performance.now(), dur = 600;
  cancelAnimationFrame(Number(el.dataset.raf || 0));
  const step = now => {
    const k = Math.min(1, (now - start) / dur);
    const eased = 1 - (1 - k) ** 3;
    el.textContent = fmt(from + (to - from) * eased);
    if (k < 1) el.dataset.raf = requestAnimationFrame(step);
  };
  el.dataset.raf = requestAnimationFrame(step);
}
