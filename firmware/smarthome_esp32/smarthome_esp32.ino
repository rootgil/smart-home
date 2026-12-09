// =====================================================================
//  SmartHome - programme principal de l'ESP32
//
//  Bibliothèques (Outils > Gérer les bibliothèques) :
//    - PubSubClient (Nick O'Leary)
//    - ArduinoJson (Benoit Blanchon) version 7
//    - DHT sensor library (Adafruit) + Adafruit Unified Sensor
//    - MFRC522 (GithubCommunity)
//    - ESP32Servo (Kevin Harrington)
//  Carte : "ESP32 Dev Module" (gestionnaire de cartes Espressif ESP32)
//
//  Principe : la sécurité (flamme, gaz, intrusion, limites des pompes) est
//  décidée ici, même sans Wi-Fi. Le serveur reçoit les mesures et envoie
//  des ordres. La boucle ne bloque jamais : tout est cadencé par millis().
// =====================================================================
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <SPI.h>
#include <MFRC522.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include <time.h>
#include "config.h"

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
  bool fan = false, waterPump = false, firePump = false;
  bool gateOpen = false;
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
unsigned long flameSinceMs = 0;
unsigned long firePumpStartMs = 0, firePumpStopMs = 0;
unsigned long waterStartMs = 0;
unsigned long gateOpenedMs = 0;
int  lastWaterDay = -1;
int  deniedCount = 0;
bool darkNow = false;

// Buzzer
enum BuzzMode { BUZZ_OFF, BUZZ_SIREN };
BuzzMode buzzMode = BUZZ_OFF;
unsigned long beepUntilMs = 0;
unsigned long redUntilMs = 0;      // LED rouge brève (badge refusé)

// ---------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------
void relayWrite(int pin, bool on) {
  digitalWrite(pin, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW);
}

void markDirty() { stateDirty = true; }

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
  digitalWrite(PIN_LED_SALON,   st.lampSalon);
  digitalWrite(PIN_LED_CUISINE, st.lampCuisine);
  digitalWrite(PIN_LED_CHAMBRE, st.lampChambre);
  digitalWrite(PIN_LED_EXT,     st.lampExt);
  relayWrite(PIN_RELAY_FAN,   st.fan);
  relayWrite(PIN_RELAY_WATER, st.waterPump);
  relayWrite(PIN_RELAY_FIRE,  st.firePump);
  bool alarm = st.fire || st.gasAlarm || st.intrusion;
  digitalWrite(PIN_LED_RED, alarm || (millis() < redUntilMs));
}

void setGate(bool open, const char* source) {
  if (st.fire && !open) return;               // jamais fermer pendant un incendie
  if (st.gateOpen == open) { if (open) gateOpenedMs = millis(); return; }
  st.gateOpen = open;
  gateServo.write(open ? SERVO_OPEN_DEG : SERVO_CLOSED_DEG);
  if (open) gateOpenedMs = millis();
  publishEvent(open ? "gate_open" : "gate_close", "info",
               open ? "Portail ouvert" : "Portail fermé", source);
  markDirty();
}

void setWaterPump(bool on, const char* source, const char* why) {
  if (on && st.fire) return;                  // l'eau va à l'extinction
  if (st.waterPump == on) return;
  st.waterPump = on;
  if (on) waterStartMs = millis();
  publishEvent(on ? "water_start" : "water_stop", "info", why, source);
  markDirty();
}

void shortBeep(unsigned long ms) { beepUntilMs = millis() + ms; }

void updateBuzzer() {
  unsigned long now = millis();
  bool on = false;
  if (buzzMode == BUZZ_SIREN) on = (now / 300) % 2 == 0;   // sirène 300 ms
  if (now < beepUntilMs) on = true;
  digitalWrite(PIN_BUZZER, on);
}

void updateSiren() {
  BuzzMode want = (st.fire || st.gasAlarm || st.intrusion) ? BUZZ_SIREN : BUZZ_OFF;
  buzzMode = want;
}

// ---------------------------------------------------------------------
// Lecture des capteurs
// ---------------------------------------------------------------------
int readLightPct() {
  // LDR vers 3,3 V et 10k vers GND : plus il fait clair, plus la tension monte
  return constrain(map(analogRead(PIN_LDR), 0, 4095, 0, 100), 0, 100);
}

