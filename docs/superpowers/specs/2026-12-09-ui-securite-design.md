# SmartHome : refonte de l'interface et sécurité du logiciel (conception)

Date : 2026-12-09

## Intention

Le projet est une maquette de maison intelligente (ESP32 + serveur Node.js + application web) présentée avec un dossier technique.
Deux objectifs :

1. **Interface haut de gamme** avec une vraie identité « smart home » : animations, fenêtres et notifications intégrées (plus aucune boîte native `alert/confirm/prompt`), version mobile qui ressemble à une application, jeu d'icônes cohérent, graphes soignés.
2. **Sécurité du logiciel justifiable** : chaque mesure doit pouvoir s'expliquer (menace → mesure → justification → où dans le code), le tout documenté.

## Contraintes

- **Ne jamais gêner le travail en local** : `npm install && npm start` doit continuer à fonctionner sans configuration ; le simulateur doit marcher sans réglage manuel.
- Fonctionne **sans Internet** (polices, icônes, Chart.js servis localement).
- L'API existante et le protocole MQTT (topics, format JSON) restent compatibles ; seul ajout côté firmware : identifiants MQTT.
- Pas de dégradés de couleur dans l'interface (demande explicite).

## Non-objectifs

- Accès depuis Internet, double authentification, MQTT chiffré (TLS) jusqu'à l'ESP32 : documentés comme pistes, non réalisés.
- Service worker / mode hors ligne de l'application (compliquerait le développement local).

## Approches considérées (sécurité)

| | Contenu | Verdict |
| --- | --- | --- |
| **A. Essentiel en local** | Auth + droits MQTT, anti force brute, en-têtes HTTP/CSP, anti-CSRF, sessions persistantes, politique de mot de passe, journal d'audit, `SECURITY.md` | **Choisie** : rien ne casse en démo, tout se justifie |
| B. A + chiffrement complet | HTTPS + MQTT TLS jusqu'à l'ESP32 | Écartée : certificats à gérer, avertissement navigateur, TLS lourd en mémoire sur l'ESP32 |
| C. B + accès distant + 2FA | | Écartée : disproportionné pour une maquette |

Ajout retenu : **HTTPS optionnel** pour l'application, activé seulement si un certificat est présent dans `server/certs/`.

## Approche retenue (interface) : « Circuit, à plat »

Choisie par l'utilisateur sur maquettes (`.superpowers/brainstorm/`).

- Fond noir profond `#07090d`, panneaux `#0d1117` / `#121821`, filets `#1d2632`, texte `#e3edf5`, texte secondaire `#7d8a99`.
- Accent unique cyan `#38bdf8` ; violet `#a78bfa` réservé à la 2ᵉ série des graphes ; états : vert `#34d399`, ambre `#fbbf24`, rouge `#f43f5e`.
- **Couleurs unies uniquement** : ni dégradé, ni halo lumineux. Fine grille de fond conservée (filets, pas un dégradé).
- **Pas de liseré coloré sur un côté** (ni onglet actif, ni notification, ni carte) : l'élément actif se signale par un fond plein + icône et texte cyan ; le type d'une notification par la couleur de son icône.
- Typo : Space Grotesk (interface), JetBrains Mono (valeurs, dates, identifiants) — fichiers locaux via `@fontsource`.
- Icônes : jeu au trait fin style Lucide, en sprite SVG local.
- Logo : hexagone au trait cyan contenant une maison pleine.
- Thème sombre par défaut + thème clair au même style (réglage mémorisé dans le navigateur).

### Composants

- **Mise en page** : barre latérale (≥ 900 px) ; barre d'onglets en bas (< 900 px). Manifeste web pour l'ajout à l'écran d'accueil du téléphone.
- **Indicateurs** (6 mesures) en monospace, état d'alerte rouge, jauge pour la poubelle, chiffres animés.
- **Scénarios** Absent / Nuit / Retour en boutons segmentés.
- **Cartes de pilotage** : interrupteurs animés, sélecteur Auto/Manuel, portail.
- **Fenêtres** (`<dialog>`) : confirmation, saisie (mot de passe avec jauge de robustesse), alerte critique (incendie/gaz) avec son. Échap pour fermer, focus géré par le navigateur, animation d'apparition.
- **Notifications** : pile en bas à droite (en haut sur mobile), types succès/erreur/attention/info, disparition auto avec barre de temps, pause au survol.
- **Graphes** (Chart.js local) : choix de la mesure, période 1 h / 24 h / 7 j / dates libres, info-bulle à la verticale, style du thème.
- **Tableaux** (alarmes, journal, badges, comptes) : lignes sur ordinateur, cartes empilées sur mobile.
- Animations désactivées si `prefers-reduced-motion`.

## Sécurité : mesures retenues

| Menace | Mesure |
| --- | --- |
| Commande MQTT forgée depuis le Wi-Fi (ouvrir le portail, désarmer) | Authentification MQTT par identifiant/mot de passe + **droits par compte** (ACL) : seul le serveur publie `cmd`/`config`, seul l'appareil publie `telemetry/state/event/status` ; taille de message limitée ; valeurs reçues validées |
| Devinette de mot de passe | Verrouillage temporaire après 5 échecs (par identifiant et par IP), délai croissant ; alerte + journal |
| Mot de passe faible / par défaut | 10 caractères minimum, refus des mots de passe courants, bcrypt coût 12 ; mot de passe admin généré **à changer à la première connexion** ; changer son propre mot de passe exige l'ancien |
| Vol / fixation de session | Session régénérée à la connexion, cookie `HttpOnly` + `SameSite=Strict` (+ `Secure` en HTTPS), expiration d'inactivité, sessions stockées en SQLite (survivent au redémarrage), secret persistant |
| CSRF | Vérification de l'en-tête `Origin` sur toutes les requêtes qui modifient, JSON obligatoire, SameSite strict |
| XSS | CSP stricte (`script-src 'self'`, pas de script en ligne), échappement systématique, en-têtes `helmet` |
| Abus d'API | Taille du corps limitée, validation de chaque paramètre, temps réel (Socket.IO) réservé aux sessions valides et à la même origine ; sockets coupés à la déconnexion |
| Fuite de secrets | Secrets générés au premier démarrage dans `server/secrets.json` (exclu du dépôt), surchargeables par variables d'environnement |
| Traçabilité | Journal des connexions (réussies/échouées), des verrouillages et de toutes les actions |

Le simulateur lit `secrets.json` automatiquement : aucun réglage local. L'ESP32 reçoit son mot de passe MQTT via `config.h` (affiché dans la console du serveur au premier démarrage).

Risques résiduels documentés : MQTT et HTTP non chiffrés sur le Wi-Fi local, badges RFID clonables (MIFARE Classic), accès physique à la carte.

## Documentation

- `SECURITY.md` : modèle de menace, tableau menace → mesure → justification → fichier, risques résiduels, procédure (changer les secrets, activer HTTPS, `npm audit`).
- `docs/CHARTE.md` : identité visuelle (couleurs, typo, icônes, composants, règles).
- `README.md` mis à jour (premier démarrage, secrets, ESP32, HTTPS).
- Commentaires dans le code aux endroits sensibles.

## Laissé au constructeur

Détails de mise en page fine, liste exacte d'icônes, durées d'animation, formulation des messages, découpage interne des fichiers JS.
