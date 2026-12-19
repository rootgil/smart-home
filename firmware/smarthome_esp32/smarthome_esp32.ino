// =====================================================================
//  SmartHome - programme principal de l'ESP32
//
//  Bibliothèques (Outils > Gérer les bibliothèques) :
//    - PubSubClient (Nick O'Leary)
//    - ArduinoJson (Benoit Blanchon) version 7
//    - DHT sensor library (Adafruit) + Adafruit Unified Sensor
//    - MFRC522 (GithubCommunity)
//    - ESP32Servo (Kevin Harrington)   
//    - WiFiManager (tzapu), si USE_WIFIMANAGER = 1 dans config.h
//    - LiquidCrystal I2C (Frank de Brabander), si MOD_ACCES = 1 dans config.h
//  Carte : "ESP32 Dev Module" (gestionnaire de cartes Espressif ESP32)
//
//  Principe : la sécurité (flamme, gaz, intrusion, limites des pompes) est
//  décidée ici, même sans Wi-Fi. Le serveur reçoit les mesures et envoie
//  des ordres. La boucle ne bloque jamais : tout est cadencé par millis().
// =====================================================================
#include <WiFi.h>
#include <WiFiUdp.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <SPI.h>
#include <MFRC522.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <time.h>
#include "config.h"

#ifndef USE_WIFIMANAGER
#define USE_WIFIMANAGER 0
#endif
#ifndef DISCOVERY_PORT
#define DISCOVERY_PORT 1885
#endif
#ifndef MOD_COUVERCLE
#define MOD_COUVERCLE 0
#endif
#ifndef MOD_ACCES
#define MOD_ACCES 0
#endif
#if MOD_ACCES
// Module Accès (v2) : G21/G22 = bus I2C, G16 = servo de la porte, G17 = bouton du portail.
// Les LED passent sur le PCF8574 0x21 : PIN_LED_* ne sont plus utilisées.
#include <Wire.h>
#include "acces.h"
#define ACCES_PIN_PRIS(p) ((p) == 16 || (p) == 17 || (p) == 21 || (p) == 22)
#if ACCES_PIN_PRIS(PIN_RELAY_WATER) || ACCES_PIN_PRIS(PIN_RELAY_FAN) || ACCES_PIN_PRIS(PIN_BUZZER) || \
    ACCES_PIN_PRIS(PIN_US_TRIG) || ACCES_PIN_PRIS(PIN_US_ECHO) || ACCES_PIN_PRIS(PIN_SERVO_BIN) || \
    ACCES_PIN_PRIS(PIN_PIR) || ACCES_PIN_PRIS(PIN_DHT) || (MOD_PORTAIL && ACCES_PIN_PRIS(PIN_SERVO)) || \
    (!POMPE_UNIQUE && ACCES_PIN_PRIS(PIN_RELAY_FIRE))
#error "MOD_ACCES 1 : G16, G17, G21 et G22 sont réservés au module Accès (servo porte, bouton, I2C). Déplacez la broche en conflit (config.h)"
#endif
#endif
// G5 et G18 servent aussi au lecteur RFID (SS et SCK) : ultrason et portail ne peuvent pas cohabiter
#if MOD_PORTAIL && MOD_POUBELLE && (PIN_US_TRIG == PIN_RFID_SS || PIN_US_ECHO == 18)
#error "Ultrason sur G5/G18 = broches du lecteur RFID : déplacez l'ultrason ou mettez MOD_PORTAIL à 0 (config.h)"
#endif
#if MOD_PORTAIL && MOD_ARROSAGE && PIN_RELAY_WATER == 23
#error "Relais d'arrosage sur G23 = MOSI du lecteur RFID : déplacez le relais ou mettez MOD_PORTAIL à 0 (config.h)"
#endif
#ifndef BIN_US_APPROCHE
#define BIN_US_APPROCHE 0
#define BIN_SEUIL_OUVERTURE_CM 20
#define BIN_SEUIL_MAINTIEN_CM  40
#define BIN_ABSENCES_FERMETURE 3
#endif
#if MOD_COUVERCLE && MOD_PORTAIL && (PIN_SERVO_BIN == PIN_SERVO)
#error "Portail et couvercle de poubelle sur la même broche : changez PIN_SERVO_BIN ou mettez un des deux modules à 0 (config.h)"
#endif
#if USE_WIFIMANAGER
#include <WiFiManager.h>
#endif

// Valeurs par défaut si un ancien config.h ne définit pas les modules
#ifndef LDR_NUMERIQUE
#define LDR_NUMERIQUE 0
#define LDR_DO_SOMBRE HIGH
#endif
#ifndef MOD_ECLAIRAGE
#define MOD_ECLAIRAGE 1
#define MOD_CLIMAT    1
#define MOD_GAZ       1
#define MOD_INCENDIE  1
#define MOD_INTRUSION 1
#define MOD_PORTAIL   1
#define MOD_ARROSAGE  1
#define MOD_POUBELLE  1
#define MOD_WIFI      1
#endif
#ifndef POMPE_UNIQUE
#define POMPE_UNIQUE 0
#endif
#ifndef CAPTEUR_SOL
#define CAPTEUR_SOL 1
#endif
#ifndef SERIAL_TABLEAU
#define SERIAL_TABLEAU 0
#endif

// ---------------------------------------------------------------------
// Sujets MQTT
// ---------------------------------------------------------------------
const char* T_TELEMETRY = "smarthome/telemetry";
const char* T_STATE     = "smarthome/state";
const char* T_EVENT     = "smarthome/event";
const char* T_CMD       = "smarthome/cmd";
const char* T_CONFIG    = "smarthome/config";
const char* T_STATUS    = "smarthome/status";

// ---------------------------------------------------------------------
// Objets matériels
// ---------------------------------------------------------------------
WiFiClient   wifiClient;
PubSubClient mqtt(wifiClient);
Preferences  prefs;
MFRC522      rfid(PIN_RFID_SS, MFRC522::UNUSED_PIN);
DHT          dht(PIN_DHT, DHT11);
Servo        gateServo;
Servo        binServo;

// ---------------------------------------------------------------------
// Réseau : adresse du serveur et mot de passe MQTT
// (valeurs de config.h par défaut, modifiables depuis le portail Wi-Fi)
// ---------------------------------------------------------------------
char mqttHost[40] = MQTT_HOST;
char mqttPass[64] = MQTT_PASS;
uint16_t mqttPort = MQTT_PORT;
#if USE_WIFIMANAGER
WiFiManager wm;
WiFiManagerParameter wmHost("mqtt_host", "IP du serveur (vide = détection automatique)", "", 39);
// champ vide par défaut : le mot de passe enregistré n'est jamais réaffiché dans le portail
WiFiManagerParameter wmPass("mqtt_pass", "Mot de passe MQTT (vide = inchangé)", "", 63,
                            "type='password' autocomplete='off'");
#endif

// ---------------------------------------------------------------------
// Réglages (sauvegardés en flash)
// ---------------------------------------------------------------------
struct Settings {
  float tempOn    = DEF_TEMP_ON;
  float tempOff   = DEF_TEMP_OFF;
  int   lightDark = DEF_LIGHT_DARK;
  int   gasLimit  = DEF_GAS_LIMIT;
  int   binFull   = DEF_BIN_FULL;
  float binDepth  = DEF_BIN_DEPTH_CM;
  int   soilTarget= DEF_SOIL_TARGET;
  int   soilDry   = DEF_SOIL_DRY;
  int   waterHour = DEF_WATER_HOUR;
  int   waterMin  = DEF_WATER_MIN;
  String badges[MAX_BADGES];
  int   badgeCount = 0;
} cfg;

