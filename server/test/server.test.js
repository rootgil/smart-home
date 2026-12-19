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
let PORT, MQTT_PORT, DISCOVERY_PORT, proc, base, fakeOpenAI;
const openaiCalls = [];   // requêtes reçues par le faux OpenAI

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
             TELEGRAM_TOKEN: '', TELEGRAM_CHAT_ID: '', DOOR_CODE: '4821',
             OPENAI_API_KEY: 'sk-test-cle-secrete', OPENAI_MODEL: 'modele-test',
             OPENAI_BASE_URL: `http://localhost:${fakeOpenAI.address().port}/v1` },
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('serveur non démarré :\n' + out)), 15000);
    proc.stdout.on('data', d => { out += d; if (/Application SmartHome/.test(out)) { clearTimeout(timer); resolve(); } });
    proc.stderr.on('data', d => { out += d; });
    proc.on('exit', code => { clearTimeout(timer); if (code) reject(new Error(`exit ${code}\n${out}`)); });
  });
}
const stop = () => new Promise(res => { proc.once('exit', res); proc.kill(); });

// Faux OpenAI : « il fait trop sombre ici » -> outil allumer_lumiere ; « ouvre tout » -> outil inconnu (refusé)
function startFakeOpenAI() {
  return new Promise(res => {
    fakeOpenAI = http.createServer((req, rsp) => {
      let body = '';
      req.on('data', d => { body += d; });
      req.on('end', () => {
        const b = JSON.parse(body);
        openaiCalls.push({ auth: req.headers.authorization, path: req.url, body: b });
        const texte = b.messages.at(-1).content;
        const call = (name, args) => ({ tool_calls: [{ type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
        const message = /sombre/.test(texte) ? call('allumer_lumiere', { piece: 'salon', on: true })
          : /ouvre tout/.test(texte) ? call('tout_ouvrir', {})
          : { content: 'Je suis l\'assistant de la maison.' };
        rsp.setHeader('Content-Type', 'application/json');
        rsp.end(JSON.stringify({ choices: [{ message }] }));
      });
    }).listen(0, res);
  });
}

before(async () => {
  await startFakeOpenAI();
  PORT = await freePort(); MQTT_PORT = await freePort(); DISCOVERY_PORT = await freePort();
  base = `http://localhost:${PORT}`;
  await start();
});
after(async () => { await stop(); fakeOpenAI.close(); });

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

test('voix : ordres validés et relayés, porte refusée sans module Accès, code jamais journalisé', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  const cmds = [], configs = [];
  dev.on('message', (t, p) => (t === 'smarthome/cmd' ? cmds : configs).push(JSON.parse(p.toString())));
  await dev.subscribeAsync(['smarthome/cmd', 'smarthome/config']);   // config conservée : reçue tout de suite
  await dev.publishAsync('smarthome/status', 'online');
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { eclairage: true, acces: false } }));
  await new Promise(r => setTimeout(r, 200));
  const cookie = cookieOf(await login('admin', PASSWORD));
  const say = text => fetch(`${base}/api/voice`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ text }),
  }).then(r => r.json());

  // sans connexion : refusé
  assert.equal((await fetch(`${base}/api/voice`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"text":"ouvre le portail"}' })).status, 401);

  // toutes les lumières : la lampe du bureau (module Accès absent) est ignorée, les 4 autres partent
  assert.match((await say('allume toutes les lumières')).phrase, /toutes les lumières/);
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(cmds.map(c => c.target).sort(), ['lamp_chambre', 'lamp_cuisine', 'lamp_ext', 'lamp_salon']);
  assert.ok(cmds.every(c => c.by === 'admin'));

  // porte : module Accès absent -> refusé, rien n'est envoyé
  cmds.length = 0;
  assert.match((await say('ouvre la porte code 4 8 2 1')).phrase, /pas installé.*Accès/);
  // avec le module : code correct -> ordre « door open »
  await dev.publishAsync('smarthome/state', JSON.stringify({ modules: { eclairage: true, acces: true } }));
  await new Promise(r => setTimeout(r, 200));
  assert.match((await say('ouvre la porte code 4 8 2 1')).phrase, /J'ouvre la porte/);
  // scénario : nom du firmware
  await say('bonne nuit');
  await new Promise(r => setTimeout(r, 300));
  assert.deepEqual(cmds.map(c => [c.action, c.value]), [['door', 'open'], ['scenario', 'night']]);

  // le code ne figure pas dans le journal
  const actions = await fetch(`${base}/api/history/actions`, { headers: { Cookie: cookie } }).then(r => r.json());
  const voix = actions.filter(a => a.action === 'voice');
  assert.ok(voix.some(a => /porte du salon/.test(a.detail)));
  assert.ok(voix.every(a => !/4\s*8\s*2\s*1/.test(a.detail)));

  // la configuration envoyée à la carte contient le code du clavier
  assert.equal(configs.at(-1)?.door_code, '4821');
  await dev.publishAsync('smarthome/state', JSON.stringify({}));
  await new Promise(r => setTimeout(r, 200));
  dev.end(true);
});

test('voix : maison hors ligne -> rien n\'est envoyé', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  await dev.publishAsync('smarthome/status', 'offline');
  await new Promise(r => setTimeout(r, 200));
  const r = await fetch(`${base}/api/voice`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ text: 'ouvre le portail' }),
  }).then(x => x.json());
  assert.match(r.phrase, /hors ligne/);
  dev.end(true);
});

