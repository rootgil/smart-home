import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLoginGuard } from '../security/loginGuard.js';

function setup() {
  let t = 0;
  const g = createLoginGuard({ now: () => t });
  return { g, advance: ms => { t += ms; } };
}

test('4 échecs : pas encore verrouillé', () => {
  const { g } = setup();
  for (let i = 0; i < 4; i++) assert.equal(g.fail('u:admin').locked, false);
  assert.equal(g.check('u:admin').locked, false);
});

test('5e échec : verrouillé 60 s', () => {
  const { g } = setup();
  for (let i = 0; i < 4; i++) g.fail('u:admin');
  const r = g.fail('u:admin');
  assert.equal(r.locked, true);
  assert.equal(r.retryInMs, 60_000);
  assert.equal(g.check('u:admin').locked, true);
});

test('débloqué après le délai', () => {
  const { g, advance } = setup();
  for (let i = 0; i < 5; i++) g.fail('u:admin');
  advance(60_000);
  assert.equal(g.check('u:admin').locked, false);
});

test('verrouillages suivants : durée doublée, plafond 15 min', () => {
  const { g, advance } = setup();
  const lockOnce = () => { let r; for (let i = 0; i < 5; i++) r = g.fail('u:admin'); return r; };
  assert.equal(lockOnce().retryInMs, 60_000); advance(60_000);
  assert.equal(lockOnce().retryInMs, 120_000); advance(120_000);
  assert.equal(lockOnce().retryInMs, 240_000); advance(240_000);
  assert.equal(lockOnce().retryInMs, 480_000); advance(480_000);
  assert.equal(lockOnce().retryInMs, 900_000);
});

test('une connexion réussie remet le compteur à zéro', () => {
  const { g } = setup();
  for (let i = 0; i < 4; i++) g.fail('u:admin');
  g.success('u:admin');
  assert.equal(g.fail('u:admin').locked, false);
});

test('les clés sont indépendantes', () => {
  const { g } = setup();
  for (let i = 0; i < 5; i++) g.fail('u:admin');
  assert.equal(g.check('u:marie').locked, false);
});
