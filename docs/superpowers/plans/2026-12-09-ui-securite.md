# SmartHome : refonte UI « Circuit » et sécurité du logiciel (plan)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sécuriser serveur + broker MQTT de façon justifiable et remplacer l'interface par le design « Circuit à plat », le tout documenté.

**Architecture:** Les mesures de sécurité vivent dans des modules purs et testables sous `server/security/`, branchés dans `server.js`. L'interface reste une page unique servie par Express, découpée en modules ES (`public/js/`), sans framework ; polices, icônes et Chart.js servis localement.

**Tech Stack:** Node ≥ 18 (ESM), Express 4, express-session, better-sqlite3, Aedes, Socket.IO 4, helmet, bcryptjs, Chart.js 4, @fontsource (Space Grotesk, JetBrains Mono), tests `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-09-ui-securite-design.md`

## Global Constraints

- `npm install && npm start` fonctionne sans aucune configuration ; `npm run simulate` aussi.
- Aucune ressource externe au chargement de la page (CSP `default-src 'self'`).
- Topics MQTT et format JSON inchangés.
- Pas de dégradé, pas de halo, pas de liseré coloré sur un côté.
- Couleurs : `#07090d` `#0d1117` `#121821` `#1d2632` `#e3edf5` `#7d8a99`, accent `#38bdf8`, 2ᵉ série `#a78bfa`, ok `#34d399`, attention `#fbbf24`, alerte `#f43f5e`.
- Mot de passe : 10 caractères min., bcrypt coût 12. Verrouillage après 5 échecs.
- Textes de l'interface et de la doc en français.

## Review Focus

1. Base existante avec un admin déjà créé (ancien mot de passe de 6 car.) : la migration ajoute la colonne sans casser la connexion ; l'ancien mot de passe reste valable.
2. ESP32 pas encore re-flashé (connexion MQTT sans identifiant) : refus clair dans la console serveur (« identifiants MQTT manquants »), pas de crash.
3. Accès depuis un téléphone via `http://IP:3000` : la vérification d'origine accepte l'hôte réel de la requête (pas seulement `localhost`).
4. Message MQTT avec valeurs absurdes (`temp: "abc"`, objet géant) : ignoré/limité, la base n'enregistre pas de non-nombres.
5. Serveur redémarré : l'utilisateur reste connecté (session SQLite + secret persistant).

---

## Fichiers

| Fichier | Rôle |
| --- | --- |
| `server/security/secrets.js` | crée/lit `secrets.json` (secret de session, mots de passe MQTT) |
| `server/security/passwords.js` | politique de mot de passe, hash/compare |
| `server/security/loginGuard.js` | compteur d'échecs et verrouillage |
| `server/security/mqttAuth.js` | authentification + ACL Aedes, validation des messages |
| `server/security/http.js` | helmet/CSP, contrôle d'origine, magasin de sessions SQLite |
| `server/test/*.test.js` | tests `node --test` |
| `server/server.js`, `server/db.js`, `server/simulator.js` | branchement |
| `firmware/smarthome_esp32/config.h`, `.ino` | identifiants MQTT |
| `server/public/index.html`, `css/app.css`, `js/{app,ui,icons,charts}.js`, `manifest.webmanifest`, `icon.svg` | interface |
| `SECURITY.md`, `docs/CHARTE.md`, `README.md` | documentation |

---

### Task 1: Secrets persistants et harnais de test

**Files:** Create `server/security/secrets.js`, `server/test/secrets.test.js` ; Modify `server/package.json` (script `"test": "node --test test/"`), `server/.gitignore` (+`secrets.json`, `certs/`).

**Interfaces:**
- Produces: `loadSecrets(file: string, env = process.env) -> { sessionSecret: string, mqtt: { device: {username:'esp32', password}, simulator: {username:'simulator', password} }, created: boolean }`

- [ ] Test : fichier absent → créé, `created === true`, mots de passe de 24 caractères hex ; second appel → mêmes valeurs, `created === false` ; `env.SESSION_SECRET`/`env.MQTT_DEVICE_PASSWORD` surchargent le fichier.
- [ ] `node --test test/` → FAIL. Implémenter (`crypto.randomBytes`, écriture JSON mode `0o600`). → PASS.

