// =====================================================================
//  Sécurité du broker MQTT
//
//  Menace : sans authentification, n'importe quel appareil du Wi-Fi peut
//  publier sur smarthome/cmd (ouvrir le portail, désarmer l'alarme) ou
//  se faire passer pour la maison (fausses mesures, fausse alarme).
//
//  Mesures :
//  1. Authentification : identifiant + mot de passe obligatoires
//     (comptes « esp32 » et « simulator », secrets générés par
//     security/secrets.js). Comparaison en temps constant.
//  2. Droits par compte (ACL), principe du moindre privilège :
//     un appareil publie ses mesures/états/événements et ne reçoit que
//     les commandes et la configuration. Seul le serveur (publication
//     interne, sans client réseau) peut publier une commande.
//  3. Taille de message limitée et valeurs reçues validées.
// =====================================================================
import crypto from 'node:crypto';

export const MAX_PAYLOAD = 4096;

const DEVICE_ACL = {
  publish: new Set(['smarthome/telemetry', 'smarthome/state', 'smarthome/event', 'smarthome/status']),
  subscribe: new Set(['smarthome/cmd', 'smarthome/config']),
};

// Comparaison en temps constant : on compare des empreintes de même longueur
const digest = s => crypto.createHash('sha256').update(String(s)).digest();
const sameSecret = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

function authError() {
  const err = new Error('Bad username or password');
  err.returnCode = 4;
  return err;
}

export function setupMqttSecurity(broker, secrets, log = console.warn) {
  const accounts = [secrets.mqtt.device, secrets.mqtt.simulator];

  broker.authenticate = (client, username, password, callback) => {
    if (!username || !password) {
      log(`[MQTT] connexion refusée (${client?.id}) : identifiants MQTT manquants. ` +
          'Renseignez MQTT_USER / MQTT_PASS dans config.h (voir la console au premier démarrage).');
      return callback(authError(), false);
    }
    // on teste tous les comptes, sans s'arrêter au premier, pour un temps constant
    let match = null;
    for (const acc of accounts) {
      const ok = sameSecret(username, acc.username) & sameSecret(password.toString(), acc.password);
      if (ok) match = acc;
    }
    if (!match) {
      log(`[MQTT] connexion refusée (${client?.id}) : identifiant ou mot de passe incorrect pour « ${username} »`);
      return callback(authError(), false);
    }
    client.shUser = match.username;
    callback(null, true);
  };

  broker.authorizePublish = (client, packet, callback) => {
    if (!client) return callback(null);                 // publication interne du serveur
    if (!client.shUser) return callback(new Error('client non authentifié'));
    if (!DEVICE_ACL.publish.has(packet.topic)) {
      log(`[MQTT] publication refusée : ${client.shUser} → ${packet.topic}`);
      return callback(new Error('publication non autorisée'));
    }
    if ((packet.payload?.length ?? 0) > MAX_PAYLOAD) {
      log(`[MQTT] message trop gros refusé (${packet.payload.length} octets) sur ${packet.topic}`);
      return callback(new Error('message trop gros'));
    }
    callback(null);
  };

  broker.authorizeSubscribe = (client, sub, callback) => {
    if (client?.shUser && DEVICE_ACL.subscribe.has(sub.topic)) return callback(null, sub);
    log(`[MQTT] abonnement refusé : ${client?.shUser ?? client?.id} → ${sub.topic}`);
    callback(null, null);                               // abonnement rejeté (SUBACK 0x80)
  };
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Ne garde que les mesures attendues, et seulement si ce sont des nombres finis. */
export function sanitizeTelemetry(m) {
  const o = m && typeof m === 'object' ? m : {};
  return {
    temp: num(o.temp), hum: num(o.hum), light: num(o.light),
    gas: num(o.gas), soil: num(o.soil), bin: num(o.bin),
    lightDigital: o.lightDigital === 1 ? 1 : null,   // module lumière tout ou rien
  };
}