// ---------------------------------------------------------------------
// Mesures
// ---------------------------------------------------------------------
struct Sensors {
  float temp = NAN, hum = NAN;
  int   light = 0;      // %
  int   gas = 0;        // brut 0-4095
  int   soil = 0;       // %
  int   bin = 0;        // % de remplissage
  bool  flame = false;
  bool  motion = false;
} s;

// ---------------------------------------------------------------------
// États des équipements et modes
// ---------------------------------------------------------------------
struct State {
  bool lampSalon = false, lampCuisine = false, lampChambre = false, lampExt = false;
  bool lampBureau = false;        // LED du bureau : n'existe qu'avec le module Accès (PCF8574)
  bool fan = false, waterPump = false, firePump = false;
  bool gateOpen = false;
  bool binLidOpen = false;
  bool buzzer = false;            // buzzer allumé depuis l'application
  bool autoLights = true, autoExt = true, autoFan = true, autoWater = true;
  String scenario = "home";      // home | away | night
  bool alarmArmed = false;
  bool intrusion = false, gasAlarm = false, fire = false;
  bool binFullSent = false;
} st;

bool stateDirty = true;            // un changement à publier

// Minuteries
unsigned long bootMs = 0;
unsigned long tSecurity = 0, tRfid = 0, tComfort = 0, tWater = 0, tBin = 0,
              tPublish = 0, tConnect = 0;
unsigned long tSerial = 0;
unsigned long flameSinceMs = 0;
unsigned long firePumpStartMs = 0, firePumpStopMs = 0;
unsigned long waterStartMs = 0;
bool waterByAuto = false;              // pompe lancée par l'automatisme (sinon : à la main)
unsigned long waterPauseUntil = 0;     // pas de relance automatique avant cet instant
unsigned long gateOpenedMs = 0;
unsigned long binLidOpenedMs = 0, tBinLid = 0;
int  binLidAngle = 0, binLidTarget = 0;   // couvercle : angle actuel et visé (mouvement doux)
float binDistCm = -1;                     // dernière distance mesurée devant la poubelle
bool binByApproach = false;               // couvercle ouvert par une approche (et non par l'application)
int  lastWaterDay = -1;
int  deniedCount = 0;
bool darkNow = false;

// Buzzer
enum BuzzMode { BUZZ_OFF, BUZZ_SIREN };
BuzzMode buzzMode = BUZZ_OFF;
unsigned long beepUntilMs = 0;
unsigned long buzzerOnMs = 0;      // buzzer de l'application : arrêt auto après 30 s
unsigned long redUntilMs = 0;      // LED rouge brève (badge refusé)

// ---------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------
#ifndef WATER_RELAY_ACTIVE_LOW
#define WATER_RELAY_ACTIVE_LOW RELAY_ACTIVE_LOW
#endif
void relayWrite(int pin, bool on) {
  bool activeLow = (pin == PIN_RELAY_WATER) ? WATER_RELAY_ACTIVE_LOW : RELAY_ACTIVE_LOW;
  digitalWrite(pin, (on ^ activeLow) ? HIGH : LOW);
}

void markDirty() { stateDirty = true; }

// LED : broche directe (câblage actuel) ou PCF8574 (module Accès, MOD_ACCES 1)
#if MOD_ACCES
#define LED_OUT(pcf, pin, on) ledSet((pcf), (on))
#else
#define LED_OUT(pcf, pin, on) digitalWrite((pin), (on))
#endif

void publishEvent(const char* type, const char* level, const String& msg,
                  const char* source = "auto") {
  Serial.printf("[EVENT] %s (%s) %s\n", type, level, msg.c_str());
  if (!mqtt.connected()) return;
  JsonDocument d;
  d["type"] = type;
  d["level"] = level;      // critical | high | info
  d["message"] = msg;
  d["source"] = source;
  char buf[384];
  size_t n = serializeJson(d, buf);
  mqtt.publish(T_EVENT, (const uint8_t*)buf, n, false);
}

// ---------------------------------------------------------------------
// Actionneurs
// ---------------------------------------------------------------------
void applyOutputs() {
  LED_OUT(LED_SALON,   PIN_LED_SALON,   st.lampSalon);
  LED_OUT(LED_CUISINE, PIN_LED_CUISINE, st.lampCuisine);
  LED_OUT(LED_CHAMBRE, PIN_LED_CHAMBRE, st.lampChambre);
  LED_OUT(LED_EXT,     PIN_LED_EXT,     st.lampExt);
#if MOD_ACCES
  ledSet(LED_BUREAU, st.lampBureau);
#endif
  relayWrite(PIN_RELAY_FAN,   st.fan);
#if POMPE_UNIQUE
  relayWrite(PIN_RELAY_WATER, st.waterPump || st.firePump);   // même pompe pour les deux
#else
  relayWrite(PIN_RELAY_WATER, st.waterPump);
  relayWrite(PIN_RELAY_FIRE,  st.firePump);
#endif
  bool alarm = st.fire || st.gasAlarm || st.intrusion;
#if MOD_ACCES
  ledSet(LED_ROUGE, alarm || (millis() < redUntilMs) || accesLedRouge());
#else
  digitalWrite(PIN_LED_RED, alarm || (millis() < redUntilMs));
#endif
}

// ---------------------------------------------------------------------
// Buzzer : chaque déclenchement est journalisé AVANT le son
// (moniteur série « [BUZZER] » + événement dans le journal de l'application)
// ---------------------------------------------------------------------
void logBuzzer(const String& reason, const char* source = "auto") {
  Serial.printf("[BUZZER] %s\n", reason.c_str());
  publishEvent("buzzer", "info", "Buzzer : " + reason, source);
}
void shortBeep(unsigned long ms, const char* reason, const char* source = "auto");
void beepTimes(int count, const char* reason, const char* source = "auto");

// Couvercle de la poubelle : fixe l'angle visé, taskBinLid() y va en douceur
void setBinLid(bool open, const char* source) {
  if (!MOD_COUVERCLE) return;
  if (open) binLidOpenedMs = millis();        // une nouvelle demande prolonge l'ouverture
  if (st.binLidOpen == open) return;
  st.binLidOpen = open;
#ifdef BIN_BEEP_COUNT
  if (open && BIN_BEEP_COUNT > 0) beepTimes(BIN_BEEP_COUNT, "ouverture de la poubelle", source);   // bip bip bip
#endif
  binLidTarget = open ? BIN_LID_OPEN_DEG : BIN_LID_CLOSED_DEG;
  publishEvent(open ? "bin_open" : "bin_close", "info",
               open ? "Poubelle ouverte" : "Poubelle fermée", source);
  markDirty();
}

void taskBinLid(unsigned long now) {
  // millis() et non « now » : binLidOpenedMs peut avoir été mis à jour plus tard dans ce même tour de boucle
  if (st.binLidOpen && millis() - binLidOpenedMs >= BIN_LID_AUTO_CLOSE_MS) setBinLid(false, "auto");
  if (binLidAngle == binLidTarget) return;
#ifndef BIN_LID_STEP_CLOSE_MS
#define BIN_LID_STEP_CLOSE_MS BIN_LID_STEP_MS
#endif
  unsigned long step = st.binLidOpen ? BIN_LID_STEP_MS : BIN_LID_STEP_CLOSE_MS;
  if (step == 0) binLidAngle = binLidTarget;
  else if (now - tBinLid < step) return;
  else binLidAngle += (binLidTarget > binLidAngle) ? 1 : -1;
  tBinLid = now;
  binServo.write(binLidAngle);
}

void setGate(bool open, const char* source) {
  if (!MOD_PORTAIL) return;                   // portail pas encore câblé
  if (st.fire && !open) return;               // jamais fermer pendant un incendie
  if (st.gateOpen == open) { if (open) gateOpenedMs = millis(); return; }
  st.gateOpen = open;
  gateServo.write(open ? SERVO_OPEN_DEG : SERVO_CLOSED_DEG);
  if (open) gateOpenedMs = millis();
  publishEvent(open ? "gate_open" : "gate_close", "info",
               open ? "Portail ouvert" : "Portail fermé", source);
  markDirty();
}

