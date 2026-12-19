// =====================================================================
//  SmartHome - base de données SQLite
// =====================================================================
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { hashPassword, checkPassword, verifyPassword } from './security/passwords.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(process.env.DB_FILE || path.join(here, 'smarthome.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','family')),
  must_change INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS measurements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  temp REAL, hum REAL, light INTEGER, gas INTEGER, soil INTEGER, bin INTEGER
);
CREATE INDEX IF NOT EXISTS idx_meas_ts ON measurements(ts);
CREATE TABLE IF NOT EXISTS actuators (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE TABLE IF NOT EXISTS actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT,
  source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_actions_ts ON actions(ts);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  type TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('critical','high','info')),
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','seen','resolved'))
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS badges (
  uid TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
-- Sessions web : stockées ici pour survivre au redémarrage du serveur
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expires INTEGER NOT NULL
);
-- Conversation avec Kora, par compte (jamais le code de la porte)
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ts TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  moi TEXT NOT NULL,
  kora TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, id);
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Migration des bases créées avant l'ajout de must_change
if (!db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'must_change')) {
  db.exec('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0');
}

// Réglages par défaut (identiques à config.h de l'ESP32)
export const DEFAULT_SETTINGS = {
  tempOn: 28, tempOff: 26, lightDark: 30, gasLimit: 1800,
  binFull: 80, binDepth: 20, soilTarget: 60, soilDry: 40,
  waterHour: 7, waterMin: 0,
  voixOpenAI: false,   // reconnaissance vocale par OpenAI (serveur seulement, pas envoyé à l'ESP32)
};
const insSetting = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insSetting.run(k, JSON.stringify(v));

// Données internes du serveur, jamais exposées par l'API (contrairement à settings)
const getMeta = db.prepare('SELECT value FROM app_meta WHERE key = ?');
const setMeta = db.prepare(
  'INSERT INTO app_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

// Compte administrateur au premier démarrage.
// Mot de passe aléatoire de 16 caractères, à changer obligatoirement à la
// première connexion (sauf s'il est fourni par ADMIN_PASSWORD).
if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) {
  const given = process.env.ADMIN_PASSWORD;
  const pwd = given || crypto.randomBytes(8).toString('hex');
  // un ADMIN_PASSWORD trop faible est accepté (pour ne pas bloquer le démarrage) mais devra être changé
  const weak = given ? checkPassword(given, 'admin') : null;
  const mustChange = !given || weak ? 1 : 0;
  db.prepare('INSERT INTO users(username, password_hash, role, must_change) VALUES (?, ?, ?, ?)')
    .run('admin', hashPassword(pwd), 'admin', mustChange);
  console.log('==================================================');
  console.log(' Compte créé : admin / ' + (given ? '(mot de passe de ADMIN_PASSWORD)' : pwd));
  if (weak) console.log(` ADMIN_PASSWORD ne respecte pas la politique (${weak}).`);
  if (mustChange) console.log(' Il faudra le changer à la première connexion.');
  console.log('==================================================');
  if (given) setMeta.run('admin_env_hash', hashPassword(given));
} else if (process.env.ADMIN_PASSWORD) {
  // Le compte existe déjà. Une NOUVELLE valeur de ADMIN_PASSWORD (server/.env) est
  // appliquée une seule fois : un mot de passe changé ensuite dans l'application
  // n'est pas écrasé au redémarrage. Qui peut modifier .env a déjà accès aux
  // fichiers du serveur (donc à la base) : ce n'est pas une porte dérobée réseau.
  const given = process.env.ADMIN_PASSWORD;
  const admin = db.prepare("SELECT id, password_hash FROM users WHERE username = 'admin'").get();
  const applied = getMeta.get('admin_env_hash')?.value;      // empreinte bcrypt de la dernière valeur appliquée
  const weak = checkPassword(given, 'admin');
  if (!admin || (applied && verifyPassword(given, applied))) {
    // rien à faire : pas de compte « admin », ou valeur déjà appliquée
  } else if (weak) {
    console.log(` ADMIN_PASSWORD ignoré : il ne respecte pas la politique (${weak}).`);
  } else {
    if (!verifyPassword(given, admin.password_hash)) {
      db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?').run(hashPassword(given), admin.id);
      db.prepare("DELETE FROM sessions WHERE json_extract(sess, '$.user.id') = ?").run(admin.id);
      db.prepare('INSERT INTO actions(actor, action, detail, source) VALUES (?, ?, ?, ?)')
        .run('serveur', 'admin_password_env', 'mot de passe admin aligné sur ADMIN_PASSWORD', 'auth');
      console.log(' Mot de passe du compte admin aligné sur ADMIN_PASSWORD (.env).');
    }
    setMeta.run('admin_env_hash', hashPassword(given));
  }
}

