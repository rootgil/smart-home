// =====================================================================
//  SmartHome - serveur : broker MQTT + API + application web
//  Démarrage : npm install puis npm start
//  Application : http://localhost:3000   Broker MQTT : port 1883
//  Mesures de sécurité : voir SECURITY.md à la racine du projet.
// =====================================================================
import './security/loadEnv.js';   // server/.env, avant tout le reste
import fs from 'node:fs';
import net from 'node:net';
import dgram from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import session from 'express-session';
import { Server as SocketServer } from 'socket.io';
import { Aedes } from 'aedes';
import db, { q, getSettings, DEFAULT_SETTINGS } from './db.js';
import { loadSecrets } from './security/secrets.js';
import { checkPassword, hashPassword, verifyPassword } from './security/passwords.js';
import { createLoginGuard } from './security/loginGuard.js';
import { setupMqttSecurity, sanitizeTelemetry } from './security/mqttAuth.js';
import { securityHeaders, requireSameOrigin, sameOrigin, SqliteSessionStore } from './security/http.js';
import { planifier, executer, assembler } from './voice/assistant.js';
import { parNom as outilsVoix } from './voice/tools.js';
import { comprendreAvecLLM } from './voice/llm.js';
import { transcrire } from './voice/transcription.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const HTTP_PORT = Number(process.env.PORT || 3002);
const MQTT_PORT = Number(process.env.MQTT_PORT || 1883);
const DISCOVERY_PORT = Number(process.env.DISCOVERY_PORT || 1885);

// ---------------------------------------------------------------------
// Secrets (générés au premier démarrage, voir security/secrets.js)
// ---------------------------------------------------------------------
const secrets = loadSecrets(process.env.SECRETS_FILE || path.join(here, 'secrets.json'));
if (secrets.created) {
  console.log('==================================================');
  console.log(' Secrets générés dans server/secrets.json.');
  console.log(' À recopier dans firmware/smarthome_esp32/config.h :');
  console.log(`   #define MQTT_USER "${secrets.mqtt.device.username}"`);
  console.log(`   #define MQTT_PASS "${secrets.mqtt.device.password}"`);
  console.log('==================================================');
}

// HTTPS optionnel : actif seulement si un certificat est fourni
const certDir = path.join(here, 'certs');
const tls = fs.existsSync(path.join(certDir, 'key.pem')) && fs.existsSync(path.join(certDir, 'cert.pem'))
  ? { key: fs.readFileSync(path.join(certDir, 'key.pem')), cert: fs.readFileSync(path.join(certDir, 'cert.pem')) }
  : null;

const T = {
  telemetry: 'smarthome/telemetry',
  state: 'smarthome/state',
  event: 'smarthome/event',
  cmd: 'smarthome/cmd',
  config: 'smarthome/config',
  status: 'smarthome/status',
};

// État en mémoire (dernières valeurs reçues de la maison)
const live = { telemetry: null, state: null, online: false, lastSeen: null };

// ---------------------------------------------------------------------
// Broker MQTT (authentifié, droits par compte)
// ---------------------------------------------------------------------
const broker = await Aedes.createBroker();
setupMqttSecurity(broker, secrets, msg => console.warn(msg));
net.createServer(broker.handle).listen(MQTT_PORT, () =>
  console.log(`Broker MQTT en écoute sur le port ${MQTT_PORT} (authentification obligatoire)`));

// Découverte automatique : l'ESP32 diffuse « SMARTHOME_DISCOVER » sur le réseau local,
// le serveur répond avec son port MQTT ; la carte en déduit l'IP du serveur (plus d'IP à saisir).
// Ne révèle que la présence du serveur et son port : l'accès MQTT reste protégé par mot de passe.
const discovery = dgram.createSocket({ type: 'udp4', reuseAddr: true });
discovery.on('message', (msg, rinfo) => {
  if (msg.length > 64 || msg.toString().trim() !== 'SMARTHOME_DISCOVER') return;
  discovery.send(`SMARTHOME_SERVER ${MQTT_PORT}`, rinfo.port, rinfo.address);
});
discovery.on('error', e => console.warn(`[DÉCOUVERTE] désactivée (${e.message}) : saisir l'IP du serveur dans l'ESP32`));
discovery.bind(DISCOVERY_PORT, () =>
  console.log(`Découverte automatique en écoute (UDP ${DISCOVERY_PORT}) : l'ESP32 trouve ce serveur tout seul`));

function mqttPublish(topic, obj, retain = false) {
  broker.publish({ topic, payload: Buffer.from(JSON.stringify(obj)), qos: 1, retain }, () => {});
}

// Code de la porte du salon (module Accès, v2) : DOOR_CODE dans server/.env, 4 à 6 chiffres.
// Le même code sert au clavier de la porte (envoyé à la carte) et à l'assistant vocal.
// Sans DOOR_CODE : le clavier garde son code enregistré et la porte ne s'ouvre pas à la voix.
const DOOR_CODE = /^\d{4,6}$/.test(process.env.DOOR_CODE || '') ? process.env.DOOR_CODE : null;
if (process.env.DOOR_CODE && !DOOR_CODE) console.warn('[ACCÈS] DOOR_CODE ignoré : 4 à 6 chiffres attendus');

