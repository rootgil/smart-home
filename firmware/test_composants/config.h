// =====================================================================
//  SmartHome - configuration de l'ESP32
//  Modifier ce fichier avant de téléverser.
// =====================================================================
#pragma once

// ---------- Réseau ----------
#define WIFI_SSID      "NOM_DU_WIFI"
#define WIFI_PASSWORD  "MOT_DE_PASSE_WIFI"

// Adresse IP de l'ordinateur qui fait tourner le serveur Node.js
// (commande ipconfig sous Windows, ip a sous Linux, ifconfig sous macOS)
#define MQTT_HOST      "192.168.1.50"
#define MQTT_PORT      1883
#define MQTT_CLIENT_ID "smarthome-esp32"

// Fuseau horaire du Bénin (UTC+1, pas d'heure d'été)
#define TZ_INFO        "WAT-1"
#define NTP_SERVER     "pool.ntp.org"

// ---------- Brochage : ESP32 DevKit 38 broches (dossier d'architecture, fig. 1) ----------
// Entrées analogiques (ADC1 uniquement : ADC2 ne marche pas avec le Wi-Fi)
#define PIN_LDR        32   // câblage réel de la maquette (G32)
// Capteur de lumière :
//   1 = module à 3 broches VCC / GND / DO (LM393, vis bleue) : sortie tout ou rien
//   0 = LDR seule + résistance 10k : lecture analogique en %
#define LDR_NUMERIQUE  1
// Niveau de DO quand il fait SOMBRE (mettez LOW si les LED s'allument en plein jour)
#define LDR_DO_SOMBRE  HIGH
#define PIN_MQ2        35   // via pont diviseur 10k / 10k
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
#define PIN_RELAY_WATER  23   // G32 pris par la photorésistance
#define PIN_RELAY_FIRE   25

// Les modules relais SRD-05VDC se commandent en général au niveau bas.
// Mettre false si le relais colle quand la sortie est à HIGH.
#define RELAY_ACTIVE_LOW true
#define WATER_RELAY_ACTIVE_LOW false   // relais d'arrosage (G23) inversé sur la maquette

// Le module flamme met DO à LOW quand il voit une flamme.
#define FLAME_ACTIVE_LOW true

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
#define WARMUP_MS          60000UL  // chauffe du MQ-2 et stabilisation du PIR
#define MAX_BADGES         10
