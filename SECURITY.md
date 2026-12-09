# Sécurité du logiciel SmartHome

Ce document décrit comment l'application (serveur Node.js, broker MQTT, interface web) est protégée, **pourquoi** chaque mesure a été choisie et **où** elle se trouve dans le code. Il complète la sécurité physique de la maison (détection incendie, gaz, intrusion), qui reste décidée par l'ESP32 même sans réseau (voir le README).

État vérifié le 2026-12-09 : `npm test` → 60 tests réussis ; `npm audit --omit=dev` → 0 vulnérabilité connue.

---

## 1. Périmètre et hypothèses

| Élément | Rôle |
| --- | --- |
| Serveur Node.js (`server/server.js`) | API web, temps réel (Socket.IO), base SQLite |
| Broker MQTT intégré (Aedes, port 1883) | relais entre le serveur et l'ESP32 |
| Application web (`server/public/`) | pilotage depuis un ordinateur ou un téléphone |
| ESP32 (`firmware/`) | capteurs, actionneurs, automatismes de sécurité |

Hypothèses de fonctionnement :

- l'ensemble tourne sur le **Wi-Fi local** de la maison, sans exposition à Internet ;
- l'ordinateur qui héberge le serveur est de confiance (pas de logiciel malveillant dessus) ;
- les seules sorties vers Internet sont, en option, les notifications Telegram.

## 2. Ce qu'on protège (actifs)

1. **Les commandes physiques** : ouverture du portail, désarmement de l'alarme, pompes, éclairage.
2. **Les comptes** et leurs mots de passe.
3. **La configuration** : seuils d'alarme, badges RFID autorisés.
4. **L'intégrité des données** : mesures, alertes, journal des actions.
5. **La disponibilité des alertes** : une alarme doit toujours être affichée et notifiée.

## 3. Contre qui (attaquants considérés)

| Attaquant | Exemple | Pris en compte |
| --- | --- | --- |
| Invité ou voisin connecté au Wi-Fi | envoie un message MQTT pour ouvrir le portail | **Oui** |
| Personne qui devine des mots de passe | script qui essaie des milliers de combinaisons | **Oui** |
| Site web piégé visité par un utilisateur connecté | page qui envoie une requête cachée à l'application (CSRF) | **Oui** |
| Donnée piégée affichée dans l'application | nom de badge contenant du code JavaScript (XSS) | **Oui** |
| Membre de la famille sans droits d'administration | tente de créer un compte ou de changer les seuils | **Oui** |
| Attaquant sur Internet | — | Hors périmètre (aucun port exposé) |
| Accès physique à la carte ou à l'ordinateur | — | Hors périmètre (voir risques résiduels) |

---

## 4. Mesures, justification et emplacement

### 4.1 Broker MQTT : authentification et droits

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| Un appareil du Wi-Fi publie sur `smarthome/cmd` (ouvrir le portail, désarmer) | **Identifiant + mot de passe obligatoires** ; connexion anonyme refusée (code MQTT 4) | Sans cela, MQTT accepte n'importe quel client : c'était la faille la plus grave de la version précédente | `server/security/mqttAuth.js` → `setupMqttSecurity` (`authenticate`) |
| Un compte appareil volé sert à envoyer des commandes | **Droits par compte (ACL), moindre privilège** : `esp32` et `simulator` publient seulement `telemetry/state/event/status` et ne s'abonnent qu'à `cmd/config`. Seul le serveur (publication interne) émet des commandes | Même avec le mot de passe de la carte, impossible de commander la maison ou d'espionner d'autres sujets (`#` refusé) | `mqttAuth.js` → `authorizePublish`, `authorizeSubscribe` |
| Mot de passe deviné en mesurant le temps de réponse | Comparaison **en temps constant** (empreintes SHA-256 + `crypto.timingSafeEqual`) ; tous les comptes testés à chaque fois | Une comparaison classique s'arrête au premier caractère faux, ce qui laisse fuiter de l'information | `mqttAuth.js` → `sameSecret` |
| Message géant ou valeurs absurdes (`"temp": "abc"`) | **Publications autorisées limitées à 4 096 octets** (contrôle fait après authentification) ; mesures conservées seulement si ce sont des **nombres finis** ; types et longueurs des événements bornés | Empêche de remplir la base ou de casser l'affichage avec des données invalides. La saturation mémoire *avant* authentification reste un risque résiduel (§ 5) | `mqttAuth.js` → `MAX_PAYLOAD`, `sanitizeTelemetry` ; `server.js` → `onState`, `onEvent` |