function publishConfig() {
  const { voixOpenAI, ...cfg } = getSettings();   // voixOpenAI ne concerne que le serveur
  cfg.badges = q.activeBadges.all().map(b => b.uid);
  if (DOOR_CODE) cfg.door_code = DOOR_CODE;
  mqttPublish(T.config, cfg, true);   // conservé : la carte le reçoit à chaque connexion
}

broker.on('client', c => console.log(`[MQTT] client connecté : ${c.id} (${c.shUser})`));
broker.on('clientDisconnect', c => console.log(`[MQTT] client parti : ${c.id}`));

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

broker.on('publish', (packet, client) => {
  if (!client) return;                // nos propres publications
  const text = packet.payload.toString();
  try {
    switch (packet.topic) {
      case T.telemetry: onTelemetry(JSON.parse(text)); break;
      case T.state:     onState(JSON.parse(text)); break;
      case T.event:     onEvent(JSON.parse(text)); break;
      case T.status:    onStatus(text); break;
    }
  } catch (e) {
    console.warn(`[MQTT] message illisible sur ${packet.topic} : ${e.message}`);
  }
});

function onTelemetry(m) {
  const clean = sanitizeTelemetry(m);   // uniquement des nombres finis
  live.telemetry = { ...clean, ts: new Date().toISOString() };
  live.lastSeen = Date.now();
  if (!live.online) onStatus('online');
  q.addMeasurement.run(clean);
  io.emit('telemetry', live.telemetry);
}

function onState(s) {
  if (!isObj(s)) return;
  live.state = s;
  for (const [k, v] of Object.entries(s)) q.setActuator.run(k.slice(0, 40), JSON.stringify(v));
  io.emit('state', s);
}

const EVENT_AS_ALERT = new Set(['bin_full', 'water_skip']);

// Identifiant de badge RFID (A1:B2:C3:D4) : c'est la seule chose à copier pour
// cloner un badge MIFARE Classic, on ne le montre donc qu'à l'administrateur.
const UID_IN_TEXT = /\b[0-9A-F]{2}(?::[0-9A-F]{2}){3,9}\b/gi;
const maskUids = text => typeof text === 'string'
  ? text.replace(UID_IN_TEXT, uid => '••:••:••:' + uid.slice(-2).toUpperCase()) : text;
// remplace l'identifiant d'un badge enregistré par son nom (« Clé de Paul »)
function labelBadges(text) {
  if (typeof text !== 'string') return text;
  return text.replace(UID_IN_TEXT, uid => {
    const b = q.badgeByUid.get(uid.toUpperCase());
    return b ? `« ${b.label} »` : uid;
  });
}

function onEvent(raw) {
  if (!isObj(raw)) return;
  const e = { ...raw, type: str(raw.type, 40) || 'event', message: labelBadges(str(raw.message, 200)) };
  const level = ['critical', 'high', 'info'].includes(e.level) ? e.level : 'info';
  const source = ['badge', 'auto', 'app'].includes(e.source) ? e.source : 'auto';
  if (source !== 'app') {             // les actions de l'appli sont déjà notées par l'API
    q.addAction.run(source === 'badge' ? 'Badge' : 'Maison', e.type, e.message, source);
  }
  if (level !== 'info' || EVENT_AS_ALERT.has(e.type)) {
    raiseAlert(e.type, level, e.message || e.type, level !== 'info');
  }
  // diffusé à tous les connectés : identifiants masqués (complets dans l'historique admin)
  io.emit('event', { type: e.type, level, message: maskUids(e.message), source, ts: new Date().toISOString() });
}

function onStatus(text) {
  const online = text.trim() === 'online';
  if (online === live.online) return;
  live.online = online;
  console.log(`[MAISON] carte ${online ? 'en ligne' : 'hors ligne'}`);
  if (!online) raiseAlert('offline', 'high', 'La carte ESP32 ne répond plus', true);
  io.emit('status', { online });
}

function raiseAlert(type, level, message, telegram) {
  const r = q.addAlert.run(type, level, message);
  const alert = q.alertById.get(r.lastInsertRowid);
  io.emit('alert', alert);
  if (telegram) notifyTelegram(alert);
  return alert;
}

// Carte silencieuse plus de 20 s = hors ligne (en plus du testament MQTT)
setInterval(() => {
  if (live.online && live.lastSeen && Date.now() - live.lastSeen > 20000) onStatus('offline');
}, 5000);

publishConfig();

// ---------------------------------------------------------------------
// Notifications Telegram (optionnelles)
// ---------------------------------------------------------------------
async function notifyTelegram(alert) {
  const token = process.env.TELEGRAM_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chat) return;
  const icon = alert.level === 'critical' ? '🚨' : '⚠️';
  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: `${icon} SmartHome : ${alert.message}` }),
    });
  } catch (e) {
    console.warn('[TELEGRAM] envoi impossible :', e.message);
  }
}

// ---------------------------------------------------------------------
// Application web + API
// ---------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');
app.use(securityHeaders({ https: !!tls }));