void setWaterPump(bool on, const char* source, const String& why) {
  if (!MOD_ARROSAGE) return;                  // pompe d'arrosage pas encore câblée
  if (on && st.fire) return;                  // l'eau va à l'extinction
  if (st.waterPump == on) return;
  st.waterPump = on;
  if (on) { waterStartMs = millis(); waterByAuto = strcmp(source, "auto") == 0; }
  // arrêt à la main en mode auto : l'automatisme attend avant de relancer
  if (!on && strcmp(source, "auto") != 0) waterPauseUntil = millis() + WATER_PAUSE_MS;
  publishEvent(on ? "water_start" : "water_stop", "info", why, source);
  markDirty();
}

void shortBeep(unsigned long ms, const char* reason, const char* source) {
  logBuzzer(reason, source);
  beepUntilMs = millis() + ms;
}

// Série de bips courts (ouverture de la poubelle)
#ifndef BIN_BEEP_MS
#define BIN_BEEP_MS 120
#endif
int beepsLeft = 0;
unsigned long beepPhaseMs = 0;
void beepTimes(int count, const char* reason, const char* source) {
  logBuzzer(String(reason) + " (" + count + " bips)", source);
  beepsLeft = count; beepPhaseMs = millis();
}

void updateBuzzer() {
  unsigned long now = millis();
  bool on = false;
  if (buzzMode == BUZZ_SIREN) on = (now / 300) % 2 == 0;   // sirène 300 ms
  if (now < beepUntilMs) on = true;
  if (beepsLeft > 0) {
    unsigned long t = now - beepPhaseMs;
    if (t < BIN_BEEP_MS) on = true;                                   // bip
    else if (t >= 2 * BIN_BEEP_MS) { beepsLeft--; beepPhaseMs = now; } // silence terminé : bip suivant
  }
  if (st.buzzer) {
    if (now - buzzerOnMs >= 30000UL) { st.buzzer = false; markDirty(); }   // oublié allumé : on coupe
    else on = true;
  }
  digitalWrite(PIN_BUZZER, on);
}

void updateSiren() {
  BuzzMode want = (st.fire || st.gasAlarm || st.intrusion) ? BUZZ_SIREN : BUZZ_OFF;
  if (want == BUZZ_SIREN && buzzMode != BUZZ_SIREN) {
    String why;
    if (st.fire)      why += "incendie ";
    if (st.gasAlarm)  why += "fumée ou gaz ";
    if (st.intrusion) why += "intrusion ";
    why.trim();
    logBuzzer("sirène déclenchée (" + why + ")");
  } else if (want == BUZZ_OFF && buzzMode == BUZZ_SIREN) {
    Serial.println("[BUZZER] sirène arrêtée");
  }
  buzzMode = want;
}

// ---------------------------------------------------------------------
// Lecture des capteurs
// ---------------------------------------------------------------------
int readLightPct() {
#if LDR_NUMERIQUE
  // module DO tout ou rien : 0 % = nuit, 100 % = jour (le seuil se règle avec la vis bleue)
  return digitalRead(PIN_LDR) == LDR_DO_SOMBRE ? 0 : 100;
#else
  // LDR vers 3,3 V et 10k vers GND : plus il fait clair, plus la tension monte
  return constrain(map(analogRead(PIN_LDR), 0, 4095, 0, 100), 0, 100);
#endif
}

int readSoilPct() {
  // moyenne de 16 lectures + lissage : évite qu'une valeur qui saute autour du
  // seuil remette sans arrêt à zéro le délai de confirmation « sol sec »
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(PIN_SOIL);
  static float filt = -1;
  float raw = sum / 16.0f;
  filt = (filt < 0) ? raw : filt * 0.7f + raw * 0.3f;
  return constrain(map((long)filt, SOIL_RAW_DRY, SOIL_RAW_WET, 0, 100), 0, 100);
}

float readDistanceCm() {
  digitalWrite(PIN_US_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  unsigned long us = pulseIn(PIN_US_ECHO, HIGH, 25000UL);  // 25 ms max (~4 m)
  if (us == 0) return -1;
  return us / 58.0f;
}

bool readFlame() {
  bool v = digitalRead(PIN_FLAME);
  return FLAME_ACTIVE_LOW ? !v : v;
}

// ---------------------------------------------------------------------
// Tâche sécurité (100 ms) : incendie, gaz, intrusion
// ---------------------------------------------------------------------
void taskSecurity() {
  unsigned long now = millis();
  bool warm = (now - bootMs) > WARMUP_MS;

  // --- Incendie (module M5) ---
  if (MOD_INCENDIE) {
    s.flame = readFlame();
    if (s.flame) {
      if (flameSinceMs == 0) flameSinceMs = now;
    } else {
      flameSinceMs = 0;
    }
    bool fireNow = s.flame && (now - flameSinceMs >= FLAME_CONFIRM_MS);

    if (fireNow && !st.fire) {
      st.fire = true;
      setWaterPump(false, "auto", "Arrosage coupé : incendie");
      setGate(true, "auto");                    // évacuation
      st.firePump = true; firePumpStartMs = now; firePumpStopMs = 0;
      publishEvent("fire", "critical", "Incendie détecté : pompe d'extinction en marche");
      markDirty();
    }
    if (st.fire) {
      // cycles : 30 s de pompe, 5 s de pause, tant que la flamme est là
      if (st.firePump && now - firePumpStartMs >= FIRE_PUMP_MAX_MS) {
        st.firePump = false; firePumpStopMs = now; markDirty();
      } else if (!st.firePump && s.flame && firePumpStopMs &&
                 now - firePumpStopMs >= FIRE_PUMP_REST_MS) {
        st.firePump = true; firePumpStartMs = now; markDirty();
      }
      // fin : plus de flamme depuis au moins 10 s et pompe arrêtée
      static unsigned long noFlameSince = 0;
      if (!s.flame) {
        if (noFlameSince == 0) noFlameSince = now;
        if (now - noFlameSince > 10000UL) {
          st.fire = false; st.firePump = false; noFlameSince = 0;
          publishEvent("fire_end", "info", "Plus de flamme détectée");
          markDirty();
        }
      } else {
        noFlameSince = 0;
      }
    }
  }   // fin MOD_INCENDIE

  // --- Gaz (module M4) ---
  if (MOD_GAZ) {
    // MQ-2 bruité : moyenne de 16 lectures, puis lissage (évite les sauts et les fausses alarmes)
    long sum = 0;
    for (int i = 0; i < 16; i++) sum += analogRead(PIN_MQ2);
    static float gasFilt = -1;
    float raw = sum / 16.0f;
    gasFilt = (gasFilt < 0) ? raw : gasFilt * 0.8f + raw * 0.2f;
    s.gas = (int)(gasFilt + 0.5f);
  }
  if (MOD_GAZ && warm) {
    if (!st.gasAlarm && s.gas > cfg.gasLimit) {
      st.gasAlarm = true;
      st.fan = true;                            // ventilateur en marche pour évacuer la fumée / le gaz
      publishEvent("gas", "critical", "Détection de fumée ou de gaz (MQ-2, valeur " + String(s.gas) + ") : ventilateur en marche");
      markDirty();
    } else if (st.gasAlarm && s.gas < cfg.gasLimit * 0.85) {   // hystérésis 15 %
      st.gasAlarm = false;
      st.fan = false;                           // en auto, le climat le relancera s'il fait chaud
      publishEvent("gas_end", "info", "Fin de la détection de fumée ou de gaz : niveau revenu à la normale");
      markDirty();
    }
  }

  // --- Intrusion (module M6) ---
  if (MOD_INTRUSION) {
    s.motion = digitalRead(PIN_PIR);
    // journal du détecteur : une ligne à chaque changement d'état
    static bool lastMotion = false;
    static unsigned long motionSince = 0;
    if (s.motion != lastMotion) {
      const char* etat = !warm ? "stabilisation en cours, ignoré"
                       : st.alarmArmed ? "maison ARMÉE" : "maison désarmée, pas d'alarme";
      if (s.motion) {
        Serial.printf("[PIR] mouvement détecté sur G%d (%s)\n", PIN_PIR, etat);
      } else {
        Serial.printf("[PIR] plus de mouvement (signal resté actif %lu s)\n", (now - motionSince) / 1000);
      }
      motionSince = now;
      lastMotion = s.motion;
    }
  }
  if (MOD_INTRUSION && warm && st.alarmArmed && s.motion && !st.intrusion) {
    st.intrusion = true;
    Serial.println("[PIR] ALARME INTRUSION : sirène + toutes les lampes (Acquitter ou scénario Maison pour arrêter)");
    st.lampSalon = st.lampCuisine = st.lampChambre = st.lampExt = true;
    if (MOD_ACCES) st.lampBureau = true;
    publishEvent("intrusion", "high", "Mouvement détecté maison armée");
    markDirty();
  }

  updateSiren();
}

// ---------------------------------------------------------------------
// Tâche RFID (200 ms)
// ---------------------------------------------------------------------
String uidToString(const MFRC522::Uid& u) {
  String out;
  for (byte i = 0; i < u.size; i++) {
    if (u.uidByte[i] < 0x10) out += "0";
    out += String(u.uidByte[i], HEX);
    if (i < u.size - 1) out += ":";
  }
  out.toUpperCase();
  return out;
}

bool badgeAllowed(const String& uid) {
  for (int i = 0; i < cfg.badgeCount; i++)
    if (cfg.badges[i].equalsIgnoreCase(uid)) return true;
  return false;
}

void taskRfid() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  String uid = uidToString(rfid.uid);
  rfid.PICC_HaltA();
  Serial.printf("[RFID] badge %s\n", uid.c_str());

  if (badgeAllowed(uid)) {
    deniedCount = 0;
    LED_OUT(LED_VERTE, PIN_LED_GREEN, HIGH);
    shortBeep(80, "badge accepté", "badge");
    setGate(true, "badge");
    publishEvent("access_granted", "info", "Accès accordé au badge " + uid, "badge");
  } else {
    deniedCount++;
    shortBeep(600, "badge refusé", "badge");
    redUntilMs = millis() + 1500;
    publishEvent("access_denied", "info", "Badge inconnu " + uid, "badge");
    if (deniedCount >= 3) {
      publishEvent("access_attempt", "high", "3 badges refusés de suite au portail", "badge");
      deniedCount = 0;
    }
  }
}