### Task 2: Politique de mot de passe et migration comptes

**Files:** Create `server/security/passwords.js`, `server/test/passwords.test.js` ; Modify `server/db.js`.

**Interfaces:**
- Produces: `checkPassword(pwd: string, username?: string) -> string|null` (message d'erreur ou null) ; `hashPassword(pwd) -> string` (bcrypt 12) ; `verifyPassword(pwd, hash) -> boolean` ; colonne `users.must_change INTEGER DEFAULT 0` ; `q.setPassword(hash, id)` remet `must_change = 0` ; `q.setMustChange`.

- [ ] Tests : `'abc'` → erreur « 10 caractères » ; `'motdepasse'`, `'azertyuiop'`, `'1234567890'` → erreur « trop courant » ; égal à l'identifiant → erreur ; `'Vert-Cyan-2026'` → null ; `verifyPassword` sur `hashPassword`.
- [ ] Implémenter (liste d'une cinquantaine de mots de passe courants FR/EN). Migration : `ALTER TABLE users ADD COLUMN must_change` seulement si absente (`PRAGMA table_info`). Admin généré au 1ᵉʳ démarrage : mot de passe 16 car., `must_change = 1` (sauf si `ADMIN_PASSWORD` fourni).
- [ ] Ajouter table `sessions(sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL)` dans `db.js`.

### Task 3: Anti force brute

**Files:** Create `server/security/loginGuard.js`, `server/test/loginGuard.test.js`.

**Interfaces:**
- Produces: `createLoginGuard({ maxFails = 5, baseLockMs = 60_000, now = Date.now }) -> { check(key) -> { locked: boolean, retryInMs: number }, fail(key) -> { locked, retryInMs, fails }, success(key) }`. Clés utilisées par le serveur : `u:<username>` et `ip:<ip>`.

- [ ] Tests (horloge injectée) : 4 échecs → pas verrouillé ; 5ᵉ → verrouillé 60 s ; après 60 s → débloqué ; nouveau verrouillage → 120 s (doublement, plafond 15 min) ; `success` remet à zéro.
- [ ] Implémenter (Map en mémoire). → PASS.

### Task 4: MQTT authentifié, ACL, validation

**Files:** Create `server/security/mqttAuth.js`, `server/test/mqttAuth.test.js` ; Modify `server/server.js`, `server/simulator.js`, `firmware/smarthome_esp32/config.h`, `firmware/smarthome_esp32/smarthome_esp32.ino`.

**Interfaces:**
- Consumes: `loadSecrets` (Task 1).
- Produces: `setupMqttSecurity(broker, secrets, log)` (pose `authenticate`, `authorizePublish`, `authorizeSubscribe`) ; `sanitizeTelemetry(m) -> {temp,hum,light,gas,soil,bin}` (nombres finis ou null) ; `MAX_PAYLOAD = 4096`.
- ACL : comptes `esp32` et `simulator` → publier `smarthome/{telemetry,state,event,status}`, s'abonner `smarthome/{cmd,config}` ; tout le reste refusé. Comparaison des mots de passe en temps constant (`crypto.timingSafeEqual` sur hash SHA-256).

- [ ] Tests avec faux client : bon identifiant → ok ; mauvais/absent → erreur code 4 (`Bad username or password`) ; `esp32` publie sur `smarthome/cmd` → refusé ; s'abonne à `#` → refusé ; payload > 4096 → refusé ; `sanitizeTelemetry({temp:'abc', hum:55})` → `{temp:null, hum:55, ...}`.
- [ ] Brancher dans `server.js`, log console clair au refus. `onTelemetry` utilise `sanitizeTelemetry`. Au démarrage, si `created`, afficher les lignes à copier dans `config.h`.
- [ ] Simulateur : lit `secrets.json` (identifiant `simulator`), surchargeable par `MQTT_USER`/`MQTT_PASS`.
- [ ] Firmware : `#define MQTT_USER "esp32"`, `#define MQTT_PASS "A_RECOPIER_DEPUIS_LA_CONSOLE"` ; `mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS, T_STATUS, 1, true, "offline")`.
- [ ] Vérif manuelle : `npm start` + `npm run simulate` → « client connecté : simulateur » ; `npx mqtt pub -t smarthome/cmd -m '{}'` sans identifiant → refusé.

### Task 5: Durcissement HTTP, sessions, audit

**Files:** Create `server/security/http.js`, `server/test/http.test.js` ; Modify `server/server.js`, `server/package.json` (+`helmet`).

**Interfaces:**
- Consumes: Tasks 1–3, `db` (Task 2).
- Produces: `securityHeaders({ https: boolean })` (helmet, CSP `default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self' ws: wss:; object-src 'none'; frame-ancestors 'none'`) ; `sameOrigin(req) -> boolean` (en-tête `Origin` absent ou dont l'hôte = `req.headers.host`) ; middleware `requireSameOrigin` (403 sur POST/PUT/PATCH/DELETE si faux) ; `class SqliteSessionStore extends session.Store` (get/set/destroy/touch, purge des expirés toutes les 15 min).
- Nouvelles routes : `GET /api/me` renvoie `mustChange` ; `PUT /api/me/password { current, password }`.

- [ ] Tests : `sameOrigin` avec `Origin: http://192.168.1.20:3000` et `Host: 192.168.1.20:3000` → true ; `Origin: http://evil.test` → false ; pas d'`Origin` → true ; store : set → get identique ; expiré → null ; destroy → null.
- [ ] Brancher : `app.disable('x-powered-by')`, `express.json({ limit: '10kb' })`, cookie `{ httpOnly, sameSite:'strict', secure: https, maxAge: 12 h }`, `rolling: true`, nom `sh.sid`. Login : `loginGuard` (429 + `Retry-After` si verrouillé, message générique), `req.session.regenerate`, journal `actions` source `auth` (succès/échec), alerte `high` + Telegram au verrouillage. Tant que `mustChange`, toutes les routes sauf `/api/me*` et `/api/logout` → 403 `{ mustChange: true }`. Changer son propre mot de passe exige `current` ; un admin qui change celui d'un autre n'en a pas besoin. Logout et changement de mot de passe : `io.in('sess:'+sid).disconnectSockets()`. Socket.IO : `allowRequest` refuse si `sameOrigin` faux ; chaque socket rejoint `sess:<sid>`. Validation du `:uid` des badges avec `UID_RE`. Utilisateurs : `checkPassword`.
- [ ] HTTPS optionnel : si `server/certs/key.pem` et `cert.pem` existent → `https.createServer`, sinon HTTP (message console).
- [ ] Test d'intégration `server/test/server.test.js` : lance `server.js` en sous-processus (`PORT`, `MQTT_PORT` aléatoires, `DB_FILE` et `SECRETS_FILE` temporaires, `ADMIN_PASSWORD=Vert-Cyan-2026`), vérifie : en-tête `content-security-policy` présent ; POST `/api/login` avec `Origin: http://evil.test` → 403 ; 5 mauvais mots de passe → 6ᵉ 429 ; bon login → 200 et cookie `HttpOnly; SameSite=Strict`.
- [ ] `npm test` → tout PASS.

### Task 6: Socle visuel (thème, icônes, mise en page)

**Files:** Create `server/public/css/app.css`, `server/public/js/icons.js`, `server/public/manifest.webmanifest`, `server/public/icon.svg` ; Modify `server/public/index.html`, `server/server.js` (servir `/vendor/fonts` depuis `@fontsource/*`), `server/package.json` (+`@fontsource/space-grotesk`, `@fontsource/jetbrains-mono`) ; Delete `server/public/style.css`.

**Interfaces:**
- Produces: variables CSS `--bg --panel --panel-2 --line --ink --mute --accent --accent-2 --ok --warn --bad` (+ `[data-theme="light"]`) ; `icon(name, cls='') -> string` (`<svg class="i"><use href="#i-name"/></svg>`) ; sprite `#i-*` injecté une fois : home, bell, chart, cog, therm, drop, sun, flame, sprout, trash, bulb, fan, gate, shield, moon, out, key, check, x, alert, info, user, users, tag, logout, plus, play, lock, wifi, wifi-off, contrast.
- Classes : `.shell` (grille sidebar/contenu), `.sidebar`, `.tabbar` (< 900 px), `.kpi`, `.card`, `.btn{,.primary,.danger,.ghost}`, `.switch`, `.seg`, `.chip{.ok,.warn,.bad,.accent}`, `.table` (cartes < 640 px via `data-label`).

- [ ] Écrire selon le spec (aucune règle `style=""` dans le HTML — la CSP les bloque ; tout passe par classes ou CSSOM). Élément actif = fond `--panel-2` + couleur accent, sans liseré. `@media (prefers-reduced-motion: reduce)` coupe les animations.
- [ ] Vérif : page ouverte, aucune erreur CSP en console, 375 px et 1280 px corrects.

### Task 7: Fenêtres et notifications

**Files:** Create `server/public/js/ui.js`.

**Interfaces:**
- Produces: `toast({ type: 'ok'|'error'|'warn'|'info', title, text?, ms = 4000 })` (pile max 4, pause au survol, barre de temps) ; `confirmDialog({ title, text, okLabel, danger=false }) -> Promise<boolean>` ; `promptPassword({ title, text, askCurrent=false }) -> Promise<{current?, password}|null>` (jauge 4 niveaux, contrôle `length >= 10` côté client) ; `criticalDialog(alert) -> Promise<void>` (bip, bouton « Voir les alarmes ») ; `animateNumber(el, value, decimals)`.
- Basé sur `<dialog>` + `showModal()`, fermeture Échap/clic hors cadre (sauf `criticalDialog`), animation d'entrée/sortie.

- [ ] Implémenter ; vérif manuelle de chaque fonction depuis la console du navigateur.

### Task 8: Écrans

**Files:** Modify `server/public/index.html`, `server/public/js/app.js` (réécrit en module) ; Create `server/public/js/charts.js` ; Delete `server/public/app.js`.

**Interfaces:**
- Consumes: Tasks 6–7, routes Task 5 (`mustChange`, `PUT /api/me/password`).
- Produces: `renderChart(canvas, rows, metric: 'climate'|'light'|'gas'|'soil'|'bin')` ; périodes `1h|24h|7d|custom` calculées côté client sur les routes `/api/history/*` existantes (`1h` = jour courant filtré sur la dernière heure).

- [ ] Connexion : écran centré (logo, champs, erreur, message de verrouillage avec compte à rebours si 429). Si `mustChange` → `promptPassword({askCurrent:true})` bloquant avant l'app.
- [ ] Accueil : en-tête (date monospace, salutation, état en ligne), 6 indicateurs animés, scénarios, cartes Éclairage / Extérieur & portail / Climat / Arrosage / Sécurité ; boutons désactivés hors ligne.
- [ ] Alarmes : liste, niveau en chip, actions Vu/Résolu ; alerte critique → `criticalDialog`, haute → toast `warn`.
- [ ] Historique : sélecteur de mesure + période, graphe Chart.js aux couleurs du thème (info-bulle verticale, pas de points), journal des actions.
- [ ] Réglages : seuils, badges (suppression via `confirmDialog`), comptes (mot de passe via `promptPassword`), changer mon mot de passe, thème clair/sombre. Plus aucun `alert/confirm/prompt` (`grep -n "confirm(\|prompt(\|alert(" public/js` → vide hors ui.js).
- [ ] Vérif bout en bout avec le simulateur : `f`, `g`, `m` (scénario Absent), `b`, `p`, `n` ; mobile 375 px.

### Task 9: Documentation

**Files:** Create `SECURITY.md`, `docs/CHARTE.md` ; Modify `README.md`.

- [ ] `SECURITY.md` : périmètre et hypothèses, actifs, attaquants considérés, tableau menace → mesure → justification → fichier:fonction (toutes les lignes du spec), risques résiduels, procédures (régénérer les secrets, activer HTTPS avec `mkcert`, re-flasher l'ESP32, `npm audit`, sauvegarde de la base).
- [ ] `docs/CHARTE.md` : logo, palette (tableau hex + usage), typographie, icônes, composants, règles (pas de dégradé ni liseré), accessibilité (contrastes, mouvement réduit).
- [ ] `README.md` : premier démarrage (mot de passe à changer, lignes `config.h`), `npm test`, HTTPS optionnel, variables d'environnement (`SECRETS_FILE`, `MQTT_DEVICE_PASSWORD`, `MQTT_SIMULATOR_PASSWORD`…), lien vers les deux docs.
