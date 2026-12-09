// =====================================================================
//  Secrets du serveur (secret de session, mots de passe MQTT)
//
//  Pourquoi : un secret écrit dans le code finit dans le dépôt et se
//  retrouve identique sur toutes les installations. Ici, chaque
//  installation génère ses propres valeurs aléatoires au premier
//  démarrage, dans server/secrets.json (exclu du dépôt). Sous Linux et
//  macOS le fichier est créé en mode 0600 (lisible par le seul
//  propriétaire) ; sous Windows, il hérite des droits du dossier de
//  l'utilisateur. Les variables d'environnement restent prioritaires.
// =====================================================================
import fs from 'node:fs';
import crypto from 'node:crypto';

const rand = bytes => crypto.randomBytes(bytes).toString('hex');
const GENERATORS = {
  sessionSecret: () => rand(32),
  mqttDevicePassword: () => rand(12),
  mqttSimulatorPassword: () => rand(12),
};

/**
 * Lit (ou crée) le fichier de secrets.
 * @param {string} file
 * @param {object} env  variables d'environnement (surcharges)
 * @param {{create?: boolean}} opts  create=false : ne jamais créer le fichier (simulateur)
 * @returns {{ sessionSecret: string,
 *             mqtt: { device: {username, password}, simulator: {username, password} },
 *             created: boolean }}
 */
export function loadSecrets(file, env = process.env, { create = true } = {}) {
  let stored = {};
  let created = false;
  if (fs.existsSync(file)) {
    try {
      stored = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!stored || typeof stored !== 'object') throw new Error('contenu inattendu');
    } catch (e) {
      // on ne l'écrase pas : cela changerait le mot de passe de l'ESP32 sans prévenir
      throw new Error(`secrets.json illisible (${e.message}). Corrigez-le, ou supprimez-le pour en générer un nouveau : ${file}`);
    }
  } else if (!create) {
    throw new Error(`secrets.json introuvable : démarrez d'abord le serveur (npm start), il le créera. (${file})`);
  } else {
    created = true;
  }

  // Complète les clés absentes (fichier ancien ou modifié à la main) : jamais de secret vide
  let changed = created;
  for (const [key, gen] of Object.entries(GENERATORS)) {
    if (typeof stored[key] !== 'string' || stored[key].length < 16) { stored[key] = gen(); changed = true; }
  }
  if (changed && create) fs.writeFileSync(file, JSON.stringify(stored, null, 2) + '\n', { mode: 0o600 });

  return {
    sessionSecret: env.SESSION_SECRET || stored.sessionSecret,
    mqtt: {
      device: { username: 'esp32', password: env.MQTT_DEVICE_PASSWORD || stored.mqttDevicePassword },
      simulator: { username: 'simulator', password: env.MQTT_SIMULATOR_PASSWORD || stored.mqttSimulatorPassword },
    },
    created,
  };
}
