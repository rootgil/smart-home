import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { sameOrigin, SqliteSessionStore } from '../security/http.js';

const req = headers => ({ headers });

test('même origine : IP du réseau local acceptée', () => {
  assert.equal(sameOrigin(req({ origin: 'http://192.168.1.20:3000', host: '192.168.1.20:3000' })), true);
  assert.equal(sameOrigin(req({ origin: 'https://localhost:3000', host: 'localhost:3000' })), true);
});

test('autre origine refusée', () => {
  assert.equal(sameOrigin(req({ origin: 'http://evil.test', host: 'localhost:3000' })), false);
  assert.equal(sameOrigin(req({ origin: 'http://localhost:4000', host: 'localhost:3000' })), false);
  assert.equal(sameOrigin(req({ origin: 'null', host: 'localhost:3000' })), false);
});

test('pas d\'en-tête Origin : on se rabat sur Referer, sinon accepté', () => {
  assert.equal(sameOrigin(req({ host: 'localhost:3000' })), true);
  assert.equal(sameOrigin(req({ host: 'localhost:3000', referer: 'http://evil.test/page' })), false);
  assert.equal(sameOrigin(req({ host: 'localhost:3000', referer: 'http://localhost:3000/' })), true);
});

function makeStore() {
  const db = new Database(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-sess-')), 's.db'));
  db.exec('CREATE TABLE sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL)');
  return new SqliteSessionStore(db, { purgeEveryMs: 0 });
}
const p = (store, fn, ...args) => new Promise((res, rej) => store[fn](...args, (e, v) => e ? rej(e) : res(v)));

test('session : enregistrée puis relue', async () => {
  const store = makeStore();
  const sess = { cookie: { expires: new Date(Date.now() + 60_000).toISOString() }, user: { id: 1 } };
  await p(store, 'set', 'abc', sess);
  assert.deepEqual((await p(store, 'get', 'abc')).user, { id: 1 });
});

test('session expirée : introuvable', async () => {
  const store = makeStore();
  await p(store, 'set', 'old', { cookie: { expires: new Date(Date.now() - 1000).toISOString() }, user: {} });
  assert.equal(await p(store, 'get', 'old'), null);
});

test('session détruite : introuvable', async () => {
  const store = makeStore();
  await p(store, 'set', 'x', { cookie: { expires: new Date(Date.now() + 60_000).toISOString() } });
  await p(store, 'destroy', 'x');
  assert.equal(await p(store, 'get', 'x'), null);
});

test('destroyWhere supprime les sessions d\'un utilisateur', async () => {
  const store = makeStore();
  const exp = new Date(Date.now() + 60_000).toISOString();
  await p(store, 'set', 'a', { cookie: { expires: exp }, user: { id: 1 } });
  await p(store, 'set', 'b', { cookie: { expires: exp }, user: { id: 2 } });
  assert.deepEqual(store.destroyUser(1, 'keep-none'), ['a']);
  assert.equal(await p(store, 'get', 'a'), null);
  assert.ok(await p(store, 'get', 'b'));
});