const sessionStore = new SqliteSessionStore(db);
const sessionMiddleware = session({
  name: 'sh.sid',
  secret: secrets.sessionSecret,          // persistant : les sessions survivent au redémarrage
  store: sessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,                          // expiration repoussée à chaque requête (inactivité)
  cookie: { httpOnly: true, sameSite: 'strict', secure: !!tls, maxAge: 12 * 3600 * 1000 },
});
app.use(express.json({ limit: '10kb' }));
app.use(sessionMiddleware);
app.use('/api', requireSameOrigin);
// ---------------------------------------------------------------------
// Site vitrine (dossier landing/ à la racine du projet) servi sur « / » ;
// l'application est sur « /app » (bouton Connexion de la landing).
// La landing n'a AUCUN script : on autorise seulement ses styles écrits
// dans le HTML (style-src 'unsafe-inline'), le reste de la CSP est identique.
// Liste blanche des fichiers servis : rien d'autre du dossier n'est exposé.
// ---------------------------------------------------------------------
const landingDir = path.join(here, '..', 'landing');
const LANDING_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
  "font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
const LANDING_FILES = /^\/(index\.html|demo\.html|fonts\/[a-z0-9-]+\.woff2)?$/;
const landingStatic = express.static(landingDir, { index: 'index.html' });
app.use((req, res, next) => {
  if (!LANDING_FILES.test(req.path) || !fs.existsSync(landingDir)) return next();
  res.setHeader('Content-Security-Policy', LANDING_CSP);
  landingStatic(req, res, next);
});
app.get(['/app', '/app/'], (req, res) => res.sendFile(path.join(here, 'public', 'index.html')));
// Kora vit dans l'application (une seule instance, donc un seul lecteur de musique) : /voix ouverte
// directement mène à son onglet, et /voix?widget est le cadre affiché par l'application.
// Ce cadre est permis pour la même origine seulement :
// frame-ancestors passe de 'none' à 'self' pour cette page, aucun autre site ne peut l'encadrer.
app.get(['/voix', '/voix/'], (req, res) => {
  if (!('widget' in req.query)) return res.redirect('/app#kora');
  const csp = res.getHeader('Content-Security-Policy');
  if (csp) res.setHeader('Content-Security-Policy', String(csp).replace("frame-ancestors 'none'", "frame-ancestors 'self'"));
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.sendFile(path.join(here, 'public', 'voix.html'));
});
app.get('/', (req, res) => res.redirect('/app'));   // sans dossier landing : directement l'application
app.use(express.static(path.join(here, 'public'), { index: false }));
// Bibliothèques servies en local : l'application marche sans Internet
app.use('/vendor', express.static(path.join(here, 'node_modules/chart.js/dist')));
app.use('/vendor/fonts/space-grotesk', express.static(path.join(here, 'node_modules/@fontsource/space-grotesk/files')));
app.use('/vendor/fonts/jetbrains-mono', express.static(path.join(here, 'node_modules/@fontsource/jetbrains-mono/files')));

// Ferme les connexions temps réel d'une session (déconnexion, mot de passe changé)
const kickSession = sid => io.in(`sess:${sid}`).disconnectSockets(true);
const audit = (actor, action, detail, source = 'app') => q.addAction.run(actor, action, detail, source);

// Routes accessibles pendant un changement de mot de passe obligatoire
const MUST_CHANGE_ALLOWED = new Set(['/api/me', '/api/me/password', '/api/logout']);

function needLogin(req, res, next) {
  const s = req.session.user;
  if (!s) return res.status(401).json({ error: 'Connexion requise' });
  const u = q.userById.get(s.id);            // compte supprimé ou rôle modifié entre-temps
  if (!u) return req.session.destroy(() => res.status(401).json({ error: 'Connexion requise' }));
  req.session.user.role = u.role;
  req.user = u;
  if (u.must_change && !MUST_CHANGE_ALLOWED.has(req.baseUrl + req.path)) {
    return res.status(403).json({ error: 'Changez d\'abord votre mot de passe', mustChange: true });
  }
  next();
}
const needAdmin = (req, res, next) =>
  req.session.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Réservé à l\'administrateur' });

// --- Comptes ---
const guard = createLoginGuard();
const DUMMY_HASH = hashPassword('compte-inexistant');   // temps de réponse identique si l'identifiant n'existe pas

app.post('/api/login', (req, res) => {
  const username = String(req.body?.username || '').slice(0, 30);
  const password = String(req.body?.password || '');
  const ip = req.socket.remoteAddress || '?';
  // Compteurs par (compte, machine) et par machine : un attaquant se bloque
  // lui-même sans pouvoir verrouiller le compte des autres utilisateurs.
  const keys = [`u:${username.toLowerCase()}|${ip}`, `ip:${ip}`];

  const lock = keys.map(k => guard.check(k)).find(c => c.locked);
  if (lock) {
    const secs = Math.ceil(lock.retryInMs / 1000);
    res.set('Retry-After', String(secs));
    return res.status(429).json({ error: `Trop d'essais. Réessayez dans ${secs} s.`, retryIn: secs });
  }

  const u = q.userByName.get(username);
  const ok = verifyPassword(password, u ? u.password_hash : DUMMY_HASH) && !!u;
  if (!ok) {
    const results = keys.map(k => guard.fail(k));
    audit(username || '?', 'login_failed', `Échec de connexion depuis ${ip}`, 'auth');
    if (results.some(r => r.locked)) {
      raiseAlert('auth_lock', 'high', `Connexion bloquée après 5 échecs (compte « ${username} », ${ip})`, true);
    }
    return res.status(401).json({ error: 'Identifiant ou mot de passe incorrect' });   // message générique
  }

  keys.forEach(k => guard.success(k));
  // nouvelle session à la connexion : empêche la fixation de session
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: 'Erreur de session' });
    req.session.user = { id: u.id, username: u.username, role: u.role };
    audit(u.username, 'login', `Connexion depuis ${ip}`, 'auth');
    res.json({ ...req.session.user, mustChange: !!u.must_change });
  });
});

