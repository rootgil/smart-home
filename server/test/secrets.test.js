import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadSecrets } from '../security/secrets.js';

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-sec-')), 'secrets.json');

test('crée le fichier de secrets au premier appel', () => {
  const file = tmpFile();
  const s = loadSecrets(file, {});
  assert.equal(s.created, true);
  assert.ok(fs.existsSync(file));
  assert.match(s.sessionSecret, /^[0-9a-f]{64}$/);
  assert.equal(s.mqtt.device.username, 'esp32');
  assert.equal(s.mqtt.simulator.username, 'simulator');
  assert.match(s.mqtt.device.password, /^[0-9a-f]{24}$/);
  assert.match(s.mqtt.simulator.password, /^[0-9a-f]{24}$/);
  assert.notEqual(s.mqtt.device.password, s.mqtt.simulator.password);
});

test('relit les mêmes secrets aux appels suivants', () => {
  const file = tmpFile();
  const a = loadSecrets(file, {});
  const b = loadSecrets(file, {});
  assert.equal(b.created, false);
  assert.equal(b.sessionSecret, a.sessionSecret);
  assert.equal(b.mqtt.device.password, a.mqtt.device.password);
});

test('les variables d\'environnement surchargent le fichier', () => {
  const file = tmpFile();
  loadSecrets(file, {});
  const s = loadSecrets(file, {
    SESSION_SECRET: 'env-secret', MQTT_DEVICE_PASSWORD: 'dev-pass', MQTT_SIMULATOR_PASSWORD: 'sim-pass',
  });
  assert.equal(s.sessionSecret, 'env-secret');
  assert.equal(s.mqtt.device.password, 'dev-pass');
  assert.equal(s.mqtt.simulator.password, 'sim-pass');
});

test('clé manquante dans le fichier : complétée, jamais « undefined »', () => {
  const file = tmpFile();
  fs.writeFileSync(file, JSON.stringify({ sessionSecret: 'x'.repeat(64) }));
  const s = loadSecrets(file, {});
  assert.match(s.mqtt.device.password, /^[0-9a-f]{24}$/);
  assert.match(s.mqtt.simulator.password, /^[0-9a-f]{24}$/);
  assert.equal(s.sessionSecret, 'x'.repeat(64));
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).mqttDevicePassword);
});

test('fichier illisible : erreur explicite, fichier conservé', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{ abîmé');
  assert.throws(() => loadSecrets(file, {}), /secrets\.json illisible/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ abîmé');
});

test('mode lecture seule (simulateur) : ne crée pas le fichier', () => {
  const file = tmpFile();
  assert.throws(() => loadSecrets(file, {}, { create: false }), /démarrez d'abord le serveur/);
  assert.equal(fs.existsSync(file), false);
});
