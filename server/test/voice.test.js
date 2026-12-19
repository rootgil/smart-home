// Assistant vocal : compréhension des phrases et ordres produits (sans serveur, sans micro).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repondre } from '../voice/assistant.js';

function nouveauCtx(extra = {}) {
  const ordres = [], alertes = [], sons = [];
  return {
    ordres, alertes, sons,
    diffuser: (piece, m) => sons.push({ piece, ...m }),
    pieceAppareil: 'salon',
    musiques: ['Afrobeat - Mix.mp3', 'Douce nuit.mp3'],
    codePorte: '1234',
    mesures: { temp: 27.5, hum: 61, bin: 85 },
    etat: { door: 'fermee', alarms: { fire: false, gas: false, intrusion: false } },
    session: {},
    envoyer: (o) => ordres.push(o),
    alerte: (m) => alertes.push(m),
    ...extra,
  };
}

const lampes = ['lamp_salon', 'lamp_cuisine', 'lamp_chambre', 'lamp_bureau', 'lamp_ext'];
const cas = [
  ['Allume la lumière du salon', [{ action: 'set', target: 'lamp_salon', value: true }]],
  ['éteins la lampe de la cuisine', [{ action: 'set', target: 'lamp_cuisine', value: false }]],
  ['Allume la lumière dans le bureau', [{ action: 'set', target: 'lamp_bureau', value: true }]],
  ['éteins toutes les lumières', lampes.map(target => ({ action: 'set', target, value: false }))],
  ['allume la lumière dehors', [{ action: 'set', target: 'lamp_ext', value: true }]],
  ['allume la lumière de la cour', [{ action: 'set', target: 'lamp_ext', value: true }]],
  ['allume le ventilateur', [{ action: 'set', target: 'fan', value: true }]],
  ['Éteins le ventilo', [{ action: 'set', target: 'fan', value: false }]],
  ["lance l'arrosage", [{ action: 'set', target: 'water_pump', value: true }]],
  ["arrête l'arrosage", [{ action: 'set', target: 'water_pump', value: false }]],
  ['ouvre le portail', [{ action: 'gate', value: 'open' }]],
  ['ferme le portail', [{ action: 'gate', value: 'close' }]],
  ['ferme la porte', [{ action: 'door', value: 'close' }]],
  ['ouvre la porte code 1 2 3 4', [{ action: 'door', value: 'open' }]],
  ['je pars', [{ action: 'scenario', value: 'away' }]],
  ['bonne nuit', [{ action: 'scenario', value: 'night' }]],
  ['je suis rentré', [{ action: 'scenario', value: 'home' }]],
  ["arrête l'alarme", [{ action: 'ack' }]],
  ['quelle est la température', []],
  ['la poubelle est pleine ?', []],
  ['la porte est-elle fermée ?', []],
  ['chante une chanson', []],
];

for (const [phrase, attendu] of cas) {
  test(`voix : « ${phrase} »`, () => {
    const ctx = nouveauCtx();
    repondre(phrase, ctx);
    assert.deepEqual(ctx.ordres, attendu);
  });
}

test('voix : la porte demande le code, puis l\'accepte', () => {
  const ctx = nouveauCtx();
  assert.match(repondre('ouvre la porte', ctx).phrase, /code/);
  assert.equal(ctx.ordres.length, 0);
  repondre('un deux trois quatre', ctx);
  assert.deepEqual(ctx.ordres, [{ action: 'door', value: 'open' }]);
});

test('voix : trois codes faux -> alerte et blocage 30 s, même avec le bon code', () => {
  let t = 1_000_000;
  const ctx = nouveauCtx({ maintenant: () => t });
  repondre('ouvre la porte', ctx);
  repondre('0 0 0 0', ctx); repondre('1 1 1 1', ctx);
  assert.match(repondre('2 2 2 2', ctx).phrase, /prévenu/);
  assert.equal(ctx.alertes.length, 1);
  assert.match(repondre('ouvre la porte code 1234', ctx).phrase, /trente secondes/);
  assert.equal(ctx.ordres.length, 0);
  t += 31_000;
  repondre('ouvre la porte code 1234', ctx);
  assert.deepEqual(ctx.ordres, [{ action: 'door', value: 'open' }]);
});

test('voix : sans code configuré, la porte ne s\'ouvre jamais', () => {
  const ctx = nouveauCtx({ codePorte: null });
  assert.match(repondre('ouvre la porte code 1234', ctx).phrase, /DOOR_CODE/);
  assert.equal(ctx.ordres.length, 0);
});

test('voix : mesures et état lus depuis la maison', () => {
  const ctx = nouveauCtx();
  assert.match(repondre('il fait combien ?', ctx).phrase, /27,5 degrés/);
  assert.match(repondre('niveau de la poubelle', ctx).phrase, /85 pour cent.*vider/);
  assert.match(repondre('la porte est-elle fermée ?', ctx).phrase, /fermée/);
  ctx.etat.alarms.gas = true;
  assert.match(repondre('bilan', ctx).phrase, /fumée ou gaz/);
});

const casSons = [
  ['mets de la pluie dans la chambre', [{ piece: 'chambre', type: 'jouer', son: 'pluie' }]],
  ['joue les vagues', [{ piece: 'salon', type: 'jouer', son: 'vagues' }]],                 // pièce de l'appareil
  ['lance une berceuse dans la chambre', [{ piece: 'chambre', type: 'jouer', son: 'berceuse' }]],
  ['mets la musique afrobeat dans la chambre', [{ piece: 'chambre', type: 'jouer', son: 'musique', fichiers: ['Afrobeat - Mix.mp3'] }]],
  ['arrête la musique dans la chambre', [{ piece: 'chambre', type: 'arreter' }]],
  ['stop', [{ piece: 'salon', type: 'arreter' }]],
  ['monte le son dans la chambre', [{ piece: 'chambre', type: 'volume', sens: 'plus' }]],
  ['baisse le son', [{ piece: 'salon', type: 'volume', sens: 'moins' }]],
  ['mets du bruit blanc partout', [{ piece: 'toutes', type: 'jouer', son: 'bruit_blanc' }]],
];
for (const [phrase, attendu] of casSons) {
  test(`sons : « ${phrase} »`, () => {
    const ctx = nouveauCtx();
    repondre(phrase, ctx);
    assert.deepEqual(ctx.sons, attendu);
    assert.equal(ctx.ordres.length, 0);   // un son n'envoie aucun ordre à l'ESP32
  });
}

test('sons : musique sans titre = tous les fichiers ; titre inconnu = rien ; sans fichier = berceuse', () => {
  let ctx = nouveauCtx();
  repondre('mets de la musique dans la chambre', ctx);
  assert.deepEqual([...ctx.sons[0].fichiers].sort(), ['Afrobeat - Mix.mp3', 'Douce nuit.mp3']);
  ctx = nouveauCtx();
  assert.match(repondre('mets la musique zouk', ctx).phrase, /ne trouve pas/);
  assert.equal(ctx.sons.length, 0);
  ctx = nouveauCtx({ musiques: [] });
  assert.match(repondre('mets de la musique', ctx).phrase, /berceuse/);
  assert.equal(ctx.sons[0].son, 'berceuse');
});