app.post('/api/logout', (req, res) => {
  const sid = req.sessionID;
  const who = req.session.user?.username;
  req.session.destroy(() => {
    kickSession(sid);
    if (who) audit(who, 'logout', 'Déconnexion', 'auth');
    res.clearCookie('sh.sid').json({ ok: true });
  });
});

app.get('/api/me', needLogin, (req, res) =>
  res.json({ ...req.session.user, mustChange: !!req.user.must_change }));

// Changer son propre mot de passe : l'ancien est exigé
app.put('/api/me/password', needLogin, (req, res) => {
  const full = q.userAuthById.get(req.user.id);
  if (!verifyPassword(req.body?.current, full.password_hash)) {
    return res.status(400).json({ error: 'Mot de passe actuel incorrect' });
  }
  const password = String(req.body?.password || '');
  const err = checkPassword(password, full.username);
  if (err) return res.status(400).json({ error: err });
  if (verifyPassword(password, full.password_hash)) return res.status(400).json({ error: 'Choisissez un mot de passe différent de l\'actuel' });
  q.setPassword.run(hashPassword(password), full.id);
  sessionStore.destroyUser(full.id, req.sessionID).forEach(kickSession);   // déconnecte les autres appareils
  audit(full.username, 'password', 'Mot de passe changé', 'auth');
  res.json({ ok: true });
});

// --- État de la maison ---
app.get('/api/state', needLogin, (req, res) => res.json(live));

// --- Commandes ---
const LAMPS = ['lamp_salon', 'lamp_cuisine', 'lamp_chambre', 'lamp_ext'];
const LABELS = {
  lamp_salon: 'Lampe salon', lamp_cuisine: 'Lampe cuisine', lamp_chambre: 'Lampe chambre',
  lamp_ext: 'Éclairage extérieur', fan: 'Ventilateur', water_pump: 'Arrosage', buzzer: 'Buzzer',
  lights: 'Éclairage intérieur', ext: 'Éclairage extérieur', water: 'Arrosage',
};

// Valide une commande et ne garde que les champs utiles à son action (liste blanche).
// Renvoie la commande à relayer, ou null si elle est invalide.
function buildCommand(c) {
  switch (c.action) {
    case 'set':
      return [...LAMPS, 'fan', 'water_pump', 'buzzer'].includes(c.target) && typeof c.value === 'boolean'
        ? { action: 'set', target: c.target, value: c.value } : null;
    case 'mode':
      return ['lights', 'ext', 'fan', 'water'].includes(c.target) && ['auto', 'manual'].includes(c.value)
        ? { action: 'mode', target: c.target, value: c.value } : null;
    case 'gate':  return ['open', 'close'].includes(c.value) ? { action: 'gate', value: c.value } : null;
    case 'bin':   return ['open', 'close'].includes(c.value) ? { action: 'bin', value: c.value } : null;
    case 'water': return { action: 'water' };
    case 'ack':   return { action: 'ack' };
    default:      return null;
  }
}

function describe(c) {
  switch (c.action) {
    case 'set':   return `${LABELS[c.target]} ${c.value ? 'allumé(e)' : 'éteint(e)'}`;
    case 'mode':  return `${LABELS[c.target]} en mode ${c.value === 'auto' ? 'automatique' : 'manuel'}`;
    case 'gate':  return c.value === 'open' ? 'Ouverture du portail' : 'Fermeture du portail';
    case 'bin':   return c.value === 'open' ? 'Ouverture de la poubelle' : 'Fermeture de la poubelle';
    case 'water': return 'Arrosage lancé';
    case 'ack':   return 'Alarme intrusion acquittée';
  }
}

// Module de la maison nécessaire à une commande (cf. MOD_* dans config.h de l'ESP32).
const MODULE_NAMES = { eclairage: 'Éclairage (M2)', climat: 'Climat (M3)', portail: 'Portail (M7)', arrosage: 'Arrosage (M8)',
                       couvercle: 'Couvercle de poubelle (M9)', acces: 'Accès, porte du salon (v2)' };
function moduleFor(c) {
  if (c.action === 'door' || c.target === 'lamp_bureau') return 'acces';   // module Accès (v2) seulement
  if (LAMPS.includes(c.target) || c.target === 'lights' || c.target === 'ext') return 'eclairage';
  if (c.target === 'fan') return 'climat';
  if (c.target === 'water_pump' || c.target === 'water' || c.action === 'water') return 'arrosage';
  if (c.action === 'gate') return 'portail';
  if (c.action === 'bin') return 'couvercle';
  return null;
}
// Un module absent n'est refusé que si la carte publie la liste de ses modules
// (ancien firmware ou simulateur sans liste : tout est autorisé).
function moduleMissing(c) {
  const m = moduleFor(c);
  const mods = live.state?.modules;
  return m && isObj(mods) && mods[m] === false ? MODULE_NAMES[m] : null;
}

