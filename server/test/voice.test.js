// Assistant vocal : compréhension des phrases et ordres produits (sans serveur, sans micro).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repondre, planifier } from '../voice/assistant.js';

function nouveauCtx(extra = {}) {
  const ordres = [], alertes = [], sons = [];
  return {
    ordres, alertes, sons,
    diffuser: (m) => sons.push(m),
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
  // un seul appareil (comme une enceinte connectée) : le son est toujours joué par l'assistant
  ['mets de la pluie', [{ type: 'jouer', son: 'pluie' }]],
  ['joue les vagues', [{ type: 'jouer', son: 'vagues' }]],
  ['lance une berceuse dans la chambre', [{ type: 'jouer', son: 'berceuse' }]],      // la pièce dite ne change rien
  ['mets la musique afrobeat', [{ type: 'jouer', son: 'musique', fichiers: ['Afrobeat - Mix.mp3'] }]],
  ['arrête la musique', [{ type: 'arreter' }]],
  ['stop', [{ type: 'arreter' }]],
  ['monte le son', [{ type: 'volume', sens: 'plus' }]],
  ['baisse le son', [{ type: 'volume', sens: 'moins' }]],
  ['mets du bruit blanc', [{ type: 'jouer', son: 'bruit_blanc' }]],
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

test('nom « Kora » : mot d\'éveil retiré (variantes de la reconnaissance), « maison » accepté, nom donné', () => {
  for (const phrase of ['Kora, allume la lumière du salon', 'Cora allume la lumière du salon', 'corá, allume la lumière du salon',
    'ok Kora allume la lumière du salon', 'Korah allume la lumière du salon', 'Maison, allume la lumière du salon']) {
    const ctx = nouveauCtx();
    const r = repondre(phrase, ctx);
    assert.equal(r.outil, 'allumer_lumiere', phrase);
    assert.deepEqual(r.args, { piece: 'salon', on: true }, phrase);
  }
  assert.match(repondre('Kora', nouveauCtx()).phrase, /écoute/);
  assert.match(repondre('comment tu t\'appelles ?', nouveauCtx()).phrase, /Kora/);
  assert.match(repondre('Kora, aide', nouveauCtx()).phrase, /^Je suis Kora/);
  // « maison » au milieu d'une phrase n'est pas un mot d'éveil
  assert.equal(repondre('bonjour la maison', nouveauCtx()).intent, 'scenario');
});

// --- plusieurs ordres dans une phrase, et suite d'une question ---
const set = (target, value) => ({ action: 'set', target, value });
const multiples = [
  ['allume la lumière du salon et mets de la musique', [set('lamp_salon', true)], 1],
  ['Kora, allume la lumière du salon, puis lance l\'arrosage.', [set('lamp_salon', true), set('water_pump', true)], 0],
  ['éteins la lumière du salon et de la cuisine', [set('lamp_salon', false), set('lamp_cuisine', false)], 0],
  ['éteins la lumière du salon et allume la chambre', [set('lamp_salon', false), set('lamp_chambre', true)], 0],
  ['Allume le ventilateur, s\'il te plaît.', [set('fan', true)], 0],
  ['Ouvre la porte, 1234.', [{ action: 'door', value: 'open' }], 0],
  ['ouvre la porte, code 1 2 3 4, et allume la lumière du salon', [{ action: 'door', value: 'open' }, set('lamp_salon', true)], 0],
];
for (const [phrase, ordres, sons] of multiples) {
  test(`plusieurs ordres : « ${phrase} »`, () => {
    const ctx = nouveauCtx();
    repondre(phrase, ctx);
    assert.deepEqual(ctx.ordres, ordres);
    assert.equal(ctx.sons.length, sons);
  });
}

test('plusieurs ordres : la question est posée en dernier et garde son attente', () => {
  const ctx = nouveauCtx();
  assert.match(repondre('ouvre la porte et allume la lumière du salon', ctx).phrase, /^J'allume.*code de la porte \?$/);
  repondre('1234', ctx);
  assert.deepEqual(ctx.ordres.at(-1), { action: 'door', value: 'open' });
});

test('plusieurs ordres : la partie non comprise est annoncée, le reste est fait', () => {
  const ctx = nouveauCtx();
  assert.match(repondre('allume le ventilateur et danse la samba', ctx).phrase, /Ventilateur allumé\..*pas compris « danse la samba »/);
  assert.equal(ctx.ordres.length, 1);
});

test('suite de « Dans quelle pièce ? » : la pièce seule suffit, une seule fois', () => {
  const ctx = nouveauCtx();
  assert.match(repondre('éteins la lumière', ctx).phrase, /quelle pièce/);
  repondre('la cuisine et la chambre', ctx);
  assert.deepEqual(ctx.ordres, [set('lamp_cuisine', false), set('lamp_chambre', false)]);
  assert.match(repondre('salon', ctx).phrase, /pas compris/);
});

test('code de la porte : toute phrase qui peut en contenir un est marquée sensible', () => {
  const sensible = (phrase, attente = null) => planifier(phrase, nouveauCtx({ session: { attente } })).sensible;
  for (const p of ['ouvre la porte code 1 2 3 4', '4821', 'quatre huit deux un', 'ouvre la porte vingt-deux trente-quatre', 'il fait sombre et 4821'])
    assert.equal(sensible(p), true, p);
  assert.equal(sensible('euh quarante-huit', 'porte_ouvrir'), true);
  for (const p of ['il fait trop sombre ici', 'ouvre la porte', 'mets une berceuse et une lampe']) assert.equal(sensible(p), false, p);
});

test('« Kora, Kora » : un simple appel, pas d\'erreur', () => {
  assert.match(repondre('Kora, Kora !', nouveauCtx()).phrase, /^Oui \?/);
});

const disques = ['Didi B, Davido - PARTY.mp3', 'Davido - Fall.mp3', 'Fally Ipupa - Amore.mp3', 'Le Grand Départ.mp3'];
test('artiste : toutes ses chansons, et seulement les siennes', () => {
  for (const phrase of ['mets la musique Davido', 'mets les chansons de Davido', 'joue toutes les musiques de davido']) {
    const ctx = nouveauCtx({ musiques: disques });
    assert.match(repondre(phrase, ctx).phrase, /^Je mets 2 chansons : davido\.$/, phrase);
    assert.deepEqual(ctx.sons[0].fichiers.sort(), ['Davido - Fall.mp3', 'Didi B, Davido - PARTY.mp3'], phrase);
  }
  // une seule chanson : son nom est annoncé ; « art » ne trouve ni « PARTY » ni « Départ »
  const ctx = nouveauCtx({ musiques: disques });
  assert.equal(repondre('mets la chanson party', ctx).phrase, 'Je mets didi b davido party.');
  assert.match(repondre('mets la musique art', ctx).phrase, /ne trouve pas/);
});

test('chanson suivante : demandée à la page, avec de quoi continuer quand la liste est finie', () => {
  for (const phrase of ['chanson suivante', 'passe à la chanson suivante', 'mets la musique suivante', 'suivante', 'change de musique', 'Kora, la prochaine chanson']) {
    const ctx = nouveauCtx({ musiques: disques });
    assert.equal(repondre(phrase, ctx).outil, 'chanson_suivante', phrase);
    assert.equal(ctx.sons.length, 1);
    assert.equal(ctx.sons[0].type, 'suivant');
    assert.deepEqual([...ctx.sons[0].fichiers].sort(), [...disques].sort());
  }
  const vide = nouveauCtx({ musiques: [] });
  assert.match(repondre('chanson suivante', vide).phrase, /pas encore de musique/);
  assert.equal(vide.sons.length, 0);
});