// ---------------------------------------------------------------------
// Tâche confort (1 s) : éclairage et ventilateur
// ---------------------------------------------------------------------
void taskComfort() {
  if (MOD_ECLAIRAGE) s.light = readLightPct();
  if (MOD_CLIMAT) {
    float t = dht.readTemperature();
    float h = dht.readHumidity();
    if (!isnan(t)) s.temp = t;
    if (!isnan(h)) s.hum = h;
  }

  // Nuit avec hystérésis pour éviter le clignotement
  if (!darkNow && s.light < cfg.lightDark) darkNow = true;
  else if (darkNow && s.light > cfg.lightDark + DEF_LIGHT_HYST) darkNow = false;

  if (MOD_ECLAIRAGE && !st.intrusion) {
    if (st.autoLights && st.scenario == "home") {
      bool want = darkNow;
      if (st.lampSalon != want || st.lampCuisine != want || st.lampChambre != want ||
          (MOD_ACCES && st.lampBureau != want)) {
        st.lampSalon = st.lampCuisine = st.lampChambre = want;
        if (MOD_ACCES) st.lampBureau = want;
        markDirty();
      }
    }
    if (st.autoExt) {
      bool want = darkNow || st.scenario == "night";
      if (st.lampExt != want) { st.lampExt = want; markDirty(); }
    }
  }

  if (MOD_CLIMAT && st.autoFan && !isnan(s.temp)) {
    if (!st.fan && s.temp >= cfg.tempOn)  { st.fan = true;  markDirty(); }
    if (st.fan  && s.temp <= cfg.tempOff && !st.gasAlarm) { st.fan = false; markDirty(); }
  }

  // LED verte : s'éteint une fois le portail refermé
#if MOD_ACCES
  if (!st.gateOpen && !porteEstOuverte()) ledSet(LED_VERTE, false);   // partagée avec la porte du salon
#else
  if (!st.gateOpen) digitalWrite(PIN_LED_GREEN, LOW);
#endif
}

// ---------------------------------------------------------------------
// Tâche arrosage (1 s)
// ---------------------------------------------------------------------
void taskWater() {
  s.soil = CAPTEUR_SOL ? readSoilPct() : 0;  // sans capteur : sol considéré sec
  unsigned long now = millis();
  static unsigned long drySince = 0;          // depuis quand le sol est vu sec

  // sécurité : jamais plus de 2 minutes
  if (st.waterPump && now - waterStartMs >= WATER_MAX_MS) {
    setWaterPump(false, "auto", "Arrosage arrêté : durée maximale atteinte");
    if (CAPTEUR_SOL) {
      waterPauseUntil = now + WATER_PAUSE_MS;
      publishEvent("water_skip", "info",
                   "Sol toujours sec après 2 min (" + String(s.soil) + " %) : pause de 2 min, vérifiez le capteur et l'eau");
    }
  }
  // objectif atteint (arrosage automatique seulement : un arrosage manuel va
  // jusqu'à l'arrêt demandé ou aux 2 min de sécurité)
  if (CAPTEUR_SOL && st.waterPump && waterByAuto && s.soil >= cfg.soilTarget) {
    setWaterPump(false, "auto", "Arrosage terminé : humidité visée atteinte");
  }

  if (!st.autoWater) { drySince = 0; return; }

#if CAPTEUR_SOL
  // Mode auto avec capteur : arrosage déclenché par l'humidité du sol, à toute heure.
  // Démarre sous « Sol sec » (vu 10 s de suite), s'arrête à « Humidité visée ».
  if (st.waterPump || st.fire || (long)(now - waterPauseUntil) < 0) { drySince = 0; return; }
  if (s.soil < cfg.soilDry) {
    if (drySince == 0) drySince = now;
    if (now - drySince >= WATER_DRY_CONFIRM_MS) {
      drySince = 0;
      setWaterPump(true, "auto", "Sol sec (" + String(s.soil) + " %) : arrosage automatique démarré");
    }
  } else {
    drySince = 0;
  }
#else
  // Mode auto sans capteur : arrosage programmé à heure fixe
  struct tm ti;
  if (!getLocalTime(&ti, 10)) return;         // heure pas encore connue
  if (ti.tm_hour == cfg.waterHour && ti.tm_min == cfg.waterMin &&
      ti.tm_yday != lastWaterDay) {
    lastWaterDay = ti.tm_yday;
    setWaterPump(true, "auto", "Arrosage programmé démarré");
  }
#endif
}