app.post('/api/command', needLogin, (req, res) => {
  const c = buildCommand(req.body || {});
  if (!c) return res.status(400).json({ error: 'Commande invalide' });
  if (!live.online) return res.status(503).json({ error: 'La maison est hors ligne' });
  const missing = moduleMissing(c);
  if (missing) return res.status(409).json({ error: `Module non installé : ${missing}` });
  mqttPublish(T.cmd, { ...c, by: req.session.user.username });
  audit(req.session.user.username, c.action, describe(c));
  res.json({ ok: true });
});

// Toutes les lampes d'un coup (page « Lampes », bêta) : relayé en 4 commandes « set »
// que le firmware connaît déjà ; une seule ligne dans le journal.
app.post('/api/lamps', needLogin, (req, res) => {
  const value = req.body?.value;
  if (typeof value !== 'boolean') return res.status(400).json({ error: 'Commande invalide' });
  if (!live.online) return res.status(503).json({ error: 'La maison est hors ligne' });
  const missing = moduleMissing({ action: 'set', target: LAMPS[0] });
  if (missing) return res.status(409).json({ error: `Module non installé : ${missing}` });
  const by = req.session.user.username;
  for (const target of LAMPS) mqttPublish(T.cmd, { action: 'set', target, value, by });
  audit(by, 'set', `Toutes les lampes ${value ? 'allumées' : 'éteintes'}`);
  res.json({ ok: true });
});

const SCENARIOS = { away: 'Absent', night: 'Nuit', home: 'Retour' };
app.post('/api/scenario', needLogin, (req, res) => {
  const name = req.body?.name;
  if (!Object.hasOwn(SCENARIOS, name)) return res.status(400).json({ error: 'Scénario inconnu' });
  if (!live.online) return res.status(503).json({ error: 'La maison est hors ligne' });
  mqttPublish(T.cmd, { action: 'scenario', value: name, by: req.session.user.username });
  audit(req.session.user.username, 'scenario', `Scénario ${SCENARIOS[name]}`);
  res.json({ ok: true });
});

// --- Assistant vocal (« petit Alexa ») : page /voix, sur PC ou téléphone ---
// Le navigateur transforme la parole en texte et lit la réponse à voix haute ; ici on comprend
// la phrase (voice/intents.js), puis on valide les ordres comme ceux de l'application avant de
// les publier. Les clients MQTT n'ont pas le droit de publier sur smarthome/cmd : tout passe ici.
// La porte du salon ne s'ouvre qu'avec le code (DOOR_CODE) : elle n'est pas dans /api/command.
function buildVoiceCommand(o) {
  if (o.action === 'scenario') return Object.hasOwn(SCENARIOS, o.value) ? { action: 'scenario', value: o.value } : null;
  if (o.action === 'door') return ['open', 'close'].includes(o.value) ? { action: 'door', value: o.value } : null;
  if (o.action === 'set' && o.target === 'lamp_bureau') return typeof o.value === 'boolean' ? { action: 'set', target: 'lamp_bureau', value: o.value } : null;
  return buildCommand(o);
}
function describeVoice(c) {
  if (c.action === 'scenario') return `Scénario ${SCENARIOS[c.value]}`;
  if (c.action === 'door') return c.value === 'open' ? 'Ouverture de la porte du salon (code correct)' : 'Fermeture de la porte du salon';
  if (c.target === 'lamp_bureau') return `Lampe bureau ${c.value ? 'allumée' : 'éteinte'}`;
  return describe(c);
}

// OpenAI (facultatif) : OPENAI_API_KEY dans server/.env. La clé ne quitte jamais le serveur.
const OPENAI = {
  apiKey: process.env.OPENAI_API_KEY || '',
  model: process.env.OPENAI_MODEL || 'gpt-6-luna',
  timeoutMs: Number(process.env.OPENAI_TIMEOUT_MS || 4000),   // au-delà : « je n'ai pas compris » (rapidité)
  baseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  modeleVoix: process.env.OPENAI_TRANSCRIBE_MODEL || 'gpt-transcribe',   // parole -> texte (option des Réglages)
};
if (OPENAI.apiKey) console.log(`Assistant vocal : phrases non comprises envoyées à OpenAI (modèle ${OPENAI.model})`);

// Musique : fichiers audio déposés dans server/sons/ (mp3, ogg, m4a, wav), lus par les téléphones.
const sonsDir = path.join(here, 'sons');
const AUDIO = /^[^/\\]+\.(mp3|ogg|m4a|wav)$/i;
let musiquesCache = { t: 0, liste: [] };
function listeMusiques() {
  if (Date.now() - musiquesCache.t < 5000) return musiquesCache.liste;
  let liste = [];
  try { liste = fs.readdirSync(sonsDir).filter(f => AUDIO.test(f)).sort(); } catch { /* pas de dossier sons : aucune musique */ }
  musiquesCache = { t: Date.now(), liste };
  return liste;
}
app.get('/api/music', needLogin, (req, res) => res.json(listeMusiques()));   // liste du lecteur (page /voix)
app.use('/sons', needLogin, (req, res, next) => {
  const f = decodeURIComponent(req.path.slice(1));
  if (!AUDIO.test(f)) return res.status(404).end();
  res.sendFile(path.join(sonsDir, f), err => err && next());
});

// erreur inattendue dans la route async : réponse 500 au lieu d'un arrêt du serveur
const asyncRoute = fn => (req, res, next) => fn(req, res, next).catch(next);

