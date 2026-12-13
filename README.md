# SmartHome : code source

Maison intelligente sur ESP32 : automatismes et sécurité sur la carte, serveur Node.js (broker MQTT, base SQLite, application web).
Le brochage, le câblage et l'architecture sont détaillés dans le dossier technique.

- **Sécurité du logiciel** (menaces, mesures, justifications, procédures) : [SECURITY.md](SECURITY.md)
- **Charte graphique** de l'application (couleurs, typographie, composants) : [docs/CHARTE.md](docs/CHARTE.md)

```text
SmartHome/
├── SECURITY.md               sécurité du logiciel
├── docs/CHARTE.md            identité visuelle
├── landing/                 site vitrine statique : index.html (services), demo.html (démonstration)
├── firmware/
│   ├── smarthome_esp32/      programme final de l'ESP32
│   │   ├── config.h          Wi-Fi, IP du serveur, identifiants MQTT, brochage, seuils
│   │   └── smarthome_esp32.ino
│   └── test_composants/      test de chaque composant (menu série)
│       ├── config.h          copie du config.h principal
│       └── test_composants.ino
└── server/
    ├── server.js             broker MQTT + API + temps réel
    ├── db.js                 base SQLite (créée au premier démarrage)
    ├── simulator.js          fausse maison pour tester sans la maquette
    ├── .env                  configuration locale : mot de passe admin... (jamais partagé)
    ├── .env.example          modèle commenté de .env
    ├── secrets.json          secrets générés au premier démarrage (jamais partagé)
    ├── security/             modules de sécurité (MQTT, mots de passe, sessions, en-têtes)
    ├── test/                 tests automatiques (npm test)
    └── public/               application web
        ├── index.html
        ├── css/app.css       charte « Circuit »
        └── js/               app.js, ui.js (fenêtres, notifications), charts.js, icons.js
```

## 1. Serveur et application (sur un ordinateur)

Il faut Node.js 18 ou plus récent (nodejs.org).

```bash
cd server
npm install
npm start
```

**Mot de passe administrateur** : il se règle dans `server/.env` (modèle commenté : `server/.env.example`) :

```ini
ADMIN_PASSWORD=Maison-Cyan-2026
```

