# ADR 0001 : ne plus mesurer le niveau de la poubelle

- **Statut :** accepté
- **Date :** 2026-12-19

## Contexte

Le module M9 n'a qu'un seul capteur ultrason HC-SR04. Il peut servir à deux choses, selon l'endroit où il est monté (`BIN_US_APPROCHE` dans `firmware/smarthome_esp32/config.h`) :

- **devant la poubelle (`1`)** : le couvercle s'ouvre quand une personne approche ;
- **dans le couvercle, tourné vers le fond (`0`)** : il mesure le remplissage en %.

Un même capteur ne peut pas faire les deux. Le firmware est déjà réglé sur `1`.

## Décision

Le projet ne capture plus le niveau de remplissage de la poubelle. Le capteur HC-SR04 sert uniquement à l'ouverture sans contact du couvercle.

## Conséquences

- `BIN_US_APPROCHE` reste à `1`. `MOD_POUBELLE` et `MOD_COUVERCLE` restent utiles : ils gèrent la détection d'approche et le servo.
- La maison n'envoie plus de mesure `bin` ni d'alerte « Poubelle pleine ».
- L'ouverture et la fermeture depuis l'application ne changent pas.
- Pour mesurer à nouveau le niveau, il faudrait un second capteur et deux broches libres, donc une nouvelle décision.

## Restes à retirer du code

Ces éléments datent de la mesure du niveau et n'ont plus d'utilité :

- **Kora :** la question « niveau de la poubelle » (`server/voice/intents.js`, `assistant.js`, `tools.js`) et ses tests.
- **Serveur :** les réglages `binFull` et `binDepth`, l'alerte `bin_full` (`server/server.js`, `server/db.js`). La colonne `bin` de la table `measurements` peut rester, pour garder l'historique.
- **Simulateur :** la mesure `bin` et la touche `p` (`server/simulator.js`, README).
- **Firmware :** le mode `BIN_US_APPROCHE 0`, `DEF_BIN_FULL`, `DEF_BIN_DEPTH_CM`, et le calcul du remplissage au menu 28 de `test_composants`.