// Reconnaissance vocale : par le navigateur, ou par OpenAI si un admin l'a choisi dans les Réglages
const optionsVoix = () => ({ openai: !!OPENAI.apiKey && getSettings().voixOpenAI === true, cle: !!OPENAI.apiKey });
app.get('/api/voice/options', needLogin, (req, res) => res.json(optionsVoix()));
app.post('/api/voice/audio', needLogin, (req, res, next) =>
  (optionsVoix().openai ? next() : res.status(409).json({ error: 'La reconnaissance par OpenAI est désactivée dans les Réglages.' })),
express.raw({ type: 'audio/*', limit: '2mb' }), asyncRoute(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Enregistrement vide' });
  const text = await transcrire(req.body, req.headers['content-type'], OPENAI);
  if (text === null) return res.status(502).json({ error: 'OpenAI ne répond pas. Réessayez ou écrivez la commande.' });
  res.json({ text });
}));

// Conversation affichée sur la page Kora : en base, par compte, retrouvée après un rechargement.
app.get('/api/voice/history', needLogin, (req, res) => res.json(q.echanges.all(req.session.user.id)));
app.delete('/api/voice/history', needLogin, (req, res) => {
  q.delEchanges.run(req.session.user.id);
  conversations.delete(req.sessionID);
  res.json({ ok: true });
});
function garderEchange(userId, moi, kora, sensible) {
  // phrase qui peut contenir le code de la porte : ni la phrase, ni les mots que Kora en répète
  if (sensible) { moi = '(phrase avec un code, non enregistrée)'; kora = kora.replace(/«[^»]*»/g, '« … »'); }
  q.addEchange.run(userId, moi, kora);
  q.trimEchanges.run({ id: userId });
}

// Contexte envoyé à OpenAI (« éteins-la ») : derniers échanges de chaque connexion, en mémoire,
// oubliés après 5 minutes de silence.
const CONTEXTE_MS = 5 * 60_000, CONTEXTE_MAX = 4;
const conversations = new Map();     // identifiant de session -> { t, echanges }
function echangesDe(sid) {
  const limite = Date.now() - CONTEXTE_MS;
  for (const [k, c] of conversations) if (c.t < limite) conversations.delete(k);
  return conversations.get(sid)?.echanges || [];
}

// Envoie les ordres et les sons d'une étape. Renvoie la phrase à dire si l'étape est refusée, sinon null.
async function livrer({ ordres, diffusions }, by) {
  if (ordres.length) {
    const utiles = ordres.filter(o => o.c && !(o.optionnel && moduleMissing(o.c)));
    const manquant = utiles.map(o => moduleMissing(o.c)).find(Boolean);
    if (ordres.some(o => !o.c)) return 'Je ne sais pas envoyer cet ordre à la maison.';
    if (!live.online) return 'La maison est hors ligne, je ne peux rien commander pour le moment.';
    if (manquant) return `Ce module n'est pas installé : ${manquant}.`;
    for (const o of utiles) mqttPublish(T.cmd, { ...o.c, by });
    // le texte prononcé n'est pas journalisé : il peut contenir le code de la porte
    audit(by, 'voice', `Voix : ${utiles.map(o => describeVoice(o.c)).join(', ')}`);
  }
  // sons : joués par l'assistant vocal ouvert (un seul appareil, comme une enceinte connectée)
  if (diffusions.length) {
    if (!(await io.in('voix').fetchSockets()).length) return "Ouvrez l'assistant vocal sur cet appareil pour que je puisse jouer le son.";
    for (const message of diffusions) io.to('voix').emit('son', message);
  }
  return null;
}

app.post('/api/voice', needLogin, asyncRoute(async (req, res) => {
  const texte = String(req.body?.text || '').slice(0, 300).trim();
  if (!texte) return res.status(400).json({ error: 'Phrase vide' });
  const t0 = process.hrtime.bigint();
  const by = req.session.user.username;
  const alertes = [];
  let etape;                                 // ordres et sons de l'étape en cours
  const ctx = {
    codePorte: DOOR_CODE,
    mesures: live.telemetry || {},
    etat: live.state || {},
    session: isObj(req.session.voice) ? req.session.voice : {},   // dialogue en cours (code demandé...)
    envoyer: (o, { optionnel = false } = {}) => etape.ordres.push({ c: buildVoiceCommand(o), optionnel }),
    alerte: m => alertes.push(m),
    diffuser: message => etape.diffusions.push(message),
    musiques: listeMusiques(),
  };
  const plan = planifier(texte, ctx);
  let actions = plan.etapes.map(c => () => executer(c, ctx));
  // une partie n'est pas comprise par les règles : on demande à OpenAI, si une clé est configurée
  const echanges = echangesDe(req.sessionID);
  if (!plan.complet && !plan.sensible && OPENAI.apiKey) {
    const llm = await comprendreAvecLLM(texte, OPENAI, echanges);
    if (llm?.actions) actions = llm.actions.map(({ outil, args }) => () => ({ phrase: outilsVoix[outil].run(args, ctx), intent: 'llm', outil }));
    else if (llm?.phrase && plan.etapes.length === 1) actions = [() => ({ phrase: llm.phrase, intent: 'llm' })];
  }
  const resultats = [];
  for (const action of actions) {
    etape = { ordres: [], diffusions: [] };
    const r = action();
    resultats.push({ ...r, phrase: await livrer(etape, by) ?? r.phrase });
  }
  const phrase = assembler(resultats);
  req.session.voice = ctx.session;
  for (const m of alertes) { audit(by, 'voice', m); raiseAlert('voice', 'high', m, true); }
  if (!plan.sensible) conversations.set(req.sessionID, { t: Date.now(), echanges: [...echanges, { moi: texte, kora: phrase }].slice(-CONTEXTE_MAX) });
  garderEchange(req.session.user.id, texte, phrase, plan.sensible);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  res.set('Server-Timing', `voix;dur=${ms.toFixed(1)}`);
  const outils = resultats.map(r => r.outil).filter(Boolean);
  res.json({ phrase, intent: resultats[0].intent, outil: outils[0] || null, outils, ms: Math.round(ms * 10) / 10 });
}));