int readSoilPct() {
  int raw = analogRead(PIN_SOIL);
  return constrain(map(raw, SOIL_RAW_DRY, SOIL_RAW_WET, 0, 100), 0, 100);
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

  // --- Incendie ---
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

  // --- Gaz ---
  s.gas = analogRead(PIN_MQ2);
  if (warm) {
    if (!st.gasAlarm && s.gas > cfg.gasLimit) {
      st.gasAlarm = true;
      publishEvent("gas", "critical", "Fuite de gaz détectée (valeur " + String(s.gas) + ")");
      markDirty();
    } else if (st.gasAlarm && s.gas < cfg.gasLimit * 0.85) {   // hystérésis 15 %
      st.gasAlarm = false;
      publishEvent("gas_end", "info", "Niveau de gaz revenu à la normale");
      markDirty();
    }
  }

  // --- Intrusion ---
  s.motion = digitalRead(PIN_PIR);
  if (warm && st.alarmArmed && s.motion && !st.intrusion) {
    st.intrusion = true;
    st.lampSalon = st.lampCuisine = st.lampChambre = st.lampExt = true;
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
    digitalWrite(PIN_LED_GREEN, HIGH);
    shortBeep(80);
    setGate(true, "badge");
    publishEvent("access_granted", "info", "Accès accordé au badge " + uid, "badge");
  } else {
    deniedCount++;
    shortBeep(600);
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
  s.light = readLightPct();
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (!isnan(t)) s.temp = t;
  if (!isnan(h)) s.hum = h;

  // Nuit avec hystérésis pour éviter le clignotement
  if (!darkNow && s.light < cfg.lightDark) darkNow = true;
  else if (darkNow && s.light > cfg.lightDark + DEF_LIGHT_HYST) darkNow = false;

  if (!st.intrusion) {
    if (st.autoLights && st.scenario == "home") {
      bool want = darkNow;
      if (st.lampSalon != want || st.lampCuisine != want || st.lampChambre != want) {
        st.lampSalon = st.lampCuisine = st.lampChambre = want; markDirty();
      }
    }
    if (st.autoExt) {
      bool want = darkNow || st.scenario == "night";
      if (st.lampExt != want) { st.lampExt = want; markDirty(); }
    }
  }

  if (st.autoFan && !isnan(s.temp)) {
    if (!st.fan && s.temp >= cfg.tempOn)  { st.fan = true;  markDirty(); }
    if (st.fan  && s.temp <= cfg.tempOff) { st.fan = false; markDirty(); }
  }

  // LED verte : s'éteint une fois le portail refermé
  if (!st.gateOpen) digitalWrite(PIN_LED_GREEN, LOW);
}

// ---------------------------------------------------------------------
// Tâche arrosage (1 s)
// ---------------------------------------------------------------------
void taskWater() {
  s.soil = readSoilPct();
  unsigned long now = millis();

  // sécurité : jamais plus de 2 minutes
  if (st.waterPump && now - waterStartMs >= WATER_MAX_MS) {
    setWaterPump(false, "auto", "Arrosage arrêté : durée maximale atteinte");
  }
  // objectif atteint
  if (st.waterPump && s.soil >= cfg.soilTarget) {
    setWaterPump(false, "auto", "Arrosage terminé : humidité visée atteinte");
  }

  // déclenchement à l'heure programmée
  if (!st.autoWater) return;
  struct tm ti;
  if (!getLocalTime(&ti, 10)) return;         // heure pas encore connue
  if (ti.tm_hour == cfg.waterHour && ti.tm_min == cfg.waterMin &&
      ti.tm_yday != lastWaterDay) {
    lastWaterDay = ti.tm_yday;
    if (s.soil < cfg.soilDry) {
      setWaterPump(true, "auto", "Arrosage programmé démarré");
    } else {
      publishEvent("water_skip", "info",
                   "Arrosage annulé : sol déjà humide (" + String(s.soil) + " %)");
    }
  }
}

// ---------------------------------------------------------------------
// Tâche poubelle (2 s)
// ---------------------------------------------------------------------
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
    st.lampSalon = st.lampCuisine = st.lampChambre = false;
    st.alarmArmed = true;
    setGate(false, source);
  } else if (name == "night") {
    st.scenario = "night";
    st.lampSalon = st.lampCuisine = st.lampChambre = false;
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
  return nullptr;
}

