// Test d'intégration : lance le vrai serveur dans un processus séparé
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';
import http from 'node:http';
import { spawn } from 'node:child_process';
import mqtt from 'mqtt';

const serverDir = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sh-srv-'));
const PASSWORD = 'Vert-Cyan-2026';
let PORT, MQTT_PORT, DISCOVERY_PORT, proc, base;

const freePort = () => new Promise(res => {
  const s = net.createServer().listen(0, () => { const p = s.address().port; s.close(() => res(p)); });
});

function start() {
  return new Promise((resolve, reject) => {
    proc = spawn(process.execPath, ['server.js'], {
      cwd: serverDir,
      env: { ...process.env, PORT, MQTT_PORT, DISCOVERY_PORT, DB_FILE: path.join(tmp, 'db.sqlite'),
             SECRETS_FILE: path.join(tmp, 'secrets.json'), ADMIN_PASSWORD: PASSWORD,
             ENV_FILE: path.join(tmp, 'absent.env'),
             TELEGRAM_TOKEN: '', TELEGRAM_CHAT_ID: '' },
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('serveur non démarré :\n' + out)), 15000);
    proc.stdout.on('data', d => { out += d; if (/Application SmartHome/.test(out)) { clearTimeout(timer); resolve(); } });
    proc.stderr.on('data', d => { out += d; });
    proc.on('exit', code => { clearTimeout(timer); if (code) reject(new Error(`exit ${code}\n${out}`)); });
  });
}
const stop = () => new Promise(res => { proc.once('exit', res); proc.kill(); });

before(async () => {
  PORT = await freePort(); MQTT_PORT = await freePort(); DISCOVERY_PORT = await freePort();
  base = `http://localhost:${PORT}`;
  await start();
});
after(() => stop());

const login = (username, password, headers = {}) => fetch(`${base}/api/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ username, password }),
});
const cookieOf = res => res.headers.get('set-cookie')?.split(';')[0];

test('en-têtes de sécurité présents', async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /script-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('requête d\'une autre origine refusée', async () => {
  const res = await login('admin', PASSWORD, { Origin: 'http://evil.test' });
  assert.equal(res.status, 403);
});

test('connexion : cookie HttpOnly + SameSite=Strict, /api/me sans changement forcé', async () => {
  const res = await login('admin', PASSWORD, { Origin: base });
  assert.equal(res.status, 200);
  const raw = res.headers.get('set-cookie');
  assert.match(raw, /HttpOnly/i);
  assert.match(raw, /SameSite=Strict/i);
  const me = await (await fetch(`${base}/api/me`, { headers: { Cookie: cookieOf(res) } })).json();
  assert.equal(me.username, 'admin');
  assert.equal(me.mustChange, false);
});

test('changer son mot de passe exige l\'ancien', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const put = body => fetch(`${base}/api/me/password`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
  });
  assert.equal((await put({ current: 'faux-mot-de-passe', password: 'Nouveau-Code-77' })).status, 400);
  assert.equal((await put({ current: PASSWORD, password: 'court' })).status, 400);
});

test('création de compte : politique de mot de passe appliquée', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const res = await fetch(`${base}/api/users`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ username: 'marie', password: 'motdepasse1', role: 'family' }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /trop courant/);
});

test('réinitialisation par l\'admin : accès bloqué tant que le mot de passe n\'est pas changé', async () => {
  const admin = cookieOf(await login('admin', PASSWORD));
  const json = (method, url, body, cookie) => fetch(`${base}${url}`, {
    method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body),
  });
  const users = await (await json('POST', '/api/users', { username: 'lea', password: 'Jardin-Bleu-31', role: 'family' }, admin)).json();
  const lea = users.find(u => u.username === 'lea');
  assert.equal((await json('PUT', `/api/users/${lea.id}/password`, { password: 'Provisoire-2026' }, admin)).status, 200);

  const res = await login('lea', 'Provisoire-2026');
  assert.equal((await res.json()).mustChange, true);
  const leaCookie = cookieOf(res);
  const blocked = await json('GET', '/api/state', null, leaCookie);
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).mustChange, true);
  assert.equal((await json('PUT', '/api/me/password', { current: 'Provisoire-2026', password: 'Potager-Vert-88' }, leaCookie)).status, 200);
  assert.equal((await json('GET', '/api/state', null, leaCookie)).status, 200);
  // un membre ne peut pas administrer
  assert.equal((await json('GET', '/api/users', null, leaCookie)).status, 403);
});

test('commande : seuls les champs utiles sont relayés à la maison', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.subscribeAsync('smarthome/cmd');
  await dev.publishAsync('smarthome/status', 'online');
  await new Promise(r => setTimeout(r, 200));
  const got = new Promise(res => dev.on('message', (t, p) => res(JSON.parse(p.toString()))));
  const cookie = cookieOf(await login('admin', PASSWORD));
  const res = await fetch(`${base}/api/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ action: 'water', target: 'x'.repeat(500), value: { evil: true } }),
  });
  assert.equal(res.status, 200);
  const cmd = await got;
  assert.deepEqual(Object.keys(cmd).sort(), ['action', 'by']);
  dev.end(true);
});

