// =====================================================================
//  SmartHome - configuration de l'ESP32
//  Modifier ce fichier avant de téléverser.
// =====================================================================
#pragma once

// ---------- Réseau ----------
// Secrets (Wi-Fi, mot de passe MQTT) : dans secrets.h, même dossier, jamais publié sur Git
#if __has_include("secrets.h")
#include "secrets.h"
#endif
#ifndef WIFI_SSID
#define WIFI_SSID      "NOM_DU_WIFI"
#define WIFI_PASSWORD  "MOT_DE_PASSE_WIFI"
#endif

// Adresse IP de l'ordinateur qui fait tourner le serveur Node.js
// (commande ipconfig sous Windows, ip a sous Linux, ifconfig sous macOS)
// Plus besoin de la renseigner : l'ESP32 trouve le serveur tout seul sur le
// réseau local (découverte UDP, port DISCOVERY_PORT). Cette IP ne sert que
// si la découverte échoue (pare-feu, réseau qui bloque la diffusion).
#define MQTT_HOST      "192.168.1.50"
#define MQTT_PORT      1883
#define DISCOVERY_PORT 1885
#define MQTT_CLIENT_ID "smarthome-esp32"

// Identifiants MQTT (obligatoires : le broker refuse les connexions anonymes).
// Le mot de passe est affiché dans la console du serveur au premier démarrage,
// et se trouve dans server/secrets.json (clé mqttDevicePassword).
#define MQTT_USER      "esp32"
// Le mot de passe est rangé dans secrets.h (voir plus haut).
#ifndef MQTT_PASS
#define MQTT_PASS      "A_RECOPIER_DEPUIS_LA_CONSOLE"
#endif

// ---------- WiFiManager : Wi-Fi configuré depuis un téléphone ----------
// 1 = au premier démarrage (ou si le Wi-Fi enregistré a disparu), l'ESP32 crée
//     le réseau WM_AP_NAME. S'y connecter avec un téléphone : la page de
//     configuration s'ouvre (sinon http://192.168.4.1). On y choisit le Wi-Fi,
//     l'IP du serveur et le mot de passe MQTT, enregistrés dans la carte.
//     WIFI_SSID / WIFI_PASSWORD ne servent plus ; MQTT_HOST / MQTT_PASS ne
//     sont que des valeurs par défaut.
//     BOOT maintenu 5 s (carte démarrée) : oublie le Wi-Fi et rouvre le portail.
//     La maison continue de tourner (sécurité comprise) pendant la configuration.
// 0 = Wi-Fi fixé par WIFI_SSID / WIFI_PASSWORD (ancien fonctionnement).
#define USE_WIFIMANAGER 1
#define WM_AP_NAME      "SmartHome-Config"
#define WM_AP_PASS      "smarthome123"     // 8 caractères minimum : changez-le
#define PIN_WIFI_RESET  0                  // bouton BOOT de la carte

// Fuseau horaire du Bénin (UTC+1, pas d'heure d'été)
#define TZ_INFO        "WAT-1"
#define NTP_SERVER     "pool.ntp.org"