// ---------------------------------------------------------------------
// Tâche poubelle (2 s)
// ---------------------------------------------------------------------
// Ultrason devant la poubelle : ouverture à l'approche (BIN_US_APPROCHE 1)
void taskBinApproach() {
  static int seen = 0, absent = 0;
  float d = readDistanceCm();
  binDistCm = d;
  bool near = d > 0 && d < BIN_SEUIL_OUVERTURE_CM;
  bool stay = d > 0 && d < BIN_SEUIL_MAINTIEN_CM;
  if (!st.binLidOpen) {
    seen = near ? seen + 1 : 0;               // 2 mesures de suite : pas de faux déclenchement
    if (seen >= 2) {
      seen = 0; absent = 0; binByApproach = true;
      Serial.printf("[POUBELLE] personne à %.0f cm : ouverture\n", d);
      setBinLid(true, "auto");
    }
    return;
  }
  if (stay) { absent = 0; binLidOpenedMs = millis(); return; }   // quelqu'un est là : reste ouverte
  if (binByApproach && ++absent >= BIN_ABSENCES_FERMETURE) {
    absent = 0; binByApproach = false;
    Serial.println("[POUBELLE] personne partie : fermeture");
    setBinLid(false, "auto");
  }
}

void taskBin() {
  float d = readDistanceCm();
  if (d < 0) return;                          // pas d'écho
  float fill = (1.0f - d / cfg.binDepth) * 100.0f;
  s.bin = constrain((int)fill, 0, 100);
  if (s.bin >= cfg.binFull && !st.binFullSent) {
    st.binFullSent = true;
    publishEvent("bin_full", "info", "Poubelle pleine (" + String(s.bin) + " %)");
  } else if (s.bin < cfg.binFull - 15) {
    st.binFullSent = false;
  }
}

// ---------------------------------------------------------------------
// Scénarios
// ---------------------------------------------------------------------
void applyScenario(const String& name, const char* source) {
  if (name == "away") {
    st.scenario = "away";
    st.lampSalon = st.lampCuisine = st.lampChambre = st.lampBureau = false;
    st.alarmArmed = true;
    setGate(false, source);
  } else if (name == "night") {
    st.scenario = "night";
    st.lampSalon = st.lampCuisine = st.lampChambre = st.lampBureau = false;
    st.lampExt = true;
    st.alarmArmed = true;
    setGate(false, source);
  } else if (name == "home") {
    st.scenario = "home";
    st.alarmArmed = false;
    st.intrusion = false;
    st.lampSalon = true;                       // entrée éclairée
    if (darkNow) st.lampCuisine = st.lampChambre = true;
  } else {
    return;
  }
  publishEvent("scenario", "info", "Scénario " + st.scenario + " activé", source);
  updateSiren();
  markDirty();
}

// ---------------------------------------------------------------------
// Réglages : flash et MQTT
// ---------------------------------------------------------------------
void saveSettings() {
  prefs.begin("smarthome", false);
  prefs.putFloat("tOn", cfg.tempOn);   prefs.putFloat("tOff", cfg.tempOff);
  prefs.putInt("light", cfg.lightDark); prefs.putInt("gas", cfg.gasLimit);
  prefs.putInt("binF", cfg.binFull);   prefs.putFloat("binD", cfg.binDepth);
  prefs.putInt("soilT", cfg.soilTarget); prefs.putInt("soilD", cfg.soilDry);
  prefs.putInt("wH", cfg.waterHour);   prefs.putInt("wM", cfg.waterMin);
  String all;
  for (int i = 0; i < cfg.badgeCount; i++) { if (i) all += ","; all += cfg.badges[i]; }
  prefs.putString("badges", all);
  prefs.end();
}

void loadSettings() {
  prefs.begin("smarthome", true);
  cfg.tempOn    = prefs.getFloat("tOn", DEF_TEMP_ON);
  cfg.tempOff   = prefs.getFloat("tOff", DEF_TEMP_OFF);
  cfg.lightDark = prefs.getInt("light", DEF_LIGHT_DARK);
  cfg.gasLimit  = prefs.getInt("gas", DEF_GAS_LIMIT);
  cfg.binFull   = prefs.getInt("binF", DEF_BIN_FULL);
  cfg.binDepth  = prefs.getFloat("binD", DEF_BIN_DEPTH_CM);
  cfg.soilTarget= prefs.getInt("soilT", DEF_SOIL_TARGET);
  cfg.soilDry   = prefs.getInt("soilD", DEF_SOIL_DRY);
  cfg.waterHour = prefs.getInt("wH", DEF_WATER_HOUR);
  cfg.waterMin  = prefs.getInt("wM", DEF_WATER_MIN);
  String all    = prefs.getString("badges", "");
  prefs.end();
  cfg.badgeCount = 0;
  int start = 0;
  while (start < (int)all.length() && cfg.badgeCount < MAX_BADGES) {
    int comma = all.indexOf(',', start);
    if (comma < 0) comma = all.length();
    String b = all.substring(start, comma); b.trim();
    if (b.length()) cfg.badges[cfg.badgeCount++] = b;
    start = comma + 1;
  }
}

void handleConfig(JsonDocument& d) {
  if (d["tempOn"].is<float>())     cfg.tempOn     = d["tempOn"];
  if (d["tempOff"].is<float>())    cfg.tempOff    = d["tempOff"];
  if (d["lightDark"].is<int>())    cfg.lightDark  = d["lightDark"];
  if (d["gasLimit"].is<int>())     cfg.gasLimit   = d["gasLimit"];
  if (d["binFull"].is<int>())      cfg.binFull    = d["binFull"];
  if (d["binDepth"].is<float>())   cfg.binDepth   = d["binDepth"];
  if (d["soilTarget"].is<int>())   cfg.soilTarget = d["soilTarget"];
  if (d["soilDry"].is<int>())      cfg.soilDry    = d["soilDry"];
  if (d["waterHour"].is<int>())    cfg.waterHour  = d["waterHour"];
  if (d["waterMin"].is<int>())     cfg.waterMin   = d["waterMin"];
  if (d["badges"].is<JsonArray>()) {
    cfg.badgeCount = 0;
    for (JsonVariant v : d["badges"].as<JsonArray>()) {
      if (cfg.badgeCount >= MAX_BADGES) break;
      cfg.badges[cfg.badgeCount++] = v.as<String>();
    }
  }
#if MOD_ACCES
  if (d["door_code"].is<const char*>()) {
    if (accesChangerCode(d["door_code"])) Serial.println("[ACCES] code de la porte changé");
    else Serial.println("[ACCES] code de la porte refusé (4 à 6 chiffres)");
  }
#endif
  saveSettings();
  Serial.printf("[CONFIG] reçue, %d badge(s) autorisé(s)\n", cfg.badgeCount);
}

// ---------------------------------------------------------------------
// Commandes reçues
// ---------------------------------------------------------------------
bool* lampByName(const String& n) {
  if (n == "lamp_salon")   return &st.lampSalon;
  if (n == "lamp_cuisine") return &st.lampCuisine;
  if (n == "lamp_chambre") return &st.lampChambre;
  if (n == "lamp_ext")     return &st.lampExt;
  if (n == "lamp_bureau" && MOD_ACCES) return &st.lampBureau;
  return nullptr;
}

// Module nécessaire à une commande (nullptr = toujours disponible)
const char* moduleMissing(const String& action, const String& target) {
  if ((target.startsWith("lamp_") || target == "lights" || target == "ext") && !MOD_ECLAIRAGE) return "éclairage (M2)";
  if (target == "fan" && !MOD_CLIMAT) return "climat (M3)";
  if ((target == "water_pump" || target == "water" || action == "water") && !MOD_ARROSAGE) return "arrosage (M8)";
  if (action == "gate" && !MOD_PORTAIL) return "portail (M7)";
  if (action == "bin" && !MOD_COUVERCLE) return "couvercle de poubelle (M9)";
  if ((action == "door" || target == "lamp_bureau") && !MOD_ACCES) return "accès / porte du salon (v2)";
  return nullptr;
}

