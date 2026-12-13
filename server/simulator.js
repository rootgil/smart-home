// =====================================================================
//  SmartHome - simulateur : se comporte comme l'ESP32 et la maison
//  Permet de développer et tester l'application sans la maquette.
//  Lancer le serveur (npm start), puis dans un autre terminal :
//    npm run simulate
//  Touches : f = feu, g = gaz, m = mouvement, b = badge inconnu,
//            p = poubelle pleine, n = nuit/jour, q = quitter
// =====================================================================
import './security/loadEnv.js';   // server/.env (MQTT_URL...)
import mqtt from 'mqtt';
import readline from 'node:readline';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSecrets } from './security/secrets.js';

// Identifiants MQTT : lus dans secrets.json (créé par le serveur), aucun réglage à faire
const here = path.dirname(fileURLToPath(import.meta.url));
let secrets = { mqtt: { simulator: {} } };
if (!process.env.MQTT_USER || !process.env.MQTT_PASS) {
  try {
    secrets = loadSecrets(process.env.SECRETS_FILE || path.join(here, 'secrets.json'), process.env, { create: false });
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
const url = process.env.MQTT_URL || 'mqtt://localhost:1883';
const client = mqtt.connect(url, {
  clientId: 'smarthome-simulator',
  username: process.env.MQTT_USER || secrets.mqtt.simulator.username,
  password: process.env.MQTT_PASS || secrets.mqtt.simulator.password,
  will: { topic: 'smarthome/status', payload: 'offline', retain: true, qos: 1 },
});

let cfg = { tempOn: 28, tempOff: 26, lightDark: 30, gasLimit: 1800, binFull: 80,
            soilTarget: 60, soilDry: 40, badges: [] };

const env = { temp: 27, hum: 60, light: 70, gas: 400, soil: 45, bin: 30,
              flame: false, motion: false, night: false };

const st = {
  lamp_salon: false, lamp_cuisine: false, lamp_chambre: false, lamp_ext: false,
  fan: false, water_pump: false, fire_pump: false, gate: 'closed', bin_lid: 'closed',
  modes: { lights: 'auto', ext: 'auto', fan: 'auto', water: 'auto' },
  scenario: 'home', armed: false,
  alarms: { fire: false, gas: false, intrusion: false },
  // le simulateur joue une maison complète : tous les modules sont installés
  modules: { eclairage: true, climat: true, gaz: true, incendie: true, intrusion: true, portail: true, arrosage: true, poubelle: true, couvercle: true },
};

const pub = (topic, obj, retain = false) =>
  client.publish(topic, typeof obj === 'string' ? obj : JSON.stringify(obj), { retain, qos: 1 });
const event = (type, level, message, source = 'auto') => {
  console.log(`  -> ${level.toUpperCase()} ${message}`);
  pub('smarthome/event', { type, level, message, source });
};
const pushState = () => pub('smarthome/state', st, true);

let gateTimer = null;
function setGate(open, source) {
  if (st.alarms.fire && !open) return;
  const want = open ? 'open' : 'closed';
  if (st.gate !== want) {
    st.gate = want;
    event(open ? 'gate_open' : 'gate_close', 'info', open ? 'Portail ouvert' : 'Portail fermé', source);
  }
  clearTimeout(gateTimer);
  if (open) gateTimer = setTimeout(() => { setGate(false, 'auto'); pushState(); }, 10000);
}

let binTimer = null;
function setBinLid(open, source) {
  const want = open ? 'open' : 'closed';
  if (st.bin_lid !== want) {
    st.bin_lid = want;
    event(open ? 'bin_open' : 'bin_close', 'info', open ? 'Poubelle ouverte' : 'Poubelle fermée', source);
  }
  clearTimeout(binTimer);
  if (open) binTimer = setTimeout(() => { setBinLid(false, 'auto'); pushState(); }, 10000);
}

client.on('connect', () => {
  console.log(`Simulateur connecté à ${url}`);
  pub('smarthome/status', 'online', true);
  client.subscribe(['smarthome/cmd', 'smarthome/config']);
  pushState();
});

client.on('message', (topic, buf) => {
  const m = JSON.parse(buf.toString());
  if (topic === 'smarthome/config') {
    cfg = { ...cfg, ...m };
    console.log(`Réglages reçus (${cfg.badges.length} badge(s))`);
    return;
  }
  console.log('Ordre reçu :', m);
  switch (m.action) {
    case 'set':
      if (m.target === 'water_pump') { st.water_pump = m.value && !st.alarms.fire; break; }
      st[m.target] = m.value;
      if (m.target === 'buzzer') break;
      if (m.target === 'fan') st.modes.fan = 'manual';
      else if (m.target === 'lamp_ext') st.modes.ext = 'manual';
      else st.modes.lights = 'manual';
      break;
    case 'mode': st.modes[m.target] = m.value; break;
    case 'gate': setGate(m.value === 'open', 'app'); break;
    case 'bin': setBinLid(m.value === 'open', 'app'); break;
    case 'water': if (!st.alarms.fire) { st.water_pump = true; event('water_start', 'info', 'Arrosage lancé depuis l\'application', 'app'); } break;
    case 'ack':
      if (st.alarms.intrusion) { st.alarms.intrusion = false; event('intrusion_ack', 'info', `Alarme intrusion acquittée par ${m.by}`, 'app'); }
      break;
    case 'scenario':
      st.scenario = m.value;
      if (m.value === 'away' || m.value === 'night') {
        st.lamp_salon = st.lamp_cuisine = st.lamp_chambre = false;
        st.armed = true; setGate(false, 'app');
        if (m.value === 'night') st.lamp_ext = true;
      } else {
        st.armed = false; st.alarms.intrusion = false; st.lamp_salon = true;
      }
      event('scenario', 'info', `Scénario ${m.value} activé`, 'app');
      break;
  }
  pushState();
});

// Évolution lente de l'environnement + automatismes, toutes les secondes
let tick = 0;
setInterval(() => {
  tick++;
  env.temp += (Math.random() - 0.45) * 0.15 + (st.fan ? -0.1 : 0.02);
  env.hum = Math.min(95, Math.max(30, env.hum + (Math.random() - 0.5)));
  env.light = env.night ? 10 + Math.random() * 5 : 65 + Math.random() * 10;
  if (st.water_pump) env.soil = Math.min(100, env.soil + 2); else env.soil = Math.max(10, env.soil - 0.02);
  if (env.gas > 450) env.gas -= 40;
  let changed = false;
  const set = (k, v) => { if (st[k] !== v) { st[k] = v; changed = true; } };

  const dark = env.light < cfg.lightDark;
  if (!st.alarms.intrusion) {
    if (st.modes.lights === 'auto' && st.scenario === 'home') ['lamp_salon', 'lamp_cuisine', 'lamp_chambre'].forEach(k => set(k, dark));
    if (st.modes.ext === 'auto') set('lamp_ext', dark || st.scenario === 'night');
  }
  if (st.modes.fan === 'auto') {
    if (env.temp >= cfg.tempOn) set('fan', true);
    if (env.temp <= cfg.tempOff) set('fan', false);
  }
  if (st.water_pump && env.soil >= cfg.soilTarget) {
    set('water_pump', false); event('water_stop', 'info', 'Arrosage terminé : humidité visée atteinte');
  }
  if (!st.alarms.gas && env.gas > cfg.gasLimit) {
    st.alarms.gas = true; changed = true; event('gas', 'critical', `Fuite de gaz détectée (valeur ${Math.round(env.gas)})`);
  } else if (st.alarms.gas && env.gas < cfg.gasLimit * 0.85) {
    st.alarms.gas = false; changed = true; event('gas_end', 'info', 'Niveau de gaz revenu à la normale');
  }
  if (st.alarms.fire && !env.flame && tick % 15 === 0) {
    st.alarms.fire = false; st.fire_pump = false; changed = true; event('fire_end', 'info', 'Plus de flamme détectée');
  }
  if (changed) pushState();

  if (tick % 5 === 0) {
    pub('smarthome/telemetry', {
      temp: Math.round(env.temp * 10) / 10, hum: Math.round(env.hum), light: Math.round(env.light),
      gas: Math.round(env.gas), soil: Math.round(env.soil), bin: Math.round(env.bin),
      flame: env.flame, motion: env.motion, uptime: tick,
    });
    env.motion = false;
  }
}, 1000);

// Clavier : déclencher les situations de test
readline.emitKeypressEvents(process.stdin);
if (process.stdin.isTTY) process.stdin.setRawMode(true);
console.log('Touches : f feu · g gaz · m mouvement · b badge inconnu · a badge autorisé · p poubelle · n nuit/jour · q quitter');
process.stdin.on('keypress', (_, key) => {
  if (!key) return;
  if (key.name === 'q' || (key.ctrl && key.name === 'c')) {
    pub('smarthome/status', 'offline', true); setTimeout(() => process.exit(0), 300); return;
  }
  switch (key.name) {
    case 'f':
      env.flame = true; st.alarms.fire = true; st.fire_pump = true; st.water_pump = false;
      setGate(true, 'auto');
      event('fire', 'critical', 'Incendie détecté : pompe d\'extinction en marche');
      setTimeout(() => { env.flame = false; }, 8000);
      break;
    case 'g': env.gas = cfg.gasLimit + 300; break;
    case 'm':
      env.motion = true;
      if (st.armed && !st.alarms.intrusion) {
        st.alarms.intrusion = true;
        st.lamp_salon = st.lamp_cuisine = st.lamp_chambre = st.lamp_ext = true;
        event('intrusion', 'high', 'Mouvement détecté maison armée');
      } else console.log('  (mouvement ignoré : maison non armée)');
      break;
    case 'b': event('access_denied', 'info', 'Badge inconnu DE:AD:BE:EF', 'badge'); break;
    case 'a': {
      const uid = cfg.badges[0];
      if (!uid) { console.log('  (aucun badge autorisé : ajoutez-en un dans Réglages)'); break; }
      event('access_granted', 'info', `Accès accordé au badge ${uid}`, 'badge');
      setGate(true, 'badge');
      break;
    }
    case 'p':
      env.bin = 90; event('bin_full', 'info', 'Poubelle pleine (90 %)');
      setTimeout(() => { env.bin = 20; }, 30000);
      break;
    case 'n': env.night = !env.night; console.log(`  ${env.night ? 'Nuit' : 'Jour'}`); break;
  }
  pushState();
});
