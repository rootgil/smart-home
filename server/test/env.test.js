import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseEnv, loadEnvFile } from '../security/env.js';

test('parseEnv : clés, commentaires, guillemets, espaces', () => {
  const out = parseEnv([
    '# commentaire',
    '',
    'ADMIN_PASSWORD=Maison-Cyan-2026',
    '  PORT = 3001  ',
    'QUOTED="a # pas un commentaire"',
    "SINGLE='x=y'",
    'export TELEGRAM_CHAT_ID=42',
    'INLINE=valeur # commentaire',
    'ligne invalide',
  ].join('\r\n'));
  assert.deepEqual(out, {
    ADMIN_PASSWORD: 'Maison-Cyan-2026', PORT: '3001', QUOTED: 'a # pas un commentaire',
    SINGLE: 'x=y', TELEGRAM_CHAT_ID: '42', INLINE: 'valeur',
  });
});

test('loadEnvFile : ne remplace pas une variable déjà définie', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-env-')), '.env');
  fs.writeFileSync(file, 'A=fichier\nB=fichier\n');
  const env = { A: 'shell' };
  assert.equal(loadEnvFile(file, env), true);
  assert.deepEqual(env, { A: 'shell', B: 'fichier' });
});

test('loadEnvFile : fichier absent → rien, pas d\'erreur', () => {
  const env = {};
  assert.equal(loadEnvFile(path.join(os.tmpdir(), 'absent-' + Date.now(), '.env'), env), false);
  assert.deepEqual(env, {});
});