void handleCommand(JsonDocument& d) {
  String action = d["action"] | "";
  String target = d["target"] | "";
  String by     = d["by"] | "app";
  const char* src = "app";

  if (const char* missing = moduleMissing(action, target)) {
    publishEvent("module_missing", "info", String("Commande ignorée : module ") + missing + " non installé", src);
    return;
  }

  if (action == "set") {
    bool v = d["value"] | false;
    if (bool* lamp = lampByName(target)) {
      *lamp = v;
      // une commande manuelle passe la zone en mode manuel
      if (target == "lamp_ext") st.autoExt = false; else st.autoLights = false;
      markDirty();
    } else if (target == "fan") {
      if (!v && st.gasAlarm) return;          // on ne coupe pas le ventilateur pendant une alarme gaz
      st.fan = v; st.autoFan = false; markDirty();
    } else if (target == "buzzer") {
      if (v && !st.buzzer) logBuzzer("activé depuis l'application par " + by, src);
      st.buzzer = v; buzzerOnMs = millis(); markDirty();
    } else if (target == "water_pump") {
      setWaterPump(v, src, v ? "Arrosage manuel démarré" : "Arrosage manuel arrêté");
    }
  } else if (action == "mode") {
    bool isAuto = String(d["value"] | "auto") == "auto";
    if (target == "lights")     st.autoLights = isAuto;
    else if (target == "ext")   st.autoExt = isAuto;
    else if (target == "fan")   st.autoFan = isAuto;
    else if (target == "water") st.autoWater = isAuto;
    markDirty();
  } else if (action == "scenario") {
    applyScenario(d["value"] | "", src);
  } else if (action == "gate") {
    setGate(String(d["value"] | "open") == "open", src);
  } else if (action == "bin") {
    binByApproach = false;                   // commande de l'application : fermeture auto après 10 s
    setBinLid(String(d["value"] | "open") == "open", src);
  } else if (action == "water") {
    setWaterPump(true, src, "Arrosage lancé depuis l'application");
#if MOD_ACCES
  } else if (action == "door") {
    if (String(d["value"] | "") == "open") porteOuvrir("app");
    else porteFermer("app");
#endif
  } else if (action == "ack") {
    // acquittement de l'intrusion (incendie et gaz restent tant que le danger existe)
    if (st.intrusion) {
      st.intrusion = false;
      publishEvent("intrusion_ack", "info", "Alarme intrusion acquittée par " + by, src);
    }
    updateSiren();
    markDirty();
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int len) {
  JsonDocument d;
  if (deserializeJson(d, payload, len)) {
    Serial.println("[MQTT] JSON invalide ignoré");
    return;
  }
  if (strcmp(topic, T_CMD) == 0)         handleCommand(d);
  else if (strcmp(topic, T_CONFIG) == 0) handleConfig(d);
}

// ---------------------------------------------------------------------
// Publication
// ---------------------------------------------------------------------
void publishTelemetry() {
  JsonDocument d;
  // seules les mesures des modules installés sont envoyées
  if (MOD_CLIMAT && !isnan(s.temp)) d["temp"] = round(s.temp * 10) / 10.0;
  if (MOD_CLIMAT && !isnan(s.hum))  d["hum"]  = (int)round(s.hum);
  if (MOD_ECLAIRAGE) d["light"] = s.light;
  if (MOD_ECLAIRAGE && LDR_NUMERIQUE) d["lightDigital"] = 1;   // l'application affiche Jour / Nuit
  if (MOD_GAZ)       d["gas"]   = s.gas;
  if (MOD_ARROSAGE && CAPTEUR_SOL) d["soil"] = s.soil;
  if (MOD_POUBELLE && !BIN_US_APPROCHE) d["bin"] = s.bin;   // en mode approche, pas de remplissage
  if (MOD_INCENDIE)  d["flame"] = s.flame;
  if (MOD_INTRUSION) d["motion"] = s.motion;
  d["uptime"] = (millis() - bootMs) / 1000;
  char buf[256];
  size_t n = serializeJson(d, buf);
  mqtt.publish(T_TELEMETRY, (const uint8_t*)buf, n, false);
}

void publishState() {
  JsonDocument d;
  d["lamp_salon"] = st.lampSalon;   d["lamp_cuisine"] = st.lampCuisine;
  d["lamp_chambre"] = st.lampChambre; d["lamp_ext"] = st.lampExt;
  d["fan"] = st.fan; d["water_pump"] = st.waterPump; d["fire_pump"] = st.firePump;
  d["gate"] = st.gateOpen ? "open" : "closed";
  d["bin_lid"] = st.binLidOpen ? "open" : "closed";
  d["buzzer"] = st.buzzer;
#if MOD_ACCES
  d["lamp_bureau"] = st.lampBureau;
  d["door"] = porteEtat();         // fermee | ouverte | bloquee | urgence
#endif
  JsonObject m = d["modes"].to<JsonObject>();
  m["lights"] = st.autoLights ? "auto" : "manual";
  m["ext"]    = st.autoExt    ? "auto" : "manual";
  m["fan"]    = st.autoFan    ? "auto" : "manual";
  m["water"]  = st.autoWater  ? "auto" : "manual";
  d["scenario"] = st.scenario;
  d["armed"] = st.alarmArmed;
  JsonObject a = d["alarms"].to<JsonObject>();
  a["fire"] = st.fire; a["gas"] = st.gasAlarm; a["intrusion"] = st.intrusion;
  // modules câblés et activés dans config.h : l'application grise les autres
  JsonObject mo = d["modules"].to<JsonObject>();
  mo["eclairage"] = (bool)MOD_ECLAIRAGE; mo["climat"] = (bool)MOD_CLIMAT;
  mo["gaz"] = (bool)MOD_GAZ;             mo["incendie"] = (bool)MOD_INCENDIE;
  mo["intrusion"] = (bool)MOD_INTRUSION; mo["portail"] = (bool)MOD_PORTAIL;
  mo["arrosage"] = (bool)MOD_ARROSAGE;   mo["poubelle"] = (bool)MOD_POUBELLE;
  mo["couvercle"] = (bool)MOD_COUVERCLE;
  mo["acces"] = (bool)MOD_ACCES;
  char buf[768];
  size_t n = serializeJson(d, buf);
  mqtt.publish(T_STATE, (const uint8_t*)buf, n, true);   // message conservé
  stateDirty = false;
}

// ---------------------------------------------------------------------
// Réglages réseau enregistrés (portail WiFiManager)
// ---------------------------------------------------------------------
void loadNetConfig() {
  Preferences p;
  if (p.begin("net", true)) {                  // absent au premier démarrage : valeurs de config.h
    p.getString("host", MQTT_HOST).toCharArray(mqttHost, sizeof(mqttHost));
    p.getString("pass", MQTT_PASS).toCharArray(mqttPass, sizeof(mqttPass));
    p.end();
  }
}

#if USE_WIFIMANAGER
// Bouton « Save » du portail
void onPortalSave() {
  if (strlen(wmHost.getValue())) strlcpy(mqttHost, wmHost.getValue(), sizeof(mqttHost));
  if (strlen(wmPass.getValue())) strlcpy(mqttPass, wmPass.getValue(), sizeof(mqttPass));
  Preferences p;
  p.begin("net", false);
  p.putString("host", mqttHost);
  p.putString("pass", mqttPass);
  p.end();
  mqtt.disconnect();
  mqtt.setServer(mqttHost, mqttPort);
  Serial.printf("[WIFI] réglages enregistrés : serveur %s (saisi : \"%s\")\n", mqttHost, wmHost.getValue());
}

// BOOT maintenu 5 s : oublie le Wi-Fi et redémarre sur le portail
void taskWifiReset() {
  static unsigned long pressedAt = 0;
  if (digitalRead(PIN_WIFI_RESET) != LOW) { pressedAt = 0; return; }
  if (!pressedAt) { pressedAt = millis(); return; }
  if (millis() - pressedAt > 5000UL) {
    Serial.println("[WIFI] BOOT maintenu 5 s : Wi-Fi oublié, redémarrage sur le portail");
    wm.resetSettings();
    delay(300);
    ESP.restart();
  }
}
#endif

// ---------------------------------------------------------------------
// Découverte du serveur : question diffusée sur le réseau local, le serveur
// Node.js répond « SMARTHOME_SERVER <port MQTT> ». Bloque 0,6 s au plus.
// ---------------------------------------------------------------------
bool discoverServer() {
  WiFiUDP udp;
  if (!udp.begin(DISCOVERY_PORT + 1)) return false;
  IPAddress targets[] = { WiFi.broadcastIP(), IPAddress(255, 255, 255, 255) };
  for (IPAddress& ip : targets) {
    udp.beginPacket(ip, DISCOVERY_PORT);
    udp.print("SMARTHOME_DISCOVER");
    udp.endPacket();
  }
  unsigned long t0 = millis();
  while (millis() - t0 < 600) {
    if (udp.parsePacket() > 0) {
      char buf[48] = {0};
      udp.read(buf, sizeof(buf) - 1);
      int port = 0;
      if (sscanf(buf, "SMARTHOME_SERVER %d", &port) == 1 && port > 0 && port < 65536) {
        String ip = udp.remoteIP().toString();
        if (ip != mqttHost || port != mqttPort) {
          strlcpy(mqttHost, ip.c_str(), sizeof(mqttHost));
          mqttPort = port;
          Preferences p;                       // gardé en secours pour le prochain démarrage
          p.begin("net", false);
          p.putString("host", mqttHost);
          p.end();
          Serial.printf("[DECOUVERTE] serveur SmartHome trouvé : %s:%d\n", mqttHost, mqttPort);
        }
        udp.stop();
        return true;
      }
    }
    delay(10);
  }
  udp.stop();
  Serial.printf("[DECOUVERTE] pas de réponse, essai avec l'IP enregistrée %s\n", mqttHost);
  return false;
}

// ---------------------------------------------------------------------
// Connexions (non bloquantes)
// ---------------------------------------------------------------------
void taskConnect() {
  if (WiFi.status() != WL_CONNECTED) {
#if USE_WIFIMANAGER
    if (wm.getConfigPortalActive()) return;    // le portail gère la connexion
    if (!wm.getWiFiIsSaved()) {                // jamais configuré : on rouvre le portail
      Serial.printf("[WIFI] aucun Wi-Fi enregistré : portail « %s » rouvert\n", WM_AP_NAME);
      wm.startConfigPortal(WM_AP_NAME, WM_AP_PASS);
      return;
    }
#endif
    static unsigned long lastTry = millis();   // laisse le temps à la connexion du setup
    if (millis() - lastTry > 10000UL) {
      lastTry = millis();
      Serial.println("[WIFI] connexion...");
      WiFi.disconnect();
#if USE_WIFIMANAGER
      WiFi.begin();                            // identifiants enregistrés par le portail
#else
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
#endif
    }
    return;
  }
  if (!mqtt.connected()) {
    discoverServer();
    mqtt.setServer(mqttHost, mqttPort);
    Serial.printf("[MQTT] connexion à %s:%d...\n", mqttHost, mqttPort);
    // testament : le serveur saura que la carte a disparu
    // identifiants obligatoires : le broker refuse les connexions anonymes
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, mqttPass, T_STATUS, 1, true, "offline")) {
      Serial.println("[MQTT] connecté");
      mqtt.publish(T_STATUS, "online", true);
      mqtt.subscribe(T_CMD);
      mqtt.subscribe(T_CONFIG);
      markDirty();
    } else {
      Serial.printf("[MQTT] échec, code %d\n", mqtt.state());
      if (mqtt.state() == 4 || mqtt.state() == 5)
        Serial.println("[MQTT] identifiants refusés : vérifiez le mot de passe MQTT (portail Wi-Fi ou config.h)");
    }
  }
}

