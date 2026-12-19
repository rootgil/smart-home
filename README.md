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
│   ├── INTEGRATION.md        câblage du module Accès (v2) et passage à MOD_ACCES 1
│   ├── smarthome_esp32/      programme final de l'ESP32
│   │   ├── config.h          Wi-Fi, IP du serveur, identifiants MQTT, brochage, seuils
│   │   ├── acces.h           module Accès v2 (clavier, LCD, porte du salon, LED sur PCF8574)
│   │   └── smarthome_esp32.ino
│   └── test_composants/      test de chaque composant (menu série)
│       ├── config.h          copie du config.h principal
│       └── test_composants.ino
└── server/
    ├── server.js             broker MQTT + API + temps réel
    ├── db.js                 base SQLite (créée au premier démarrage)
    ├── simulator.js          fausse maison pour tester sans la maquette
    ├── voice/                assistant vocal : intents.js (comprendre), tools.js (agir), assistant.js, llm.js (OpenAI)
    ├── sons/                 vos musiques pour l'assistant (mp3, ogg, m4a, wav), à créer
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
| `DOOR_CODE` | code de la porte du salon (4 à 6 chiffres) : clavier + assistant vocal, module Accès |
| `OPENAI_TRANSCRIBE_MODEL` | modèle de la reconnaissance vocale par OpenAI (facultatif, `gpt-transcribe` par défaut) |
| `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_TIMEOUT_MS` | assistant vocal : OpenAI comprend les phrases que les règles ne comprennent pas (facultatif, 4 000 ms max par défaut) |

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
2. Installez les bibliothèques : PubSubClient, ArduinoJson (version 7), DHT sensor library + Adafruit Unified Sensor, MFRC522, ESP32Servo, WiFiManager (tzapu). Avec le module Accès (`MOD_ACCES 1`) : LiquidCrystal I2C (Frank de Brabander) en plus.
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

Module Accès (v2, `MOD_ACCES`) : clavier à code, écran LCD et serrure de la porte du salon, bouton du portail, LED déplacées sur un PCF8574. Laissé à `0`, le firmware fonctionne exactement comme avant. Câblage et passage à `1` : `firmware/INTEGRATION.md`.

Un module à `0` n'est pas lu (pas de fausse alarme sur une broche en l'air), n'envoie pas de mesure et apparaît **« Non installé »** dans l'application ; le serveur refuse ses commandes (erreur 409). `MOD_WIFI 0` fait tourner la maison seule, sans serveur.

## Page Pilotage (bêta)

Menu **Pilotage** de l'application :

- **Lampes** : une tuile par lampe (salon, cuisine, chambre, cour) et un interrupteur *Toutes les lampes* (route `POST /api/lamps`, relayée en 4 commandes `set`). Nécessite `MOD_ECLAIRAGE 1`. Une commande passe l'éclairage en mode manuel.
- **Poubelle** : bouton *Ouvrir* / *Fermer* du couvercle (commande `{ "action": "bin", "value": "open" | "close" }`), refermeture automatique après 10 s. Nécessite `MOD_COUVERCLE 1` ; servo sur G13 (`PIN_SERVO_BIN`), angles `BIN_LID_*` dans `config.h`. G13 est aussi la broche du portail : les deux modules ne peuvent pas être actifs ensemble sur G13.

## Kora, l'assistante vocale (« petit Alexa »)