test('voix + OpenAI : phrase non comprise -> outil choisi par le modèle, validé, clé jamais exposée', async () => {
  const secrets = JSON.parse(fs.readFileSync(path.join(tmp, 'secrets.json'), 'utf8'));
  const dev = mqtt.connect(`mqtt://localhost:${MQTT_PORT}`, { username: 'esp32', password: secrets.mqttDevicePassword, reconnectPeriod: 0 });
  await new Promise((res, rej) => { dev.on('connect', res); dev.on('error', rej); });
  const cmds = [];
  dev.on('message', (t, p) => cmds.push(JSON.parse(p.toString())));
  await dev.subscribeAsync('smarthome/cmd');
  await dev.publishAsync('smarthome/status', 'online');
  await new Promise(r => setTimeout(r, 200));
  const cookie = cookieOf(await login('admin', PASSWORD));
  const say = text => fetch(`${base}/api/voice`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ text }),
  }).then(r => r.json());
  openaiCalls.length = 0;

  // phrase comprise par les règles : OpenAI n'est pas appelé
  await say('allume la lumière de la cuisine');
  assert.equal(openaiCalls.length, 0);

  // phrase libre : le modèle choisit allumer_lumiere, l'ordre part vers la carte
  const r = await say('il fait trop sombre ici');
  assert.equal(r.outil, 'allumer_lumiere');
  assert.equal(openaiCalls.length, 1);
  assert.equal(openaiCalls[0].auth, 'Bearer sk-test-cle-secrete');
  assert.equal(openaiCalls[0].body.model, 'modele-test');
  assert.ok(openaiCalls[0].body.tools.some(t => t.function.name === 'porte_salon'));
  await new Promise(r => setTimeout(r, 300));
  assert.ok(cmds.some(c => c.target === 'lamp_salon' && c.value === true));

  // outil inventé par le modèle : refusé, rien n'est envoyé
  cmds.length = 0;
  assert.match((await say('ouvre tout')).phrase, /pas compris/);
  // simple réponse sans outil
  assert.match((await say('qui es-tu')).phrase, /assistant de la maison/);
  await new Promise(r => setTimeout(r, 200));
  assert.equal(cmds.length, 0);

  // la clé n'apparaît ni dans les pages ni dans l'état envoyé au navigateur
  for (const url of ['/voix', '/js/voix.js', '/app']) assert.doesNotMatch(await (await fetch(base + url)).text(), /sk-test/);
  assert.doesNotMatch(JSON.stringify(await fetch(`${base}/api/state`, { headers: { Cookie: cookie } }).then(x => x.json())), /sk-test/);
  dev.end(true);
});