// ---------------------------------------------------------------------
// Tableau de bord du moniteur série (tester un module sans l'application)
// ---------------------------------------------------------------------
void printTableau() {
  Serial.print("[TABLEAU]");
  if (MOD_ECLAIRAGE) {
    if (LDR_NUMERIQUE) Serial.printf(" lumière %s (DO G%d = %s)", darkNow ? "nuit" : "jour", PIN_LDR, digitalRead(PIN_LDR) ? "HIGH" : "LOW");
    else               Serial.printf(" lumière %d%% (%s)", s.light, darkNow ? "nuit" : "jour");
    // diagnostic : mode de l'éclairage et état de chaque lampe (1 = allumée)
    Serial.printf(" | éclairage %s%s | lampes salon %d cuisine %d chambre %d cour %d",
      st.autoLights ? "AUTO" : "MANUEL", st.scenario == "home" ? "" : " (scénario ≠ Retour)",
      st.lampSalon, st.lampCuisine, st.lampChambre, st.lampExt);
  }
  if (MOD_CLIMAT) {
    if (isnan(s.temp)) Serial.print(" | DHT11 : pas de réponse (câblage DATA sur G4 ?)");
    else Serial.printf(" | %.1f°C %.0f%% ventilo %s", s.temp, s.hum, st.fan ? "ON" : "off");
  }
  if (MOD_GAZ)       Serial.printf(" | gaz %d/%d%s", s.gas, cfg.gasLimit, st.gasAlarm ? " ALARME" : "");
  if (MOD_INCENDIE)  Serial.printf(" | flamme %s%s", s.flame ? "OUI" : "non", st.fire ? " INCENDIE" : "");
  if (MOD_INTRUSION) Serial.printf(" | PIR %s, %s%s", s.motion ? "mouvement" : "calme",
                                   st.alarmArmed ? "armé" : "désarmé", st.intrusion ? " ALARME" : "");
  if (MOD_PORTAIL)   Serial.printf(" | portail %s", st.gateOpen ? "ouvert" : "fermé");
#if MOD_ACCES
  Serial.printf(" | porte salon %s | bureau %d", porteEtat(), st.lampBureau);
#endif
  if (MOD_ARROSAGE) {
    if (CAPTEUR_SOL) Serial.printf(" | sol %d%% (brut %d)", s.soil, analogRead(PIN_SOIL));
    Serial.printf(" | pompe arrosage %s", st.waterPump ? "ON" : "off");
    if (!st.waterPump) {
      long pause = (long)(waterPauseUntil - millis());
      if (!st.autoWater)          Serial.print(" (mode MANUEL : pas d'arrosage auto)");
      else if (st.fire)           Serial.print(" (bloquée : incendie)");
      else if (pause > 0)         Serial.printf(" (pause auto encore %ld s)", pause / 1000);
      else if (CAPTEUR_SOL && s.soil < cfg.soilDry) Serial.printf(" (sol sec < %d %% : démarre sous 5 s)", cfg.soilDry);
      else if (CAPTEUR_SOL)       Serial.printf(" (auto : attend sol < %d %%)", cfg.soilDry);
    }
  }
  if (MOD_POUBELLE && !BIN_US_APPROCHE) Serial.printf(" | poubelle %d%%", s.bin);
  if (MOD_POUBELLE && BIN_US_APPROCHE) {
    if (binDistCm < 0) Serial.printf(" | ultrason : rien devant (ou câblage TRIG G%d / ECHO G%d ?)", PIN_US_TRIG, PIN_US_ECHO);
    else Serial.printf(" | ultrason %.0f cm", binDistCm);
  }
  if (MOD_COUVERCLE) Serial.printf(" | couvercle %s", st.binLidOpen ? "ouvert" : "fermé");
  if (MOD_WIFI)      Serial.printf(" | MQTT %s", mqtt.connected() ? "connecté" : "déconnecté");
  if ((millis() - bootMs) < WARMUP_MS) Serial.print(" | chauffe en cours");
  Serial.println();
}