L'assistante s'appelle **Kora**. On l'ouvre avec le **bouton micro rond** en bas à droite de l'application (ou l'onglet « Kora » du menu sur PC). C'est la même Kora, en petit ou en grand : changer de page ne coupe pas la musique, et une note sur le bouton micro signale qu'un son joue. Avec l'écoute continue, chaque phrase commence par « Kora » : « Kora, allume la lumière du salon ». La reconnaissance vocale écrit parfois « Cora », « Korah » ou « Corá » : c'est accepté, tout comme l'ancien mot « maison ». « Kora » seul répond « Oui ? », « comment tu t'appelles ? » donne son nom. Le nom se change dans `server/voice/assistant.js` (`NOM`) et le mot d'éveil dans `server/voice/intents.js` (`EVEIL`) et `public/js/voix.js`.

Adresse directe : **`/voix`** (ex. `http://IP_DE_L_ORDINATEUR:3000/voix`), qui ouvre l'onglet Kora de l'application, après connexion. On parle (ou on écrit), le serveur comprend la phrase (`server/voice/`), valide l'ordre comme ceux de l'application puis l'envoie à l'ESP32. Exemples : « allume la lumière du salon », « bonne nuit », « ouvre le portail », « quelle est la température ».

- Reconnaissance et voix : celles du navigateur (Google Chrome conseillé, Internet nécessaire). La reconnaissance peut passer par OpenAI, voir plus bas.
- Porte du salon (module Accès, `MOD_ACCES 1`) : « ouvre la porte », puis le code. Le code se règle dans `server/.env` : `DOOR_CODE=4821` (4 à 6 chiffres). Le même code est envoyé au clavier de la porte. Sans `DOOR_CODE`, la porte ne s'ouvre pas à la voix. Après 3 codes faux : alerte et 30 s de blocage. Le code prononcé n'est jamais écrit dans le journal.
- Ajouter une commande : un outil dans `server/voice/tools.js`, une règle dans `intents.js`, le lien dans `assistant.js`, une phrase dans `test/voice.test.js`, puis `npm test`.

### Plusieurs ordres et contexte

- **Plusieurs ordres par phrase** : « allume la lumière du salon et mets de la musique », « éteins la lumière du salon et de la cuisine ». Chaque ordre est vérifié séparément : si un module manque, les autres sont quand même exécutés.
- **Suite d'une question** : après « Dans quelle pièce ? », répondre « salon » suffit.
- **Contexte** (avec OpenAI seulement) : « éteins-la », « et dans la chambre ? ». Le serveur garde les 4 derniers échanges de chaque connexion en mémoire, et les oublie après 5 minutes ou au redémarrage.
- **Conversation gardée** : les 100 derniers échanges de chaque compte sont enregistrés dans la base du serveur. On les retrouve après un rechargement ou sur un autre appareil, et la corbeille de la page Kora les efface. Une phrase qui peut contenir le code de la porte n'est jamais enregistrée.

### Sons et musique

L'assistant fonctionne comme une enceinte connectée : **un seul appareil**, celui sur lequel Kora est ouverte (page `/voix` ou bouton micro de l'application). Les sons sont joués par cet appareil, il n'y a pas de pièce à choisir.

- « mets de la pluie », « joue les vagues », « lance une berceuse », « mets un réveil », « du bruit blanc » : ambiances générées par l'appareil lui-même, sans fichier ni Internet.
- « mets de la musique » : lit au hasard les fichiers déposés dans **`server/sons/`** (mp3, ogg, m4a, wav). « mets la musique Davido » lit tous les fichiers dont le nom contient « Davido » : nommez-les « Artiste - Titre.mp3 ». Ce dossier est ignoré par Git.
- « chanson suivante », « change de musique » : passe à la suite de la liste, puis au reste de la musique.
- Onglet **Musique** de la page Kora : toutes les chansons du serveur ; on en touche une pour la lancer. Dès qu'un son joue, le **lecteur** s'affiche (pause, précédente, suivante, position, volume). La voix et les boutons commandent le même lecteur.
- « arrête la musique », « stop », « monte le son », « baisse le son ».

Les pièces ne servent que pour les lumières, et seulement si la pièce est dite dans la phrase (« allume la lumière de la cuisine ») ; sinon l'assistant demande « Dans quelle pièce ? ». Un navigateur ne joue du son qu'après un premier geste : touchez une fois le bouton Parler. Gardez l'écran allumé.

### Rapidité

Chaque réponse affiche ses temps : « écoute » (reconnaissance de la parole) et « serveur » (aller-retour complet). Mesuré par les tests : le serveur répond en 2 ms en médiane (règles locales).

