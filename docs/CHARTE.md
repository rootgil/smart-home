# Charte graphique SmartHome : « Circuit »

Identité visuelle de l'application web. Elle évoque un système embarqué précis et fiable : fond très sombre, filets fins, un seul accent cyan et des valeurs en police à chasse fixe, comme sur un instrument de mesure.

Fichiers : `server/public/css/app.css` (jetons et composants), `server/public/js/icons.js` (icônes), `server/public/icon.svg` (logo).

## 1. Règles absolues

1. **Couleurs unies uniquement** : aucun dégradé de couleur, aucun halo lumineux (`box-shadow` coloré).
2. **Pas de liseré coloré sur un seul côté** (onglet actif, carte, notification). Un élément actif se signale par un **fond plein** et une **icône et un texte cyan**.
3. **Un seul accent** : le cyan. Le violet sert uniquement à la seconde courbe des graphes.
4. Rouge, ambre et vert servent **uniquement à indiquer un état** (alerte, attention, normal), jamais à décorer.
5. **Aucune ressource externe** : polices, icônes et bibliothèques sont servies par le serveur (fonctionnement hors Internet + politique de sécurité CSP).

## 2. Logo

Un hexagone au trait (une puce, un écrou, une cellule de réseau) qui contient une maison pleine.

- Trait cyan de 2 px, maison pleine cyan, sur fond `#07090d`.
- Mot-symbole **SMARTHOME** en Space Grotesk 700, capitales, espacement de lettres `0.14em`.
- Version application (icône d'écran d'accueil) : `server/public/icon.svg`, carré à coins arrondis noir.
- Défini une seule fois dans le sprite (`#i-logo`), utilisé avec `<svg class="logo"><use href="#i-logo"/></svg>`.

## 3. Couleurs

| Jeton | Sombre (par défaut) | Clair | Usage |
| --- | --- | --- | --- |
| `--bg` | `#07090d` | `#f3f5f8` | fond de page, intérieur des champs |
| `--panel` | `#0d1117` | `#ffffff` | cartes, barre latérale, fenêtres |
| `--panel-2` | `#121821` | `#eef2f6` | boutons, notifications |
| `--panel-3` | `#18202b` | `#e4e9ef` | élément actif (fond plein) |
| `--line` | `#1d2632` | `#dde3ea` | filets, bordures |
| `--ink` | `#e3edf5` | `#0b1220` | texte principal |
| `--mute` | `#7d8a99` | `#5b6676` | texte secondaire, libellés |
| `--accent` | `#38bdf8` | `#0284c7` | accent unique : actif, boutons principaux, courbe 1 |
| `--accent-2` | `#a78bfa` | `#7c3aed` | courbe 2 des graphes seulement |
| `--ok` | `#34d399` | `#059669` | état normal, succès |
| `--warn` | `#fbbf24` | `#b45309` | attention (alarme armée, seuil) |
| `--bad` | `#f43f5e` | `#e11d48` | alerte, danger, suppression |

Les puces d'état utilisent la couleur d'état en texte, à 35-40 % d'opacité en bordure et à 9-10 % en fond (`color-mix`), toujours en aplat.
En thème clair, l'accent est assombri pour garder un contraste suffisant sur fond blanc.