test('commande : refusée si le module n\'est pas installé sur la carte', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.publishAsync('smarthome/status', 'online');
  const cookie = cookieOf(await login('admin', PASSWORD));
  const send = body => fetch(`${base}/api/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
  });
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { eclairage: true, arrosage: false, portail: false } }));
  await new Promise(r => setTimeout(r, 200));
  const refused = await send({ action: 'water' });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /Arrosage \(M8\)/);
  assert.equal((await send({ action: 'gate', value: 'open' })).status, 409);
  assert.equal((await send({ action: 'set', target: 'lamp_salon', value: true })).status, 200);
  await dev.publishAsync('smarthome/state', JSON.stringify({}));   // sans liste : tout est de nouveau permis
  await new Promise(r => setTimeout(r, 200));
  assert.equal((await send({ action: 'water' })).status, 200);
  dev.end(true);
});

test('lampes (bêta) : toutes les lampes d\'un coup, 4 commandes « set » relayées', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.subscribeAsync('smarthome/cmd');
  await dev.publishAsync('smarthome/status', 'online');
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { eclairage: true } }));
  await new Promise(r => setTimeout(r, 200));
  const cmds = [];
  dev.on('message', (t, p) => cmds.push(JSON.parse(p.toString())));
  const cookie = cookieOf(await login('admin', PASSWORD));
  const send = body => fetch(`${base}/api/lamps`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
  });
  assert.equal((await send({ value: 'oui' })).status, 400);          // booléen obligatoire
  assert.equal((await send({ value: true })).status, 200);
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(cmds.map(c => c.target).sort(), ['lamp_chambre', 'lamp_cuisine', 'lamp_ext', 'lamp_salon']);
  assert.ok(cmds.every(c => c.action === 'set' && c.value === true && c.by === 'admin'));
  // sans connexion : refusé
  assert.equal((await fetch(`${base}/api/lamps`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"value":true}' })).status, 401);
  // module éclairage absent : refusé
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { eclairage: false } }));
  await new Promise(r => setTimeout(r, 200));
  assert.equal((await send({ value: false })).status, 409);
  await dev.publishAsync('smarthome/state', JSON.stringify({}));
  await new Promise(r => setTimeout(r, 200));
  dev.end(true);
});

test('découverte : le serveur répond à SMARTHOME_DISCOVER avec son port MQTT, ignore le reste', async () => {
  const sock = dgram.createSocket('udp4');
  await new Promise(r => sock.bind(0, r));
  const replies = [];
  sock.on('message', m => replies.push(m.toString()));
  sock.send('BONJOUR', Number(DISCOVERY_PORT), '127.0.0.1');
  sock.send('SMARTHOME_DISCOVER', Number(DISCOVERY_PORT), '127.0.0.1');
  await new Promise(r => setTimeout(r, 300));
  sock.close();
  assert.deepEqual(replies, [`SMARTHOME_SERVER ${MQTT_PORT}`]);
});

test('poubelle : ouverture relayée, refusée si le couvercle n\'est pas installé', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.subscribeAsync('smarthome/cmd');
  await dev.publishAsync('smarthome/status', 'online');
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { couvercle: true } }));
  await new Promise(r => setTimeout(r, 200));
  const got = new Promise(res => dev.on('message', (t, p) => res(JSON.parse(p.toString()))));
  const cookie = cookieOf(await login('admin', PASSWORD));
  const send = body => fetch(`${base}/api/command`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body),
  });
  assert.equal((await send({ action: 'bin', value: 'casser' })).status, 400);
  assert.equal((await send({ action: 'bin', value: 'open' })).status, 200);
  assert.deepEqual(await got, { action: 'bin', value: 'open', by: 'admin' });
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { couvercle: false } }));
  await new Promise(r => setTimeout(r, 200));
  const refused = await send({ action: 'bin', value: 'open' });
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /Couvercle de poubelle/);
  await dev.publishAsync('smarthome/state', JSON.stringify({}));
  await new Promise(r => setTimeout(r, 200));
  dev.end(true);
});

test('journal : les événements de connexion sont réservés aux administrateurs', async () => {
  const admin = cookieOf(await login('admin', PASSWORD));
  const get = (cookie) => fetch(`${base}/api/history/actions`, { headers: { Cookie: cookie } }).then(r => r.json());
  assert.ok((await get(admin)).some(a => a.source === 'auth'));
  const member = cookieOf(await login('lea', 'Potager-Vert-88'));
  const rows = await get(member);
  assert.ok(rows.length > 0);
  assert.equal(rows.some(a => a.source === 'auth'), false);
});

test('historique : paramètre since respecté avant échantillonnage', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const ok = await fetch(`${base}/api/history/measurements?since=2026-01-01%2010:00`, { headers: { Cookie: cookie } });
  assert.equal(ok.status, 200);
  const bad = await fetch(`${base}/api/history/measurements?since=2026-01-01'--`, { headers: { Cookie: cookie } });
  assert.equal(bad.status, 200);   // valeur invalide ignorée, pas d'erreur
});