export const q = {
  userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
  userById: db.prepare('SELECT id, username, role, must_change, created_at FROM users WHERE id = ?'),
  userAuthById: db.prepare('SELECT * FROM users WHERE id = ?'),
  users: db.prepare('SELECT id, username, role, must_change, created_at FROM users ORDER BY id'),
  addUser: db.prepare('INSERT INTO users(username, password_hash, role) VALUES (?, ?, ?)'),
  setPassword: db.prepare('UPDATE users SET password_hash = ?, must_change = 0 WHERE id = ?'),
  setMustChange: db.prepare('UPDATE users SET must_change = ? WHERE id = ?'),
  delUser: db.prepare('DELETE FROM users WHERE id = ?'),
  adminCount: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'"),

  addMeasurement: db.prepare(
    'INSERT INTO measurements(temp, hum, light, gas, soil, bin) VALUES (@temp, @hum, @light, @gas, @soil, @bin)'),
  measurements: db.prepare(
    'SELECT ts, temp, hum, light, gas, soil, bin FROM measurements WHERE ts BETWEEN ? AND ? ORDER BY ts'),

  setActuator: db.prepare(
    "INSERT INTO actuators(name, value, updated_at) VALUES (?, ?, datetime('now','localtime')) " +
    "ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"),
  actuators: db.prepare('SELECT name, value, updated_at FROM actuators'),

  addAction: db.prepare('INSERT INTO actions(actor, action, detail, source) VALUES (?, ?, ?, ?)'),
  actions: db.prepare('SELECT * FROM actions WHERE ts BETWEEN ? AND ? ORDER BY ts DESC LIMIT 500'),

  addAlert: db.prepare('INSERT INTO alerts(type, level, message) VALUES (?, ?, ?)'),
  alerts: db.prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT 200'),
  alertById: db.prepare('SELECT * FROM alerts WHERE id = ?'),
  setAlertStatus: db.prepare('UPDATE alerts SET status = ? WHERE id = ?'),

  // conversation avec Kora : les 100 derniers échanges de chaque compte
  addEchange: db.prepare('INSERT INTO conversations(user_id, moi, kora) VALUES (?, ?, ?)'),
  trimEchanges: db.prepare('DELETE FROM conversations WHERE user_id = @id AND id NOT IN ' +
    '(SELECT id FROM conversations WHERE user_id = @id ORDER BY id DESC LIMIT 100)'),
  echanges: db.prepare('SELECT ts, moi, kora FROM conversations WHERE user_id = ? ORDER BY id'),
  delEchanges: db.prepare('DELETE FROM conversations WHERE user_id = ?'),

  settings: db.prepare('SELECT key, value FROM settings'),
  setSetting: db.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),

  badges: db.prepare('SELECT * FROM badges ORDER BY created_at'),
  activeBadges: db.prepare('SELECT uid FROM badges WHERE active = 1'),
  badgeByUid: db.prepare('SELECT uid, label FROM badges WHERE uid = ?'),
  addBadge: db.prepare('INSERT INTO badges(uid, label) VALUES (?, ?)'),
  setBadgeActive: db.prepare('UPDATE badges SET active = ? WHERE uid = ?'),
  delBadge: db.prepare('DELETE FROM badges WHERE uid = ?'),
};

export function getSettings() {
  const out = {};
  for (const r of q.settings.all()) out[r.key] = JSON.parse(r.value);
  return out;
}

export default db;