Tests : `server/test/mqttAuth.test.js` (9 cas) et `server/test/server.test.js` (« MQTT : connexion anonyme refusée… »).

### 4.2 Comptes et mots de passe

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| Mot de passe trop simple | **10 caractères minimum**, refus des mots de passe les plus courants (même suivis de chiffres : `Motdepasse1`), refus d'un mot de passe contenant l'identifiant. S'applique à toute création et à tout changement. Un `ADMIN_PASSWORD` qui ne respecte pas la règle est accepté au démarrage mais **devra être changé** à la première connexion. Les comptes créés avant cette version gardent leur mot de passe jusqu'à leur prochain changement | Recommandations ANSSI et NIST SP 800-63B : la longueur et l'absence des listes de fuites comptent plus que des règles de complexité | `server/security/passwords.js` → `checkPassword` |
| Base de données volée | Hash **bcrypt, coût 12** (salé, volontairement lent) | Chaque essai coûte environ 250 ms : casser un bon mot de passe devient irréaliste. Les anciens hash (coût 10) restent valables | `passwords.js` → `hashPassword`, `verifyPassword` |
| Mot de passe administrateur par défaut | Mot de passe **aléatoire de 16 caractères** au premier démarrage, **à changer obligatoirement** à la première connexion. Tant qu'il n'est pas changé, toute l'API répond 403 | Un mot de passe par défaut connu est la première chose testée par un attaquant | `server/db.js` (création du compte), `server.js` → `needLogin` (`must_change`) |
| Réinitialisation par un administrateur | Le titulaire doit choisir un nouveau mot de passe à sa prochaine connexion ; ses sessions ouvertes sont fermées | L'administrateur ne connaît pas durablement le mot de passe d'un autre membre | `server.js` → `PUT /api/users/:id/password` |
| Session volée qui sert à changer le mot de passe | Changer **son propre** mot de passe exige l'**ancien** ; les autres appareils sont déconnectés | Empêche quelqu'un qui trouve un téléphone déverrouillé de s'approprier le compte | `server.js` → `PUT /api/me/password` |
| Droits insuffisants contournés | Rôles `admin` / `family` vérifiés **côté serveur** à chaque requête, et relus en base (un compte supprimé ou rétrogradé perd l'accès immédiatement) | Masquer un bouton dans l'interface ne protège rien : seul le serveur fait foi | `server.js` → `needLogin`, `needAdmin` |

Tests : `server/test/passwords.test.js`, `server/test/db.test.js`, `server/test/server.test.js` (« réinitialisation par l'admin… », « changer son mot de passe exige l'ancien », « création de compte… »).

### 4.3 Connexion : force brute

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| Script qui essaie des milliers de mots de passe | Après **5 échecs**, verrouillage de **1 min**, puis 2, 4, 8 min… plafonné à **15 min**. Compteurs par **couple (identifiant, machine)** et par **machine** : l'attaquant se bloque lui-même, mais ne peut pas verrouiller le compte d'un autre utilisateur qui se connecte depuis son propre appareil | Un utilisateur qui se trompe n'est gêné qu'une minute ; un robot tombe à quelques essais par heure. Un attaquant qui changerait d'adresse à chaque série reste freiné par bcrypt (coût 12) et par la politique de mots de passe | `server/security/loginGuard.js` → `createLoginGuard` ; `server.js` → `POST /api/login` |
| Savoir si un identifiant existe | **Message d'erreur identique** et **temps de réponse identique** (vérification contre un faux hash si le compte n'existe pas) | Ne pas aider l'attaquant à trouver les comptes valides | `server.js` → `DUMMY_HASH` |
| Attaque discrète | Chaque échec est **journalisé** ; chaque verrouillage crée une **alerte** (et une notification Telegram si configurée) | L'administrateur voit qu'on essaie d'entrer | `server.js` → `audit`, `raiseAlert('auth_lock')` |

Réponse au verrouillage : HTTP 429 avec en-tête `Retry-After` ; l'interface affiche un compte à rebours.
Tests : `server/test/loginGuard.test.js` (6 cas), `server/test/server.test.js` (« force brute… »).

