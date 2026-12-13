import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupMqttSecurity, sanitizeTelemetry, MAX_PAYLOAD } from '../security/mqttAuth.js';

const secrets = {
  mqtt: {
    device: { username: 'esp32', password: 'dev-secret' },
    simulator: { username: 'simulator', password: 'sim-secret' },
  },
};

function makeBroker() {
  const broker = {};
  const logs = [];
  setupMqttSecurity(broker, secrets, msg => logs.push(msg));
  const call = (fn, ...args) => new Promise(res => broker[fn](...args, (err, val) => res({ err, val })));
  return { broker, logs, call };
}

test('bon identifiant accepté', async () => {
  const { call } = makeBroker();
  const c = { id: 'smarthome-esp32' };
  const r = await call('authenticate', c, 'esp32', Buffer.from('dev-secret'));
  assert.equal(r.err, null);
  assert.equal(r.val, true);
});

test('mauvais mot de passe refusé (code 4) et journalisé', async () => {
  const { call, logs } = makeBroker();
  const r = await call('authenticate', { id: 'x' }, 'esp32', Buffer.from('faux'));
  assert.equal(r.err.returnCode, 4);
  assert.ok(logs.some(l => /refus/i.test(l)));
});

test('connexion sans identifiant refusée avec un message explicite', async () => {
  const { call, logs } = makeBroker();
  const r = await call('authenticate', { id: 'x' }, undefined, undefined);
  assert.equal(r.err.returnCode, 4);
  assert.ok(logs.some(l => /identifiants MQTT manquants/.test(l)));
});

test('l\'appareil publie ses mesures', async () => {
  const { call } = makeBroker();
  const c = { id: 'esp' };
  await call('authenticate', c, 'esp32', Buffer.from('dev-secret'));
  for (const t of ['telemetry', 'state', 'event', 'status']) {
    const r = await call('authorizePublish', c, { topic: `smarthome/${t}`, payload: Buffer.from('{}') });
    assert.equal(r.err ?? null, null, t);
  }
});

test('l\'appareil ne peut pas publier de commande', async () => {
  const { call } = makeBroker();
  const c = { id: 'esp' };
  await call('authenticate', c, 'simulator', Buffer.from('sim-secret'));
  const r = await call('authorizePublish', c, { topic: 'smarthome/cmd', payload: Buffer.from('{}') });
  assert.ok(r.err instanceof Error);
});

test('message trop gros refusé', async () => {
  const { call } = makeBroker();
  const c = { id: 'esp' };
  await call('authenticate', c, 'esp32', Buffer.from('dev-secret'));
  const r = await call('authorizePublish', c, { topic: 'smarthome/telemetry', payload: Buffer.alloc(MAX_PAYLOAD + 1) });
  assert.ok(r.err instanceof Error);
});

test('abonnements : cmd et config autorisés, # refusé', async () => {
  const { call } = makeBroker();
  const c = { id: 'esp' };
  await call('authenticate', c, 'esp32', Buffer.from('dev-secret'));
  assert.deepEqual((await call('authorizeSubscribe', c, { topic: 'smarthome/cmd', qos: 1 })).val, { topic: 'smarthome/cmd', qos: 1 });
  assert.ok((await call('authorizeSubscribe', c, { topic: 'smarthome/config', qos: 1 })).val);
  assert.equal((await call('authorizeSubscribe', c, { topic: '#', qos: 0 })).val, null);
  assert.equal((await call('authorizeSubscribe', c, { topic: 'smarthome/telemetry', qos: 0 })).val, null);
});

test('client non authentifié : rien n\'est autorisé', async () => {
  const { call } = makeBroker();
  const r = await call('authorizePublish', { id: 'z' }, { topic: 'smarthome/telemetry', payload: Buffer.from('{}') });
  assert.ok(r.err instanceof Error);
});

test('sanitizeTelemetry ne garde que des nombres finis', () => {
  assert.deepEqual(sanitizeTelemetry({ temp: 'abc', hum: 55, light: 1e999, gas: '1200', soil: null, extra: 1 }),
    { temp: null, hum: 55, light: null, gas: null, soil: null, bin: null, lightDigital: null });
  assert.deepEqual(sanitizeTelemetry(null), { temp: null, hum: null, light: null, gas: null, soil: null, bin: null, lightDigital: null });
  assert.equal(sanitizeTelemetry({ light: 0, lightDigital: 1 }).lightDigital, 1);
  assert.equal(sanitizeTelemetry({ lightDigital: 'oui' }).lightDigital, null);
});
