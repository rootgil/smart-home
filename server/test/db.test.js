import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';

const serverDir = path.resolve(import.meta.dirname, '..');

// Charge db.js dans un processus séparé avec la base donnée, renvoie la sortie console
function bootDb(dbFile, env = {}) {
  return execFileSync(process.execPath, ['-e', "await import('./db.js')", '--input-type=module'], {
    cwd: serverDir, env: { ...process.env, DB_FILE: dbFile, ADMIN_PASSWORD: '', ...env }, encoding: 'utf8',
  });
}

test('migre une ancienne base sans casser le compte existant', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'old.db');
  const old = new Database(dbFile);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL, role TEXT NOT NULL, created_at TEXT)`);
  old.prepare('INSERT INTO users(username, password_hash, role) VALUES (?,?,?)')
    .run('admin', bcrypt.hashSync('ancien1', 10), 'admin');
  old.close();

  bootDb(dbFile);

  const db = new Database(dbFile);
  const cols = db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
  assert.ok(cols.includes('must_change'));
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get('admin');
  assert.equal(u.must_change, 0);
  assert.ok(bcrypt.compareSync('ancien1', u.password_hash));
  assert.ok(db.prepare("SELECT name FROM sqlite_master WHERE name = 'sessions'").get());
  db.close();
});

test('admin généré : mot de passe de 16 caractères, à changer', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'new.db');
  const out = bootDb(dbFile);
  const pwd = out.match(/admin \/ (\S+)/)[1];
  assert.equal(pwd.length, 16);
  const db = new Database(dbFile);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get('admin');
  assert.equal(u.must_change, 1);
  assert.match(u.password_hash, /^\$2[aby]\$12\$/);
  db.close();
});

test('admin fourni par ADMIN_PASSWORD : pas de changement forcé', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'env.db');
  bootDb(dbFile, { ADMIN_PASSWORD: 'Vert-Cyan-2026' });
  const db = new Database(dbFile);
  assert.equal(db.prepare('SELECT must_change FROM users').get().must_change, 0);
  db.close();
});

test('ADMIN_PASSWORD trop faible : changement forcé à la première connexion', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'weak.db');
  const out = bootDb(dbFile, { ADMIN_PASSWORD: 'admin123' });
  assert.match(out, /ne respecte pas la politique/);
  const db = new Database(dbFile);
  assert.equal(db.prepare('SELECT must_change FROM users').get().must_change, 1);
  db.close();
});

test('ADMIN_PASSWORD (.env) réaligne le mot de passe d\'un admin existant', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'sync.db');
  bootDb(dbFile);                                   // admin généré, must_change = 1
  const out = bootDb(dbFile, { ADMIN_PASSWORD: 'Maison-Cyan-2026' });
  assert.match(out, /aligné sur ADMIN_PASSWORD/);
  const db = new Database(dbFile);
  const u = db.prepare('SELECT * FROM users WHERE username = ?').get('admin');
  assert.ok(bcrypt.compareSync('Maison-Cyan-2026', u.password_hash));
  assert.equal(u.must_change, 0);
  db.close();
  // même mot de passe au démarrage suivant : rien à faire, pas de message
  assert.doesNotMatch(bootDb(dbFile, { ADMIN_PASSWORD: 'Maison-Cyan-2026' }), /aligné/);
});

test('ADMIN_PASSWORD appliqué une seule fois : un changement fait dans l\'application est conservé', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'once.db');
  bootDb(dbFile, { ADMIN_PASSWORD: 'Maison-Cyan-2026' });
  // l'admin change son mot de passe depuis l'application
  let db = new Database(dbFile);
  db.prepare("UPDATE users SET password_hash = ? WHERE username = 'admin'").run(bcrypt.hashSync('Choisi-Dans-App-7', 4));
  db.close();
  // redémarrage avec le même .env : rien n'est écrasé
  assert.doesNotMatch(bootDb(dbFile, { ADMIN_PASSWORD: 'Maison-Cyan-2026' }), /aligné/);
  db = new Database(dbFile);
  assert.ok(bcrypt.compareSync('Choisi-Dans-App-7', db.prepare('SELECT password_hash FROM users').get().password_hash));
  db.close();
  // nouvelle valeur dans .env : appliquée
  assert.match(bootDb(dbFile, { ADMIN_PASSWORD: 'Nouveau-Portail-42' }), /aligné/);
  db = new Database(dbFile);
  assert.ok(bcrypt.compareSync('Nouveau-Portail-42', db.prepare('SELECT password_hash FROM users').get().password_hash));
  // l'empreinte mémorisée n'est pas dans les réglages exposés par l'API
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE '%admin%'").get().n, 0);
  db.close();
});

test('ADMIN_PASSWORD trop faible : un admin existant n\'est pas modifié', () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'nosync.db');
  bootDb(dbFile, { ADMIN_PASSWORD: 'Vert-Cyan-2026' });
  const out = bootDb(dbFile, { ADMIN_PASSWORD: 'admin123' });
  assert.match(out, /ignoré/);
  const db = new Database(dbFile);
  assert.ok(bcrypt.compareSync('Vert-Cyan-2026', db.prepare('SELECT password_hash FROM users').get().password_hash));
  db.close();
});

test('la liste des comptes expose must_change', async () => {
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-db-')), 'list.db');
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    "const { q } = await import('./db.js'); console.log(JSON.stringify(q.users.all()))"], {
    cwd: serverDir, env: { ...process.env, DB_FILE: dbFile, ADMIN_PASSWORD: '' }, encoding: 'utf8' });
  const users = JSON.parse(out.trim().split('\n').pop());
  assert.equal(users[0].must_change, 1);
});