test('MQTT : connexion anonyme refusée, simulateur accepté, commande interdite', async () => {
  const url = `mqtt://localhost:${MQTT_PORT}`;
  const anon = mqtt.connect(url, { reconnectPeriod: 0, connectTimeout: 3000 });
  const anonErr = await new Promise(res => { anon.on('error', res); anon.on('connect', () => res(null)); });
  anon.end(true);
  assert.ok(anonErr, 'la connexion anonyme aurait dû être refusée');

  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const sim = mqtt.connect(url, { username: 'simulator', password: secrets.mqttSimulatorPassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { sim.on('connect', res); sim.on('error', rej); });
  await assert.rejects(sim.subscribeAsync('#'), /Subscribe error/);   // SUBACK 0x80 : abonnement refusé
  const ok = await sim.subscribeAsync('smarthome/cmd');
  assert.equal(ok[0].qos, 0);
  sim.end(true);
});

test('session conservée après redémarrage du serveur', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  await stop();
  await start();
  const res = await fetch(`${base}/api/me`, { headers: { Cookie: cookie } });
  assert.equal(res.status, 200);
});

test('badges : un membre ne voit jamais l\'identifiant d\'un badge enregistré', async () => {
  const admin = cookieOf(await login('admin', PASSWORD));
  const UID = 'A1:B2:C3:D4';
  await fetch(`${base}/api/badges`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: admin },
    body: JSON.stringify({ uid: UID, label: 'Clé de Paul' }),
  });
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.publishAsync('smarthome/event', JSON.stringify(
    { type: 'access_granted', level: 'info', message: `Accès accordé au badge ${UID}`, source: 'badge' }));
  await new Promise(r => setTimeout(r, 300));
  dev.end(true);

  const get = cookie => fetch(`${base}/api/history/actions`, { headers: { Cookie: cookie } }).then(r => r.json());
  const adminRows = await get(admin);
  assert.ok(adminRows.some(a => a.detail === 'Accès accordé au badge « Clé de Paul »'));
  const member = cookieOf(await login('lea', 'Potager-Vert-88'));
  const memberRows = await get(member);
  assert.ok(memberRows.some(a => /badge/i.test(a.detail)));
  assert.equal(memberRows.some(a => a.detail?.includes(UID)), false);
});

test('force brute : un attaquant ne peut pas bloquer le compte depuis une autre machine', async () => {
  // source différente : 127.0.0.2 attaque, 127.0.0.3 est l'utilisateur légitime
  const loginFrom = (localAddress, username, password) => new Promise((resolve, reject) => {
    const body = JSON.stringify({ username, password });
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/api/login', method: 'POST', localAddress,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.end(body);
  });
  for (let i = 0; i < 5; i++) assert.equal(await loginFrom('127.0.0.2', 'admin', 'mauvais-' + i), 401);
  assert.equal(await loginFrom('127.0.0.2', 'admin', PASSWORD), 429);   // l'attaquant est bloqué
  assert.equal(await loginFrom('127.0.0.3', 'admin', PASSWORD), 200);   // le vrai admin passe
});

test('force brute : 6e essai verrouillé (429 + Retry-After)', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await login('ghost', 'mauvais-mdp-' + i)).status, 401);
  const res = await login('ghost', 'mauvais-mdp-x');
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) > 0);
});