// ---------- Modules installés (travail module par module) ----------
// Mettez 1 quand le module est câblé ET validé avec test_composants,
// laissez 0 sinon. Un module à 0 n'est pas lu, ne déclenche aucune alarme
// et apparaît « Non installé » dans l'application.
// Ordre conseillé (fichier de suivi Excel) : M2 → M9.
#define MOD_ECLAIRAGE  1   // M2 : LDR + LED salon, cuisine, chambre, cour
#define MOD_CLIMAT     1   // M3 : DHT11 + relais ventilateur
#define MOD_GAZ        1   // M4 : MQ-2 (buzzer et LED rouge toujours actifs)
#define MOD_INCENDIE   1   // M5 : capteur de flamme + relais pompe d'extinction
#define MOD_INTRUSION  1   // M6 : PIR + scénarios Absent / Nuit
#define MOD_PORTAIL    0   // M7 : RFID RC522 + servo + LED verte
#define MOD_ARROSAGE   1   // M8 : capteur de sol + relais pompe d'arrosage
#define CAPTEUR_SOL    1   // 1 = capteur d'humidité du sol branché sur G36 ; 0 = pompe seule (arrêt à 2 min max)
#define MOD_POUBELLE   1   // M9 : HC-SR04
#define MOD_COUVERCLE  1   // M9 bis : servo du couvercle de la poubelle (bouton de l'application)
#define MOD_WIFI       1   // M10 : 0 = maison autonome, sans Wi-Fi ni serveur
// v2 « Accès » (acces.h) : clavier à code + écran LCD + serrure à servo de la porte du salon,
// bouton du portail, et les 7 LED déplacées sur un PCF8574 (bus I2C sur G21 / G22).
//   0 = câblage actuel inchangé (LED directement sur G16, G17, G21, G22, G2, G12)
//   1 = câblage v2 : voir firmware/INTEGRATION.md avant de passer à 1
#define MOD_ACCES      0

// Affiche toutes les 5 s les mesures des modules actifs dans le moniteur série
#define SERIAL_TABLEAU 1

// ---------- Brochage : ESP32 DevKit 38 broches (dossier d'architecture, fig. 1) ----------
// Entrées analogiques (ADC1 uniquement : ADC2 ne marche pas avec le Wi-Fi)
#define PIN_LDR        34
// Capteur de lumière :
//   1 = module à 3 broches VCC / GND / DO (LM393, vis bleue) : sortie tout ou rien
//   0 = LDR seule + résistance 10k : lecture analogique en %
#define LDR_NUMERIQUE  1
// Niveau de DO quand il fait SOMBRE (mettez LOW si les LED s'allument en plein jour)
#define LDR_DO_SOMBRE  HIGH
#define PIN_MQ2        32   // via pont diviseur 10k / 10k   (câblage réel de la maquette : G32)
#define PIN_SOIL       36   // broche SP (VP)
// Entrées numériques
#define PIN_FLAME      39   // broche SN (VN), sortie DO du module flamme (active à LOW)
#define PIN_DHT        4
#define PIN_PIR        27
#define PIN_US_ECHO    18   // via pont diviseur 1k / 2k (câblage de la maquette)
#define PIN_US_TRIG    5
// RFID RC522 (SPI matériel VSPI : SCK 18, MISO 19, MOSI 23)
#define PIN_RFID_SS    5
// RST du RC522 relié en permanence au 3,3 V
// Sorties
#define PIN_LED_SALON    16
#define PIN_LED_CUISINE  17
#define PIN_LED_CHAMBRE  21
#define PIN_LED_EXT      22
#define PIN_LED_GREEN    2
#define PIN_LED_RED      12
#define PIN_BUZZER       26
#define PIN_SERVO        13
#define PIN_RELAY_FAN    33
#define PIN_RELAY_WATER  23   // G32 pris par le capteur de gaz
#define PIN_RELAY_FIRE   25   // inutilisée si POMPE_UNIQUE 1

// Une seule pompe sur la maquette : le relais G23 sert à l'arrosage ET à
// l'extinction d'incendie (la pompe tourne si l'un des deux la demande).
// Mettre 0 si une 2e pompe d'extinction est branchée sur son relais G25.
#define POMPE_UNIQUE     1

// Les modules relais SRD-05VDC se commandent en général au niveau bas.
// Mettre false si le relais colle quand la sortie est à HIGH.
#define RELAY_ACTIVE_LOW true
// Relais de la pompe d'arrosage (G23) : il fonctionne à l'envers des autres
// sur la maquette, d'où son propre réglage. Remettre true s'il s'inverse encore.
#define WATER_RELAY_ACTIVE_LOW false

// Le module flamme met DO à LOW quand il voit une flamme.
#define FLAME_ACTIVE_LOW true