// --- Alertes ---
app.get('/api/alerts', needLogin, (req, res) => res.json(q.alerts.all()));
app.patch('/api/alerts/:id', needLogin, (req, res) => {
  const status = req.body?.status;
  if (!['new', 'seen', 'resolved'].includes(status)) return res.status(400).json({ error: 'Statut invalide' });
  const a = q.alertById.get(Number(req.params.id));
  if (!a) return res.status(404).json({ error: 'Alerte introuvable' });
  q.setAlertStatus.run(status, a.id);
  if (status === 'resolved' && a.type === 'intrusion' && live.online) {
    mqttPublish(T.cmd, { action: 'ack', by: req.session.user.username });
  }
  audit(req.session.user.username, 'alert', `Alerte n°${a.id} : ${status}`);
  const updated = q.alertById.get(a.id);
  io.emit('alert_update', updated);
  res.json(updated);
});

// --- Historique ---
function range(req) {
  const today = new Date();
  const pad = n => String(n).padStart(2, '0');
  const day = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : day(today);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to) ? req.query.to : from;
  // since (facultatif) : borne basse précise « AAAA-MM-JJ HH:MM », pour les périodes 1 h / 24 h
  const since = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(req.query.since) ? `${req.query.since}:00` : null;
  const start = since && since > `${from} 00:00:00` ? since : `${from} 00:00:00`;
  return [start, `${to} 23:59:59`];
}
app.get('/api/history/measurements', needLogin, (req, res) => {
  const rows = q.measurements.all(...range(req));
  // au plus ~600 points pour garder une courbe lisible
  const step = Math.max(1, Math.ceil(rows.length / 600));
  res.json(rows.filter((_, i) => i % step === 0));
});
// Les événements de connexion (identifiants tapés, adresses IP) sont réservés aux administrateurs
app.get('/api/history/actions', needLogin, (req, res) => {
  const rows = q.actions.all(...range(req));
  if (req.session.user.role === 'admin') return res.json(rows);
  // membres : ni journal de connexion, ni identifiant de badge (copiable sur un badge cloné)
  res.json(rows.filter(a => a.source !== 'auth').map(a => ({ ...a, detail: maskUids(a.detail) })));
});

// --- Réglages ---
const SETTING_LIMITS = {
  tempOn: [15, 45], tempOff: [10, 44], lightDark: [0, 100], gasLimit: [100, 4095],
  binFull: [10, 100], binDepth: [5, 200], soilTarget: [0, 100], soilDry: [0, 100],
  waterHour: [0, 23], waterMin: [0, 59],
};
app.get('/api/settings', needLogin, (req, res) => res.json(getSettings()));
app.put('/api/settings', needLogin, needAdmin, (req, res) => {
  const body = req.body || {};
  const next = { ...getSettings() };
  for (const [k, [lo, hi]] of Object.entries(SETTING_LIMITS)) {
    if (body[k] === undefined) continue;
    const v = Number(body[k]);
    if (!Number.isFinite(v) || v < lo || v > hi) {
      return res.status(400).json({ error: `Valeur hors limites pour ${k} (${lo} à ${hi})` });
    }
    next[k] = ['waterHour', 'waterMin', 'lightDark', 'gasLimit', 'binFull', 'soilTarget', 'soilDry']
      .includes(k) ? Math.round(v) : v;
  }
  if (body.voixOpenAI !== undefined) {
    if (typeof body.voixOpenAI !== 'boolean') return res.status(400).json({ error: 'Valeur invalide pour voixOpenAI' });
    if (body.voixOpenAI && !OPENAI.apiKey) return res.status(400).json({ error: 'Ajoutez d\'abord OPENAI_API_KEY dans server/.env' });
    next.voixOpenAI = body.voixOpenAI;
  }
  if (next.tempOff >= next.tempOn) return res.status(400).json({ error: 'L\'arrêt du ventilateur doit être sous sa mise en marche' });
  if (next.soilDry >= next.soilTarget) return res.status(400).json({ error: 'Le seuil « sol sec » doit être sous l\'humidité visée' });
  for (const k of Object.keys(DEFAULT_SETTINGS)) q.setSetting.run(k, JSON.stringify(next[k]));
  publishConfig();
  io.to('voix').emit('options');          // les pages Kora ouvertes relisent le mode de reconnaissance
  audit(req.session.user.username, 'settings', 'Réglages modifiés');
  res.json(getSettings());
});