### 4.4 Sessions

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| Vol du cookie par un script | Cookie **`HttpOnly`** (illisible en JavaScript) | Même en cas de faille XSS, le cookie de session ne peut pas être lu | `server.js` → `sessionMiddleware` |
| Envoi du cookie depuis un autre site | Cookie **`SameSite=Strict`** | Le navigateur n'envoie jamais le cookie sur une requête venue d'un autre site | idem |
| Interception en HTTPS | Cookie **`Secure`** dès que HTTPS est actif | Le cookie ne circule jamais en clair quand le chiffrement est disponible | idem |
| Fixation de session | **Nouvelle session** créée à chaque connexion (`regenerate`) | Un identifiant de session imposé avant la connexion devient inutile | `server.js` → `POST /api/login` |
| Session oubliée ouverte | Expiration après **12 h d'inactivité** (renouvelée à chaque requête) | Compromis entre confort sur le téléphone familial et limitation du risque | idem (`maxAge`, `rolling`) |
| Déconnexion sans effet / session révoquée encore active | Sessions stockées en **SQLite**, détruites à la déconnexion, au changement de mot de passe et à la suppression du compte ; les connexions temps réel associées sont **coupées** | Le magasin en mémoire précédent perdait tout au redémarrage et ne permettait aucune révocation | `server/security/http.js` → `SqliteSessionStore` ; `server.js` → `kickSession` |
| Secret de session prévisible ou changeant | Secret **aléatoire de 256 bits**, généré une fois et conservé | Les sessions restent valides après un redémarrage, et le secret n'est pas dans le code | `server/security/secrets.js` → `loadSecrets` |

Tests : `server/test/http.test.js` (magasin de sessions), `server/test/server.test.js` (« connexion : cookie HttpOnly + SameSite=Strict… », « session conservée après redémarrage du serveur »).