// ---------------------------------------------------------------------
// Fonctions demandées par le module Accès (acces.h)
// ---------------------------------------------------------------------
#if MOD_ACCES
void accesEvenement(const char* type, const char* msg) {
  publishEvent(type, strcmp(type, "access_attempt") == 0 ? "high" : "info", msg, "auto");
}
void accesEtatChange() { markDirty(); }
void portailOuvrirDepuis(const char* source) { setGate(true, source); }   // sans effet si MOD_PORTAIL 0
void sireneBip(uint16_t ms) { shortBeep(ms, "porte du salon", "auto"); }
#endif

// ---------------------------------------------------------------------
// setup / loop
// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== SmartHome ESP32 ===");
  bootMs = millis();

#if MOD_ACCES
  // LED sur le PCF8574 : G2, G12, G16, G17, G21, G22 ne sont plus des sorties LED
  int outs[] = {PIN_BUZZER, PIN_US_TRIG, PIN_RELAY_FAN, PIN_RELAY_WATER};
#else
  int outs[] = {PIN_LED_SALON, PIN_LED_CUISINE, PIN_LED_CHAMBRE, PIN_LED_EXT,
                PIN_LED_GREEN, PIN_LED_RED, PIN_BUZZER, PIN_US_TRIG,
                PIN_RELAY_FAN, PIN_RELAY_WATER};
#endif
  for (int p : outs) pinMode(p, OUTPUT);
  // relais au repos dès le démarrage
  relayWrite(PIN_RELAY_FAN, false);
  relayWrite(PIN_RELAY_WATER, false);
#if !POMPE_UNIQUE
  pinMode(PIN_RELAY_FIRE, OUTPUT);
  relayWrite(PIN_RELAY_FIRE, false);
#endif

#if MOD_ACCES
  Wire.begin(21, 22, 100000);      // bus I2C : LCD 0x27, clavier 0x20, LED 0x21
  accesSetup();                    // LED éteintes, porte fermée, code lu en mémoire
#endif
  pinMode(PIN_FLAME, INPUT);       // GPIO 39 : pas de résistance interne
  pinMode(PIN_LDR, INPUT);         // GPIO 34 : entrée seule (module DO ou LDR)
  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_US_ECHO, INPUT);

  Serial.println("Modules actifs (config.h) :");
  Serial.printf("  M2 éclairage %s | M3 climat %s | M4 gaz %s | M5 incendie %s\n",
    MOD_ECLAIRAGE ? "OUI" : "non", MOD_CLIMAT ? "OUI" : "non", MOD_GAZ ? "OUI" : "non", MOD_INCENDIE ? "OUI" : "non");
  Serial.printf("  M6 intrusion %s | M7 portail %s | M8 arrosage %s | M9 poubelle %s | Wi-Fi %s\n",
    MOD_INTRUSION ? "OUI" : "non", MOD_PORTAIL ? "OUI" : "non", MOD_ARROSAGE ? "OUI" : "non",
    MOD_POUBELLE ? "OUI" : "non", MOD_WIFI ? "OUI" : "non");
  Serial.printf("  Accès v2 (clavier, LCD, porte du salon) %s\n", MOD_ACCES ? "OUI" : "non");
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);  // mesure de 0 à ~3,3 V

  loadSettings();
  Serial.printf("[CONFIG] %d badge(s) en mémoire\n", cfg.badgeCount);

  if (MOD_CLIMAT) dht.begin();
  if (MOD_PORTAIL) {
    SPI.begin();                   // SCK 18, MISO 19, MOSI 23
    rfid.PCD_Init();
    ESP32PWM::allocateTimer(0);
    gateServo.setPeriodHertz(50);
    gateServo.attach(PIN_SERVO, 500, 2400);
    gateServo.write(SERVO_CLOSED_DEG);
  }

  if (MOD_COUVERCLE) {
    ESP32PWM::allocateTimer(1);
    binServo.setPeriodHertz(50);
    binServo.attach(PIN_SERVO_BIN, 500, 2400);
    binLidAngle = binLidTarget = BIN_LID_CLOSED_DEG;
    binServo.write(BIN_LID_CLOSED_DEG);
  }

  if (!MOD_WIFI) {
    Serial.println("Mode autonome : pas de Wi-Fi ni de serveur (MOD_WIFI = 0)");
    Serial.println("Chauffe du MQ-2 et stabilisation du PIR : 60 s");
    return;
  }
  loadNetConfig();
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
#if USE_WIFIMANAGER
  pinMode(PIN_WIFI_RESET, INPUT_PULLUP);
  wm.addParameter(&wmHost);
  wm.addParameter(&wmPass);
  wm.setSaveParamsCallback(onPortalSave);   // bouton Save de la page « Setup »
  wm.setSaveConfigCallback(onPortalSave);   // Save de « Configure WiFi », une fois le Wi-Fi connecté
  wm.setTitle("SmartHome");
  wm.setConfigPortalBlocking(false);   // la maison continue de tourner pendant la configuration
  wm.setConfigPortalTimeout(300);      // portail fermé après 5 min sans visite (on réessaie le Wi-Fi)
  wm.setConnectTimeout(15);
  Serial.println("[WIFI] connexion au Wi-Fi enregistré...");
  if (wm.autoConnect(WM_AP_NAME, WM_AP_PASS)) {
    Serial.printf("[WIFI] connecté à %s, IP %s\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());
  } else {
    Serial.printf("[WIFI] portail ouvert : Wi-Fi « %s » (mot de passe %s), puis http://192.168.4.1\n",
                  WM_AP_NAME, WM_AP_PASS);
  }
#else
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
#endif
  configTzTime(TZ_INFO, NTP_SERVER);

  mqtt.setServer(mqttHost, mqttPort);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(1024);
  mqtt.setSocketTimeout(2);        // limite le blocage si le serveur ne répond pas

  Serial.println("Chauffe du MQ-2 et stabilisation du PIR : 60 s");
}

void loop() {
  unsigned long now = millis();

  if (now - tSecurity >= 100)  { tSecurity = now; taskSecurity(); }
  if (MOD_PORTAIL  && now - tRfid  >= 200)  { tRfid = now;  taskRfid(); }
  if (now - tComfort  >= 1000) { tComfort = now;  taskComfort(); }
  if (MOD_ARROSAGE && now - tWater >= 1000) { tWater = now; taskWater(); }
  if (MOD_POUBELLE && now - tBin >= (BIN_US_APPROCHE ? 100UL : 2000UL)) {
    tBin = now;
    if (BIN_US_APPROCHE) { if (MOD_COUVERCLE) taskBinApproach(); }
    else taskBin();
  }
  if (SERIAL_TABLEAU && now - tSerial >= 5000) { tSerial = now; printTableau(); }
  if (MOD_COUVERCLE) taskBinLid(now);

  // fermeture automatique du portail
  if (MOD_PORTAIL && st.gateOpen && !st.fire && millis() - gateOpenedMs >= GATE_AUTO_CLOSE_MS) {
    setGate(false, "auto");
  }

#if MOD_ACCES
  accesUrgence(st.fire);           // incendie : porte ouverte et clavier ignoré, refermable ensuite
  accesLoop();
#endif
  applyOutputs();
  updateBuzzer();

  if (!MOD_WIFI) return;
#if USE_WIFIMANAGER
  wm.process();                        // portail de configuration (non bloquant)
  taskWifiReset();
#endif
  if (now - tConnect >= 5000) { tConnect = now; taskConnect(); }
  if (mqtt.connected()) {
    mqtt.loop();
    if (now - tPublish >= 5000) { tPublish = now; publishTelemetry(); }
    if (stateDirty) publishState();
  }
}