Fond de page : grille fine de 24 px (filets à 4,5 % d'opacité). C'est un motif de lignes, pas un dégradé.

## 4. Typographie

| Police | Usage | Graisses |
| --- | --- | --- |
| **Space Grotesk** | interface, titres, boutons | 400, 500, 600, 700 |
| **JetBrains Mono** | valeurs mesurées, dates, heures, identifiants de badge, axes des graphes | 400, 500 |

- Titres de page : 26 px (22 px sur mobile), graisse 600.
- Libellés de section : 11 px, capitales, espacement `0.12em`, couleur `--mute`.
- Valeurs des indicateurs : JetBrains Mono 26 px ; l'unité en 12 px `--mute`.
- Les fichiers viennent des paquets `@fontsource/*`, servis sous `/vendor/fonts/`.

## 5. Icônes

Jeu unique au **trait de 1,8 px, sans remplissage**, extrémités arrondies, grille de 24 px (dans l'esprit de Lucide). Tailles : 14 px (`.sm`), 18 px (défaut), 22 px (`.lg`).
Elles sont injectées une seule fois en sprite SVG et appelées par `icon('nom')` en JavaScript ou `<i data-icon="nom"></i>` dans le HTML.
Pour ajouter une icône : ajouter son tracé dans l'objet `PATHS` de `icons.js`.

## 6. Composants

| Composant | Description |
| --- | --- |
| **Barre latérale** (≥ 900 px) | logo, 4 rubriques, compte et boutons Thème / Quitter en bas |
| **Barre d'onglets** (< 900 px) | fixée en bas comme une application mobile, compteur d'alarmes en pastille |
| **Indicateur** (`.kpi`) | libellé + icône, valeur animée, mini-courbe des 40 dernières mesures ; passe en rouge au-delà du seuil |
| **Scénario** (`.scene`) | grande touche avec icône ; active = bordure et carré d'icône cyan |
| **Carte** (`.card`) | en-tête en capitales + sélecteur Auto/Manuel, lignes séparées par des filets ; atténuée hors ligne |
| **Interrupteur** (`.switch`) | `role="switch"`, cyan quand allumé, glissement animé |
| **Sélecteur segmenté** (`.seg`) | choix exclusifs (mode, période, filtre) ; actif = fond plein + texte cyan |
| **Puce** (`.chip`) | état court en capitales ; variantes `ok`, `warn`, `bad`, `accent` |
| **Bandeau** (`.strip`) | message d'alarme en cours ou maison hors ligne, en haut de l'accueil |
| **Notification** (`toast()`) | en bas à droite (en haut sur mobile), icône colorée selon le type, barre de temps restant, pause au survol, 4 au maximum |
| **Fenêtre** (`confirmDialog`, `promptPassword`) | élément `<dialog>` natif : fond flouté, Échap pour fermer, focus gardé dans la fenêtre |
| **Alerte critique** (`criticalDialog`) | fenêtre à bordure rouge, icône clignotante, son ; ne se ferme que par un bouton |
| **Graphe** | traits de 2 px sans points, seuil en pointillés, ligne verticale qui suit le pointeur, info-bulle en monospace, statistiques min/moy/max au-dessus |

Les boîtes natives du navigateur (`alert`, `confirm`, `prompt`) ne sont jamais utilisées.

## 7. Mouvement

- Durées courtes : 150 à 350 ms, courbe `cubic-bezier(.2, .8, .2, 1)`.
- Apparition des vues et des éléments de liste en fondu ; fenêtres en léger zoom ; notifications en glissement.
- Valeurs qui changent : comptage animé de l'ancienne vers la nouvelle valeur (600 ms).
- Clignotement réservé aux **alarmes actives** et au voyant « En ligne ».
- **`prefers-reduced-motion`** : toutes les animations sont coupées.

## 8. Mise en page et responsive

| Largeur | Disposition |
| --- | --- |
| > 1200 px | 6 indicateurs sur une ligne, réglages en 2 colonnes |
| 900 à 1200 px | 3 indicateurs par ligne, réglages en 1 colonne |
| < 900 px | barre d'onglets en bas, barre du haut compacte, cartes en 1 colonne, notifications en haut |
| < 640 px | 2 indicateurs par ligne, actions des listes sous le texte, boutons des fenêtres pleine largeur |

Les zones sûres des téléphones (`env(safe-area-inset-*)`) sont respectées. Le manifeste (`manifest.webmanifest`) permet d'**ajouter l'application à l'écran d'accueil** et de l'ouvrir en plein écran.

## 9. Accessibilité

- Contraste du texte principal supérieur à 12:1 (thème sombre) ; accent clair assombri en thème clair.
- Focus clavier visible (contour cyan de 2 px).
- Interrupteurs annoncés comme `switch` avec leur état (`aria-checked`), boutons segmentés avec `aria-pressed`, rubrique courante avec `aria-current="page"`.
- Notifications annoncées (`aria-live`), erreurs avec `role="alert"`.
- Barres de défilement fines (6 px) : le curseur seul, en `--faint`, cyan au survol ; ni rail ni flèches.
- Tout est utilisable au clavier ; les fenêtres gardent le focus et se ferment avec Échap (sauf l'alerte critique).