// ---------- Couvercle de la poubelle (servo) ----------
// Même broche que le portail (G13) : toutes les autres sorties sont prises.
// MOD_PORTAIL et MOD_COUVERCLE ne peuvent donc pas valoir 1 en même temps sur G13.
#define PIN_SERVO_BIN          13
#define BIN_LID_CLOSED_DEG     180      // bras horizontal (réglé sur la maquette)
#define BIN_LID_OPEN_DEG       110
#define BIN_LID_STEP_MS        3        // ms par degré à l'ouverture (0 = instantané)
#define BIN_LID_STEP_CLOSE_MS  8        // ms par degré à la fermeture (plus douce)
#define BIN_LID_AUTO_CLOSE_MS  5000UL   // se referme seul après 5 s
#define BIN_BEEP_COUNT         3        // bips du buzzer à l'ouverture (0 = silencieux)
#define BIN_BEEP_MS            120      // durée d'un bip (et du silence entre deux)

// Rôle du capteur ultrason HC-SR04 (un seul capteur, deux usages possibles) :
//   1 = DEVANT la poubelle : le couvercle s'ouvre quand on approche (MOD_COUVERCLE 1),
//       reste ouvert tant que la personne est là, se referme dès qu'elle part.
//   0 = DANS le couvercle, tourné vers le fond : remplissage en % sur le dashboard.
#define BIN_US_APPROCHE         1
#define BIN_SEUIL_OUVERTURE_CM  20   // s'ouvre quand on est à moins de 20 cm
#define BIN_SEUIL_MAINTIEN_CM   25   // reste ouvert tant qu'on est à moins de 25 cm
#define BIN_ABSENCES_FERMETURE  3    // mesures vides de suite avant de refermer (~0,3 s)

// ---------- Portail ----------
#define SERVO_CLOSED_DEG   0
#define SERVO_OPEN_DEG     90
#define GATE_AUTO_CLOSE_MS 10000UL

// ---------- Réglages par défaut (modifiables depuis l'application) ----------
#define DEF_TEMP_ON        28.0f   // °C : ventilateur en marche
#define DEF_TEMP_OFF       26.0f   // °C : ventilateur arrêté
#define DEF_LIGHT_DARK     30      // % : en dessous, il fait nuit
#define DEF_LIGHT_HYST     8       // % d'hystérésis pour éviter le clignotement
#define DEF_GAS_LIMIT      1800    // valeur brute ADC (0-4095), à calibrer
#define DEF_BIN_FULL       80      // % : poubelle pleine
#define DEF_BIN_DEPTH_CM   20.0f   // hauteur intérieure du bac, en cm
#define DEF_SOIL_TARGET    60      // % : humidité visée pour l'arrosage
#define DEF_SOIL_DRY       40      // % : en dessous, le sol est sec
#define DEF_WATER_HOUR     7
#define DEF_WATER_MIN      0

// Calibrage du capteur de sol V2 (valeurs brutes ADC) : à mesurer avec
// test_composants (capteur à l'air libre = SEC, dans un verre d'eau = HUMIDE)
#define SOIL_RAW_DRY       3300
#define SOIL_RAW_WET       1300

// ---------- Sécurité ----------
#define FLAME_CONFIRM_MS   3000UL   // flamme vue au moins 3 s
#define FIRE_PUMP_MAX_MS   30000UL  // un cycle d'extinction dure 30 s au plus
#define FIRE_PUMP_REST_MS  5000UL   // pause entre deux cycles
#define WATER_MAX_MS       120000UL // arrosage : 2 minutes au maximum
#define WATER_DRY_CONFIRM_MS 5000UL  // sol vu sec pendant 5 s avant de lancer la pompe
#define WATER_PAUSE_MS     120000UL // 2 min sans relance auto : après 2 min max, ou après un arrêt manuel
#define WARMUP_MS          60000UL  // chauffe du MQ-2 et stabilisation du PIR
#define MAX_BADGES         10
