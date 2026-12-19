# Module Accès (v2) dans le firmware SmartHome

Le module est **déjà intégré** dans `smarthome_esp32.ino`, derrière un interrupteur de `config.h` :

```cpp
#define MOD_ACCES      0   // 0 = câblage actuel, rien ne change ; 1 = câblage v2 ci-dessous
```

Avec `MOD_ACCES 0`, le programme fait exactement la même chose qu'avant (vérifié : il compile, et les LED restent sur leurs broches). On ne passe à `1` qu'une fois le câblage v2 fait et testé.

## 1. Ce qui change dans le câblage quand on passe à 1

| GPIO | Avant (MOD_ACCES 0) | Après (MOD_ACCES 1) |
|---|---|---|
| 21 | LED chambre | **SDA du bus I2C** (LCD 0x27, PCF8574 clavier 0x20, PCF8574 LED 0x21) |
| 22 | LED extérieur (cour) | **SCL du bus I2C** |
| 16 | LED salon | **Servo de la porte du salon** |
| 17 | LED cuisine | **Bouton poussoir du portail** (vers GND) |
| 2 | LED verte | libre |
| 12 | LED rouge | **libre : ne rien brancher** (broche de démarrage) |

Les 7 LED passent sur le PCF8574 `0x21`, de P0 à P6 : bureau, cuisine, chambre, salon, extérieur, verte, rouge (actives au niveau bas : anode au 3,3 V par la résistance, cathode sur la broche P).

Le programme refuse de compiler si une autre fonction utilise encore G16, G17, G21 ou G22.

## 2. Ordre de travail

1. Installer la bibliothèque **LiquidCrystal I2C** (Frank de Brabander).
2. Câbler sur breadboard, puis lancer `test_acces.ino` (menus 1 à 7).
3. Dans `config.h` : `MOD_ACCES 1`. Téléverser `smarthome_esp32`.
4. Dans `server/.env` : `DOOR_CODE=4821` (votre code, 4 à 6 chiffres), puis redémarrer le serveur. Le code est envoyé au clavier et sert aussi à l'assistant vocal.
5. Vérifier : ligne `[TABLEAU]` (« porte salon fermee »), puis « ouvre la porte » sur la page `/voix`.
6. Souder la carte, puis relancer `test_acces.ino`.

## 3. Ce que fait le firmware avec le module

- Code correct au clavier, puis `#` : la porte s'ouvre, la LED verte s'allume, refermeture seule après 10 s. `A` referme, `*` efface.
- 3 codes faux : alerte « tentative d'accès » dans l'application, clavier bloqué 30 s, LED rouge.
- Incendie : la porte s'ouvre pour l'évacuation et le clavier est ignoré. Elle se referme 10 s après la fin de l'incendie.
- Bouton du portail : ouvre le portail (sans effet tant que `MOD_PORTAIL 0`).
- Lampe du bureau : suit l'éclairage automatique et les scénarios, commandable à la voix (« allume le bureau »).
- Commandes MQTT : `{"action":"door","value":"open"|"close"}`. Elles ne sont envoyées que par l'assistant vocal (code obligatoire), pas par l'API de l'application.