- La page attend que la reconnaissance valide la phrase (souvent 0,5 à 1 s). L'ancienne option « Réponse rapide » a été retirée : elle coupait les phrases à la première hésitation.
- Les phrases connues sont comprises sur le serveur, sans Internet. Seules les phrases inconnues partent chez OpenAI (1 à 2 s de plus, 4 s maximum : `OPENAI_TIMEOUT_MS`).
- Le temps restant vient surtout de la reconnaissance vocale de Chrome (envoyée chez Google) : un bon Wi-Fi compte plus que le PC.

### OpenAI (facultatif)

Sans clé, l'assistant comprend les phrases prévues par les règles (`intents.js`). Avec une clé, les phrases qu'il ne comprend pas (« il fait trop sombre ici ») sont envoyées à OpenAI, qui choisit le ou les outils à utiliser.

Dans `server/.env` (jamais publié, déjà exclu de Git) :

```ini
OPENAI_API_KEY=sk-...
# facultatif, modèle par défaut : gpt-6-luna
OPENAI_MODEL=gpt-6-luna
```

Puis redémarrer le serveur : la console affiche « phrases non comprises envoyées à OpenAI ».

- La clé reste sur le serveur : le téléphone et le navigateur n'appellent jamais OpenAI, ils appellent le serveur.
- Le modèle ne peut qu'appeler les outils de `tools.js`, avec des arguments vérifiés ; les ordres passent par les mêmes contrôles que l'application. La porte demande toujours le code.
- Pour la compréhension, seules les phrases non comprises, même en partie, partent chez OpenAI, avec les 4 derniers échanges (texte uniquement). Les phrases qui peuvent contenir le code de la porte ne partent pas et ne sont pas gardées dans le contexte.
- Sans Internet ou si OpenAI ne répond pas en 4 s, l'assistant répond « Je n'ai pas compris ».

#### Reconnaissance vocale par OpenAI

Dans l'application, **Réglages > Kora > Reconnaissance vocale par OpenAI** (administrateur, désactivée par défaut). Elle demande `OPENAI_API_KEY` et vaut pour toute la maison.

- Elle sert au bouton **Parler** : la page enregistre la voix jusqu'à 1,2 s de silence (15 s maximum), le serveur envoie le son à OpenAI (`POST /api/voice/audio`) et récupère le texte. Elle fonctionne aussi sur les navigateurs sans reconnaissance vocale, comme Firefox.
- L'**écoute continue** utilise toujours le navigateur : sinon tout ce qui se dit dans la pièce partirait chez OpenAI et serait facturé.
- Chaque phrase est payante, et le son envoyé peut contenir le code de la porte. Le serveur ne garde pas l'enregistrement.
- Modèle : `gpt-transcribe`, modifiable avec `OPENAI_TRANSCRIBE_MODEL`.

### Le téléphone comme micro et haut-parleur

Chaque téléphone qui ouvre la page `/voix` devient un assistant : il écoute avec son micro et répond avec son haut-parleur. Plusieurs téléphones peuvent être utilisés en même temps.

Le navigateur n'autorise le micro qu'en **HTTPS** (ou sur le PC du serveur lui-même). Deux façons :

1. **Propre (Android et iPhone)** : activer HTTPS, voir [SECURITY.md § 6.2](SECURITY.md) (mkcert), puis installer le certificat racine de mkcert sur chaque téléphone. Adresse : `https://IP_DE_L_ORDINATEUR:3000/voix`.
2. **Test rapide (Android, Chrome)** : ouvrir `chrome://flags`, chercher *Insecure origins treated as secure*, y mettre `http://IP_DE_L_ORDINATEUR:3000`, *Enabled*, puis *Relaunch*.

Sans micro, la page reste utilisable en écrivant la commande. L'écoute continue s'arrête quand l'écran du téléphone s'éteint. Sur iPhone, la dictée doit être activée (Réglages > Général > Clavier).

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
