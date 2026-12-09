import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPassword, hashPassword, verifyPassword, MIN_LENGTH } from '../security/passwords.js';

test('longueur minimale de 10 caractères', () => {
  assert.equal(MIN_LENGTH, 10);
  assert.match(checkPassword('abc'), /10 caractères/);
  assert.match(checkPassword('Abcdefgh1'), /10 caractères/);
});

test('refuse les mots de passe courants', () => {
  for (const p of ['motdepasse', 'azertyuiop', '1234567890', 'PASSWORD123', 'Motdepasse1']) {
    assert.match(checkPassword(p) ?? '', /trop courant/, p);
  }
});

test('refuse un mot de passe qui contient l\'identifiant', () => {
  assert.match(checkPassword('marie-2026-maison', 'marie') ?? '', /identifiant/);
});

test('refuse un mot de passe fait d\'un seul caractère répété', () => {
  assert.match(checkPassword('aaaaaaaaaaaa') ?? '', /trop courant/);
});

test('accepte un mot de passe correct', () => {
  assert.equal(checkPassword('Vert-Cyan-2026', 'admin'), null);
});

test('hash bcrypt de coût 12, vérifiable', () => {
  const h = hashPassword('Vert-Cyan-2026');
  assert.match(h, /^\$2[aby]\$12\$/);
  assert.equal(verifyPassword('Vert-Cyan-2026', h), true);
  assert.equal(verifyPassword('autre-chose-42', h), false);
});

test('verifyPassword accepte les anciens hash de coût 10', async () => {
  const bcrypt = (await import('bcryptjs')).default;
  assert.equal(verifyPassword('ancien1', bcrypt.hashSync('ancien1', 10)), true);
});