On se connecte ensuite avec l'identifiant `admin` et ce mot de passe. Si le compte existe déjà, une **nouvelle** valeur de `.env` est appliquée une seule fois, au démarrage suivant. On peut donc changer le mot de passe admin soit dans l'application (Réglages > Mon compte, conservé aux redémarrages), soit en mettant une nouvelle valeur dans `.env` puis en redémarrant (utile si on l'a oublié). Elle doit respecter la politique (10 caractères minimum, pas un mot de passe courant, sans « admin ») ; sinon elle est ignorée et un message l'indique. Sans `.env`, la console affiche au premier démarrage un mot de passe provisoire de 16 caractères, à remplacer dès la première connexion.

Au premier démarrage, la console affiche aussi les deux lignes **`MQTT_USER` / `MQTT_PASS`** à recopier dans `firmware/smarthome_esp32/config.h` (voir § 3). Elles restent consultables dans `server/secrets.json` (clé `mqttDevicePassword`).

Ensuite :

- Application : <http://localhost:3000> sur l'ordinateur, ou `http://IP_DE_L_ORDINATEUR:3000` depuis un téléphone sur le même Wi-Fi. Sur téléphone, « Ajouter à l'écran d'accueil » l'installe comme une application.
- Broker MQTT : port 1883, **identifiant et mot de passe obligatoires**. Sous Windows, autorisez Node.js dans le pare-feu (réseau privé) quand la fenêtre le demande, sinon l'ESP32 ne pourra pas se connecter.
- HTTPS (optionnel) : déposez `key.pem` et `cert.pem` dans `server/certs/`, voir [SECURITY.md § 6.2](SECURITY.md). Sans certificat, tout fonctionne en HTTP.

Options, à mettre dans `server/.env` ou dans le terminal (le terminal est prioritaire) :

| Variable | Rôle |
| --- | --- |
| `PORT`, `MQTT_PORT` | ports HTTP (3000) et MQTT (1883) |
| `ADMIN_PASSWORD` | mot de passe du compte `admin` ; toute nouvelle valeur est appliquée une fois au démarrage |
| `ENV_FILE` | autre emplacement que `server/.env` |
| `SESSION_SECRET`, `MQTT_DEVICE_PASSWORD`, `MQTT_SIMULATOR_PASSWORD` | remplacent les valeurs de `secrets.json` |
| `SECRETS_FILE`, `DB_FILE` | emplacement du fichier de secrets et de la base |
| `TELEGRAM_TOKEN`, `TELEGRAM_CHAT_ID` | alertes sur Telegram |

Tests automatiques (sécurité MQTT, mots de passe, sessions, CSRF, force brute…) :

```bash
cd server
npm test
```

## 2. Tester sans la maquette

Serveur lancé, dans un second terminal :

```bash
cd server
npm run simulate
```

Le simulateur joue une maison complète (tous les modules installés). Touches du simulateur : `f` incendie, `g` gaz, `m` mouvement, `b` badge inconnu, `a` badge autorisé, `p` poubelle pleine, `n` nuit/jour, `q` quitter.
Pour tester l'intrusion : scénario Absent dans l'application, puis `m`.

Le simulateur lit ses identifiants MQTT dans `secrets.json`, créé par le serveur à son premier démarrage : aucun réglage à faire.
N'utilisez pas le simulateur et l'ESP32 en même temps.

## 3. ESP32

1. IDE Arduino : ajoutez le gestionnaire de cartes Espressif (Préférences, URL `https://espressif.github.io/arduino-esp32/package_esp32_index.json`), installez « esp32 », choisissez la carte « ESP32 Dev Module ».
2. Installez les bibliothèques : PubSubClient, ArduinoJson (version 7), DHT sensor library + Adafruit Unified Sensor, MFRC522, ESP32Servo, WiFiManager (tzapu).
3. Téléversez d'abord `test_composants` et validez chaque composant (moniteur série 115 200 bauds). Notez :
   - l'identifiant de chaque badge (menu 8), à ajouter dans Réglages > Badges ;
   - les valeurs brutes du capteur de sol à l'air et dans l'eau, à reporter dans `SOIL_RAW_DRY` et `SOIL_RAW_WET` ;
   - la valeur du MQ-2 au repos, pour régler le seuil gaz (laisser une bonne marge).
4. Wi-Fi et serveur, avec WiFiManager (`USE_WIFIMANAGER 1`, réglage par défaut) : rien à recompiler.
   - Au premier démarrage, l'ESP32 crée le Wi-Fi **SmartHome-Config** (mot de passe `WM_AP_PASS` dans `config.h`). Connectez un téléphone à ce Wi-Fi ; la page s'ouvre seule (sinon <http://192.168.4.1>).
   - *Configure WiFi* : choisissez le réseau (2,4 GHz uniquement) et son mot de passe, puis *Save*. Les champs IP et mot de passe MQTT restent vides : l'ESP32 **trouve le serveur tout seul** (découverte UDP, port 1885) et le mot de passe MQTT vient de `secrets.h` (même valeur que `MQTT_DEVICE_PASSWORD` dans `server/.env`, fichiers jamais publiés).
   - Ces réglages sont gardés dans la carte. Pour changer de réseau : maintenir **BOOT 5 s**, carte démarrée ; le portail se rouvre.
   - La maison continue de tourner (sécurité comprise) pendant la configuration.
   - Sans WiFiManager (`USE_WIFIMANAGER 0`) : renseignez `WIFI_SSID`, `WIFI_PASSWORD`, `MQTT_HOST` et `MQTT_PASS` dans `config.h`.
   - Si l'IDE affiche « Sketch too big » : *Outils > Partition Scheme > Huge APP (3MB No OTA)*.

   Si un relais reste collé au repos, passez `RELAY_ACTIVE_LOW` à `false`.
5. Téléversez `smarthome_esp32`. Le moniteur série doit afficher `[MQTT] connecté`, et l'application « En ligne ». S'il affiche `identifiants refusés`, vérifiez `MQTT_USER` / `MQTT_PASS` ; la console du serveur indique aussi la raison du refus.

Les deux `config.h` doivent rester identiques pour le brochage.

### Travail module par module

La maison se monte et se teste une fonction à la fois (ordre du fichier de suivi Excel : M2 → M9).

1. Câbler le module en suivant le guide de câblage.
2. Le valider seul avec `test_composants` : menus 1 à 17 pour chaque composant, puis **menus 21 à 28** pour la fonction complète (capteur + actionneur, sans Wi-Fi). Exemple : menu 21 = la LDR allume les 4 LED.
3. Dans `smarthome_esp32/config.h`, passer le module à `1` (`MOD_ECLAIRAGE`, `MOD_CLIMAT`, `MOD_GAZ`, `MOD_INCENDIE`, `MOD_INTRUSION`, `MOD_PORTAIL`, `MOD_ARROSAGE`, `MOD_POUBELLE`) et téléverser le programme final.
4. Vérifier dans le moniteur série (ligne `[TABLEAU]` toutes les 5 s) puis dans l'application.

Un module à `0` n'est pas lu (pas de fausse alarme sur une broche en l'air), n'envoie pas de mesure et apparaît **« Non installé »** dans l'application ; le serveur refuse ses commandes (erreur 409). `MOD_WIFI 0` fait tourner la maison seule, sans serveur.

## Page Pilotage (bêta)

Menu **Pilotage** de l'application :

- **Lampes** : une tuile par lampe (salon, cuisine, chambre, cour) et un interrupteur *Toutes les lampes* (route `POST /api/lamps`, relayée en 4 commandes `set`). Nécessite `MOD_ECLAIRAGE 1`. Une commande passe l'éclairage en mode manuel.
- **Poubelle** : bouton *Ouvrir* / *Fermer* du couvercle (commande `{ "action": "bin", "value": "open" | "close" }`), refermeture automatique après 10 s. Nécessite `MOD_COUVERCLE 1` ; servo sur G13 (`PIN_SERVO_BIN`), angles `BIN_LID_*` dans `config.h`. G13 est aussi la broche du portail : les deux modules ne peuvent pas être actifs ensemble sur G13.

## Sujets MQTT

| Sujet | Sens | Contenu |
| --- | --- | --- |
| `smarthome/telemetry` | ESP32 → serveur | mesures, toutes les 5 s |
| `smarthome/state` | ESP32 → serveur (conservé) | état des équipements, modes, alarmes |
| `smarthome/event` | ESP32 → serveur | alertes et actions |
| `smarthome/cmd` | serveur → ESP32 | ordres de l'application |
| `smarthome/config` | serveur → ESP32 (conservé) | seuils, heure d'arrosage, badges |
| `smarthome/status` | ESP32 → serveur | `online` / `offline` (testament) |

## Sécurité sans réseau

Incendie, gaz, intrusion et limites des pompes (arrosage 2 min, extinction par cycles de 30 s) sont décidés par l'ESP32. Si le serveur ou le Wi-Fi tombe, la maison continue de se protéger ; seule l'application ne reçoit plus rien.