void handleCommand(JsonDocument& d) {
  String action = d["action"] | "";
  String target = d["target"] | "";
  String by     = d["by"] | "app";
  const char* src = "app";

  if (action == "set") {
    bool v = d["value"] | false;
    if (bool* lamp = lampByName(target)) {
      *lamp = v;
      // une commande manuelle passe la zone en mode manuel
      if (target == "lamp_ext") st.autoExt = false; else st.autoLights = false;
      markDirty();
    } else if (target == "fan") {
      st.fan = v; st.autoFan = false; markDirty();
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
  } else if (action == "water") {
    setWaterPump(true, src, "Arrosage lancé depuis l'application");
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
  if (!isnan(s.temp)) d["temp"] = round(s.temp * 10) / 10.0;
  if (!isnan(s.hum))  d["hum"]  = (int)round(s.hum);
  d["light"] = s.light; d["gas"] = s.gas; d["soil"] = s.soil; d["bin"] = s.bin;
  d["flame"] = s.flame; d["motion"] = s.motion;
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
  JsonObject m = d["modes"].to<JsonObject>();
  m["lights"] = st.autoLights ? "auto" : "manual";
  m["ext"]    = st.autoExt    ? "auto" : "manual";
  m["fan"]    = st.autoFan    ? "auto" : "manual";
  m["water"]  = st.autoWater  ? "auto" : "manual";
  d["scenario"] = st.scenario;
  d["armed"] = st.alarmArmed;
  JsonObject a = d["alarms"].to<JsonObject>();
  a["fire"] = st.fire; a["gas"] = st.gasAlarm; a["intrusion"] = st.intrusion;
  char buf[512];
  size_t n = serializeJson(d, buf);
  mqtt.publish(T_STATE, (const uint8_t*)buf, n, true);   // message conservé
  stateDirty = false;
}

// ---------------------------------------------------------------------
// Connexions (non bloquantes)
// ---------------------------------------------------------------------
void taskConnect() {
  if (WiFi.status() != WL_CONNECTED) {
    static unsigned long lastTry = millis();   // laisse le temps à WiFi.begin() du setup
    if (millis() - lastTry > 10000UL) {
      lastTry = millis();
      Serial.println("[WIFI] connexion...");
      WiFi.disconnect();
      WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    }
    return;
  }
  if (!mqtt.connected()) {
    Serial.printf("[MQTT] connexion à %s:%d...\n", MQTT_HOST, MQTT_PORT);
    // testament : le serveur saura que la carte a disparu
    // identifiants obligatoires : le broker refuse les connexions anonymes
    if (mqtt.connect(MQTT_CLIENT_ID, MQTT_USER, MQTT_PASS, T_STATUS, 1, true, "offline")) {
      Serial.println("[MQTT] connecté");
      mqtt.publish(T_STATUS, "online", true);
      mqtt.subscribe(T_CMD);
      mqtt.subscribe(T_CONFIG);
      markDirty();
    } else {
      Serial.printf("[MQTT] échec, code %d\n", mqtt.state());
      if (mqtt.state() == 4 || mqtt.state() == 5)
        Serial.println("[MQTT] identifiants refusés : vérifiez MQTT_USER / MQTT_PASS dans config.h");
    }
  }
}

// ---------------------------------------------------------------------
// setup / loop
// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== SmartHome ESP32 ===");
  bootMs = millis();

  int outs[] = {PIN_LED_SALON, PIN_LED_CUISINE, PIN_LED_CHAMBRE, PIN_LED_EXT,
                PIN_LED_GREEN, PIN_LED_RED, PIN_BUZZER, PIN_US_TRIG,
                PIN_RELAY_FAN, PIN_RELAY_WATER, PIN_RELAY_FIRE};
  for (int p : outs) pinMode(p, OUTPUT);
  // relais au repos dès le démarrage
  relayWrite(PIN_RELAY_FAN, false);
  relayWrite(PIN_RELAY_WATER, false);
  relayWrite(PIN_RELAY_FIRE, false);

  pinMode(PIN_FLAME, INPUT);       // GPIO 39 : pas de résistance interne
  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_US_ECHO, INPUT);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);  // mesure de 0 à ~3,3 V

  loadSettings();
  Serial.printf("[CONFIG] %d badge(s) en mémoire\n", cfg.badgeCount);

  dht.begin();
  SPI.begin();                     // SCK 18, MISO 19, MOSI 23
  rfid.PCD_Init();
  ESP32PWM::allocateTimer(0);
  gateServo.setPeriodHertz(50);
  gateServo.attach(PIN_SERVO, 500, 2400);
  gateServo.write(SERVO_CLOSED_DEG);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  configTzTime(TZ_INFO, NTP_SERVER);

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
  mqtt.setBufferSize(1024);
  mqtt.setSocketTimeout(2);        // limite le blocage si le serveur ne répond pas

  Serial.println("Chauffe du MQ-2 et stabilisation du PIR : 60 s");
}

void loop() {
  unsigned long now = millis();

  if (now - tSecurity >= 100)  { tSecurity = now; taskSecurity(); }
  if (now - tRfid     >= 200)  { tRfid = now;     taskRfid(); }
  if (now - tComfort  >= 1000) { tComfort = now;  taskComfort(); }
  if (now - tWater    >= 1000) { tWater = now;    taskWater(); }
  if (now - tBin      >= 2000) { tBin = now;      taskBin(); }

  // fermeture automatique du portail
  if (st.gateOpen && !st.fire && now - gateOpenedMs >= GATE_AUTO_CLOSE_MS) {
    setGate(false, "auto");
  }

  applyOutputs();
  updateBuzzer();

  if (now - tConnect >= 5000) { tConnect = now; taskConnect(); }
  if (mqtt.connected()) {
    mqtt.loop();
    if (now - tPublish >= 5000) { tPublish = now; publishTelemetry(); }
    if (stateDirty) publishState();
  }
}