// --- Badges RFID ---
const UID_RE = /^[0-9A-F]{2}(:[0-9A-F]{2}){3,9}$/;
const validUid = (req, res, next) =>
  UID_RE.test(req.params.uid) ? next() : res.status(400).json({ error: 'Identifiant de badge invalide' });

app.get('/api/badges', needLogin, needAdmin, (req, res) => res.json(q.badges.all()));
app.post('/api/badges', needLogin, needAdmin, (req, res) => {
  const uid = String(req.body?.uid || '').trim().toUpperCase();
  const label = String(req.body?.label || '').trim().slice(0, 40);
  if (!UID_RE.test(uid)) return res.status(400).json({ error: 'Identifiant au format A1:B2:C3:D4' });
  if (!label) return res.status(400).json({ error: 'Nom du badge requis' });
  try { q.addBadge.run(uid, label); } catch { return res.status(409).json({ error: 'Badge déjà enregistré' }); }
  publishConfig();
  audit(req.session.user.username, 'badge', `Badge ajouté : ${label} (${uid})`);
  res.json(q.badges.all());
});
app.patch('/api/badges/:uid', needLogin, needAdmin, validUid, (req, res) => {
  q.setBadgeActive.run(req.body?.active ? 1 : 0, req.params.uid);
  publishConfig();
  audit(req.session.user.username, 'badge', `Badge ${req.params.uid} ${req.body?.active ? 'réactivé' : 'révoqué'}`);
  res.json(q.badges.all());
});
app.delete('/api/badges/:uid', needLogin, needAdmin, validUid, (req, res) => {
  q.delBadge.run(req.params.uid);
  publishConfig();
  audit(req.session.user.username, 'badge', `Badge supprimé : ${req.params.uid}`);
  res.json(q.badges.all());
});

// --- Utilisateurs ---
app.get('/api/users', needLogin, needAdmin, (req, res) => res.json(q.users.all()));
app.post('/api/users', needLogin, needAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const role = req.body?.role === 'admin' ? 'admin' : 'family';
  if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(username)) return res.status(400).json({ error: 'Identifiant : 3 à 30 lettres ou chiffres' });
  const err = checkPassword(password, username);
  if (err) return res.status(400).json({ error: err });
  try { q.addUser.run(username, hashPassword(password), role); }
  catch { return res.status(409).json({ error: 'Identifiant déjà pris' }); }
  audit(req.session.user.username, 'user', `Compte créé : ${username} (${role})`);
  res.json(q.users.all());
});
// Réinitialisation par un administrateur : le titulaire devra le changer à sa prochaine connexion
app.put('/api/users/:id/password', needLogin, needAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = q.userById.get(id);
  if (!u) return res.status(404).json({ error: 'Compte introuvable' });
  if (id === req.user.id) return res.status(400).json({ error: 'Utilisez « Mon mot de passe » pour votre propre compte' });
  const password = String(req.body?.password || '');
  const err = checkPassword(password, u.username);
  if (err) return res.status(400).json({ error: err });
  q.setPassword.run(hashPassword(password), id);
  q.setMustChange.run(1, id);
  sessionStore.destroyUser(id).forEach(kickSession);
  audit(req.session.user.username, 'user', `Mot de passe réinitialisé : ${u.username}`);
  res.json({ ok: true });
});
app.delete('/api/users/:id', needLogin, needAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = q.userById.get(id);
  if (!u) return res.status(404).json({ error: 'Compte introuvable' });
  if (id === req.session.user.id) return res.status(400).json({ error: 'Impossible de supprimer votre propre compte' });
  if (u.role === 'admin' && q.adminCount.get().n <= 1) return res.status(400).json({ error: 'Il faut garder un administrateur' });
  q.delUser.run(id);
  sessionStore.destroyUser(id).forEach(kickSession);
  audit(req.session.user.username, 'user', `Compte supprimé : ${u.username}`);
  res.json(q.users.all());
});

// Erreurs (JSON invalide, corps trop gros...) : réponse JSON sans détail interne
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[HTTP]', err);
  res.status(status).json({ error: status === 413 ? 'Requête trop volumineuse' : status < 500 ? 'Requête invalide' : 'Erreur serveur' });
});

// ---------------------------------------------------------------------
// Démarrage HTTP(S) + temps réel
// ---------------------------------------------------------------------
const server = tls ? https.createServer(tls, app) : http.createServer(app);
const io = new SocketServer(server, {
  // même contrôle d'origine que l'API : une page d'un autre site ne peut pas écouter la maison
  allowRequest: (req, cb) => cb(null, sameOrigin(req)),
  maxHttpBufferSize: 10_000,
});
io.engine.use(sessionMiddleware);
io.use((socket, next) => {
  const s = socket.request.session?.user;
  const u = s && q.userById.get(s.id);
  if (!u || u.must_change) return next(new Error('Connexion requise'));
  socket.join(`sess:${socket.request.sessionID}`);
  next();
});
io.on('connection', socket => {
  socket.emit('snapshot', live);
  // assistant vocal (page /voix ou bouton micro) : reçoit les sons à jouer
  socket.on('voix', () => socket.join('voix'));
});

server.listen(HTTP_PORT, () => {
  const scheme = tls ? 'https' : 'http';
  console.log(`Application SmartHome : ${scheme}://localhost:${HTTP_PORT}`);
  if (!tls) console.log('(HTTPS désactivé : ajoutez server/certs/key.pem et cert.pem pour l\'activer)');
});