// Client socket.io minimal (protocole Engine.IO v4 sur WebSocket) : comme la page /voix
function socketVoix(cookie) {
  const ws = new WebSocket(`ws://localhost:${PORT}/socket.io/?EIO=4&transport=websocket`, { headers: { Cookie: cookie } });
  const recus = [];
  const pret = new Promise((res, rej) => {
    ws.onerror = rej;
    ws.onmessage = ({ data }) => {
      if (data.startsWith('0')) ws.send('40');
      else if (data === '2') ws.send('3');
      else if (data.startsWith('40')) res();
      else if (data.startsWith('42')) recus.push(JSON.parse(data.slice(2)));
    };
  });
  return { pret, recus, emit: (...a) => ws.send('42' + JSON.stringify(a)), close: () => ws.close() };
}

test('sons : envoyés seulement aux appareils de la pièce demandée', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const chambre = socketVoix(cookie), salon = socketVoix(cookie);
  await Promise.all([chambre.pret, salon.pret]);
  chambre.emit('piece', 'chambre'); salon.emit('piece', 'salon');
  await new Promise(r => setTimeout(r, 200));
  const say = (text, piece) => fetch(`${base}/api/voice`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify({ text, piece }),
  }).then(r => r.json());

  assert.match((await say('mets de la pluie dans la chambre', 'salon')).phrase, /pluie dans la chambre/);
  await say('arrête le son', 'salon');                          // sans pièce : celle de l'appareil qui parle
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(chambre.recus.filter(e => e[0] === 'son').map(e => e[1]), [{ type: 'jouer', son: 'pluie' }]);
  assert.deepEqual(salon.recus.filter(e => e[0] === 'son').map(e => e[1]), [{ type: 'arreter' }]);

  // personne dans la cuisine : on le dit
  assert.match((await say('mets les vagues dans la cuisine', 'salon')).phrase, /Aucun appareil/);
  // pièce inventée par le client : ignorée, on retombe sur la pièce par défaut
  await say('joue la pluie', '../../etc');
  // fichiers de musique : connexion obligatoire, rien en dehors de server/sons/
  assert.equal((await fetch(`${base}/sons/a.mp3`)).status, 401);
  assert.equal((await fetch(`${base}/sons/..%2Fserver.js`, { headers: { Cookie: cookie } })).status, 404);
  assert.equal((await fetch(`${base}/sons/..%2Fsecrets.mp3`, { headers: { Cookie: cookie } })).status, 404);
  chambre.close(); salon.close();
});

test('rapidité : réponse du serveur mesurée, en-tête Server-Timing', async () => {
  const cookie = cookieOf(await login('admin', PASSWORD));
  const durees = [];
  for (let i = 0; i < 40; i++) {
    const t = performance.now();
    const res = await fetch(`${base}/api/voice`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ text: 'quelle est la température', piece: 'salon' }),
    });
    await res.json();
    durees.push(performance.now() - t);
    if (i === 0) assert.match(res.headers.get('server-timing'), /^voix;dur=\d/);
  }
  durees.sort((a, b) => a - b);
  const median = durees[20], p95 = durees[38];
  console.log(`# /api/voice (règles locales) : médiane ${median.toFixed(1)} ms, 95 % sous ${p95.toFixed(1)} ms`);
  assert.ok(median < 50, `trop lent : ${median} ms`);
});

test('page /voix servie, sans script en ligne (CSP)', async () => {
  const res = await fetch(`${base}/voix`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<script src="\/js\/voix\.js"><\/script>/);
  assert.doesNotMatch(html, /<script>/);
});

test('/voix encadrable par l\'application seulement ; le reste reste interdit en cadre', async () => {
  const voix = await fetch(`${base}/voix?widget`);
  assert.match(voix.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.equal(voix.headers.get('x-frame-options'), 'SAMEORIGIN');
  const appli = await fetch(`${base}/app`);
  assert.match(appli.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const html = await (await fetch(`${base}/app`)).text();
  assert.match(html, /id="assistFab"/);
  assert.doesNotMatch(html, /class="tab" href="\/voix"/);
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