### 4.5 Web : CSRF, XSS et en-têtes

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| **CSRF** : une page piégée fait agir le navigateur connecté | Toute requête qui modifie (POST, PUT, PATCH, DELETE) doit venir de **la même origine** (en-tête `Origin`, à défaut `Referer`, comparé à l'hôte appelé), sinon **403** ; un corps non JSON est refusé (**415**) | Complète `SameSite=Strict`. La comparaison avec l'hôte réel accepte `localhost` comme l'IP locale (téléphone). Une requête **sans** `Origin` ni `Referer` est acceptée : les navigateurs envoient toujours `Origin` sur ces requêtes, donc seul un client hors navigateur (curl, tests) peut l'omettre, et il n'a pas le cookie de l'utilisateur | `http.js` → `sameOrigin`, `requireSameOrigin` |
| Temps réel écouté depuis un autre site | Même contrôle d'origine sur Socket.IO ; connexion réservée aux sessions valides | Une page externe ne peut pas recevoir l'état de la maison | `server.js` → `allowRequest`, `io.use` |
| **XSS** : donnée piégée exécutée dans la page | **Politique de sécurité du contenu (CSP)** stricte : `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `connect-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`. Aucun script ni style en ligne dans la page | Même si une donnée malveillante était insérée, le navigateur refuserait de l'exécuter | `http.js` → `securityHeaders` |
| XSS (défense en profondeur) | Toute donnée insérée dans le HTML passe par **`esc()`** ; sinon `textContent` | Deux barrières indépendantes valent mieux qu'une | `server/public/js/ui.js` → `esc` |
| Clickjacking (application affichée dans un cadre piégé) | `frame-ancestors 'none'` + `X-Frame-Options` | Empêche de faire cliquer l'utilisateur à son insu | `securityHeaders` (helmet) |
| Fuite d'informations | `X-Powered-By` supprimé, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, erreurs renvoyées sans détail interne | Ne pas révéler la technologie ni des traces d'erreur | `server.js` (gestionnaire d'erreurs), helmet |
| Requête géante | Corps limité à **10 Ko** (HTTP) et **10 Ko** (Socket.IO) | Évite d'épuiser la mémoire du serveur | `server.js` → `express.json({ limit })`, `maxHttpBufferSize` |
| Paramètre inattendu | Chaque entrée est **validée** (listes blanches de commandes, scénarios, statuts ; bornes des réglages ; format des badges `A1:B2:C3:D4` ; identifiants ; dates de l'historique). La commande relayée à l'ESP32 est **reconstruite** avec les seuls champs utiles à son action. Requêtes SQL **préparées** uniquement | Une commande inconnue ou un champ en trop ne peut jamais atteindre la carte ; pas d'injection SQL possible | `server.js` → `buildCommand`, `SETTING_LIMITS`, `UID_RE`, `range` ; `db.js` |

Tout est servi localement (polices, icônes, Chart.js) : la CSP stricte ne gêne pas le développement et l'application marche sans Internet.
Tests : `server/test/http.test.js`, `server/test/server.test.js` (« en-têtes de sécurité présents », « requête d'une autre origine refusée »).

### 4.6 Secrets et configuration

| Menace | Mesure | Justification | Code |
| --- | --- | --- | --- |
| Secret écrit dans le code et publié avec lui | Secrets générés **au premier démarrage** dans `server/secrets.json`, fichier **exclu du dépôt** (`.gitignore`). Sous Linux/macOS, créé en mode `0600` (lisible par le seul propriétaire) ; sous Windows, il hérite des droits du dossier de l'utilisateur. Un fichier abîmé n'est jamais écrasé en silence : le serveur refuse de démarrer et explique quoi faire | Chaque installation a ses propres valeurs ; rien de sensible dans le code source | `secrets.js` |
| Besoin de gérer les secrets à part | Variables d'environnement prioritaires : `SESSION_SECRET`, `MQTT_DEVICE_PASSWORD`, `MQTT_SIMULATOR_PASSWORD`, `ADMIN_PASSWORD` | Compatible avec un déploiement plus formel | idem |
| Mot de passe admin à fixer sans le taper dans le terminal ni l'écrire dans le code | Fichier `server/.env` lu au démarrage par un chargeur sans dépendance (`security/env.js`). Il est **exclu du dépôt** (`.gitignore`) ; un modèle sans secret réel, `.env.example`, est fourni. Une variable du terminal reste prioritaire. Une **nouvelle** valeur de `ADMIN_PASSWORD` est appliquée **une seule fois** au compte `admin` existant : ses sessions ouvertes sont fermées et l'opération est inscrite au journal (`admin_password_env`, source `auth`). Le serveur mémorise l'empreinte bcrypt de la valeur appliquée (table interne `app_meta`, jamais exposée par l'API) : un mot de passe changé ensuite dans l'application **n'est pas écrasé** au redémarrage. Une valeur qui ne respecte pas la politique est **ignorée** | Modifier `.env` suppose déjà l'accès aux fichiers du serveur, donc à la base elle-même : aucun nouveau point d'entrée réseau n'est créé. Le fichier est en clair, au même titre que `secrets.json`, et protégé de la même façon | `security/env.js`, `security/loadEnv.js`, `db.js` |
| Simulateur qui exigerait une configuration | Le simulateur **relit `secrets.json` tout seul** (créé par le serveur au premier démarrage ; il ne le crée jamais lui-même) | La sécurité ne gêne pas le travail en local | `server/simulator.js` |

### 4.7 Traçabilité

Toutes les actions sont enregistrées dans la table `actions` avec leur auteur et leur source : commandes, scénarios, réglages, badges, comptes, **connexions réussies et échouées**, déconnexions, changements de mot de passe. Les verrouillages et la perte de la carte créent une **alerte**. Le journal est consultable dans **Historique > Journal des actions**. Les événements de connexion (source « Sécurité » : identifiants tapés, adresses IP) ne sont montrés qu'aux **administrateurs**, car un utilisateur tape parfois son mot de passe dans le champ identifiant. Les **identifiants de badge** (UID RFID) ne sont visibles que par les administrateurs : dans le journal, le badge enregistré apparaît par son nom (« Clé de Paul »), et pour un membre tout identifiant restant est masqué (`••:••:••:D4`), y compris dans les notifications en direct.

Si la connexion au serveur est perdue, l'application l'affiche immédiatement (bandeau rouge, commandes désactivées) et recharge l'état et les alertes manquées dès son retour : l'utilisateur ne regarde jamais des valeurs figées en les croyant à jour.

---

## 5. Risques résiduels (assumés et documentés)

| Risque | Pourquoi il reste | Piste |
| --- | --- | --- |
| HTTP et MQTT **non chiffrés** sur le Wi-Fi | Le chiffrement MQTT (TLS) sur l'ESP32 consomme beaucoup de mémoire et demande de gérer des certificats ; jugé disproportionné pour une maquette en réseau local. La protection repose sur le chiffrement WPA2/WPA3 du Wi-Fi | Activer HTTPS (§ 6.2) ; MQTT sur TLS (port 8883) avec `WiFiClientSecure` |
| **Badges RFID clonables** | Les badges MIFARE Classic (RC522) n'ont qu'un identifiant lisible et copiable | Identifiants réservés aux administrateurs (voir § 4.7), ce qui empêche un membre de les relever dans l'application. Pour aller plus loin : badges MIFARE DESFire avec authentification, ou code PIN en plus du badge |
| **Accès physique** à l'ESP32 | Le mot de passe MQTT est dans le firmware : quelqu'un qui récupère la carte peut le lire | Chiffrement de la flash de l'ESP32 ; changer le mot de passe MQTT si la carte est perdue (§ 6.1) |
| Accès physique à l'ordinateur serveur | `secrets.json` et la base y sont stockés | Session Windows protégée par mot de passe, chiffrement du disque (BitLocker) |
| Verrouillage de connexion en mémoire | Les compteurs repartent à zéro au redémarrage du serveur | Acceptable : un redémarrage n'est pas déclenchable à distance |
| **Blocage d'un compte depuis la même machine** | Le verrouillage étant compté par couple (identifiant, machine), un attaquant ne bloque plus que sa propre machine. Reste un cas : derrière une même adresse IP partagée (rare sur un réseau domestique), il peut gêner un autre utilisateur | Une session déjà ouverte n'est pas touchée ; l'alerte « connexion bloquée » signale l'attaque. Avoir deux comptes administrateur |
| **Saturation mémoire avant authentification MQTT** | La limite de 4 Ko s'applique aux publications autorisées ; un client non authentifié peut encore envoyer un paquet de connexion volumineux que le broker lit avant de le refuser | Limiter la taille des données lues sur la connexion avant authentification ; pare-feu limitant le port 1883 au réseau local |
| Mots de passe des comptes antérieurs | Les comptes créés avant cette version gardent leur ancien mot de passe (6 caractères minimum à l'époque) | Réinitialiser ces comptes depuis Réglages > Comptes : le titulaire devra en choisir un conforme |
| Déni de service sur le Wi-Fi | Hors de portée du logiciel | La sécurité incendie, gaz et intrusion reste gérée par l'ESP32 sans réseau |

---

## 6. Procédures

### 6.1 Changer les secrets (carte perdue, fuite supposée)

1. Arrêter le serveur.
2. Supprimer `server/secrets.json`.
3. Redémarrer : de nouveaux secrets sont générés et les lignes `MQTT_USER` / `MQTT_PASS` s'affichent dans la console. Toutes les sessions web sont invalidées.
4. Recopier ces lignes dans `firmware/smarthome_esp32/config.h`, puis téléverser à nouveau sur l'ESP32.

### 6.2 Activer HTTPS (optionnel)

1. Installer [mkcert](https://github.com/FiloSottile/mkcert), puis `mkcert -install`.
2. Dans `server/certs/` : `mkcert -key-file key.pem -cert-file cert.pem localhost 127.0.0.1 IP_DE_L_ORDINATEUR`.
3. Redémarrer le serveur : il passe en HTTPS, le cookie devient `Secure` et l'en-tête HSTS est envoyé.
4. Sur un téléphone, installer le certificat racine de mkcert pour éviter l'avertissement.

Sans certificat, le serveur reste en HTTP : rien n'est cassé en local.

### 6.3 Mot de passe administrateur perdu

Pour le compte `admin` : écrire le nouveau mot de passe dans `server/.env` (`ADMIN_PASSWORD=…`), puis redémarrer le serveur. L'historique est conservé. Pour un autre compte administrateur : Réglages > Comptes > Réinitialiser. Il n'existe aucune porte dérobée accessible par le réseau : ces deux voies exigent soit l'accès aux fichiers de l'ordinateur serveur, soit un compte administrateur.

### 6.4 Vérifications régulières

```bash
cd server
npm test                 # 60 tests : sécurité MQTT, mots de passe, sessions, CSRF, force brute...
npm audit --omit=dev     # vulnérabilités connues des dépendances
```

### 6.5 Sauvegarde

Sauvegarder `server/smarthome.db` (comptes, historique, réglages) et `server/secrets.json` ; les conserver hors du dossier partagé.

---

## 7. Correspondance mesures ↔ tests

| Fichier de test | Ce qu'il prouve |
| --- | --- |
| `test/secrets.test.js` | secrets générés aléatoirement, conservés, surchargeables |
| `test/env.test.js` | lecture de `.env` (commentaires, guillemets), variables du terminal prioritaires, fichier absent toléré |
| `test/passwords.test.js` | longueur, mots de passe courants, identifiant, bcrypt coût 12 |
| `test/db.test.js` | migration des anciennes bases, admin généré à changer ; `ADMIN_PASSWORD` réaligne le compte admin existant une seule fois (un changement fait dans l'application est conservé), valeur trop faible ignorée |
| `test/loginGuard.test.js` | verrouillage après 5 échecs, durée croissante, plafond |
| `test/mqttAuth.test.js` | authentification, ACL, taille des messages, validation des mesures |
| `test/http.test.js` | contrôle d'origine, magasin de sessions |
| `test/server.test.js` | le vrai serveur : en-têtes, CSRF, cookies, mot de passe, MQTT anonyme refusé, sessions après redémarrage, force brute (dont : un attaquant ne bloque pas le compte depuis une autre machine), identifiants de badge invisibles pour un membre |
