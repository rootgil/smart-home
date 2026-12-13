/*
 * SmartHome - Fichier de test des modules (ESP32 DevKit 38 broches)
 * Groupe SmartHome
 *
 * Mode d'emploi :
 *   1. Decommente UN SEUL #define TEST_xxx ci-dessous.
 *   2. Verifie / adapte le pin du module dans la section "PINS".
 *   3. Televerse, ouvre le Moniteur serie a 115200 bauds.
 *
 * Librairies a installer (Croquis > Inclure une bibliotheque > Gerer) :
 *   - TEST_DHT                  : "DHT sensor library" (Adafruit) + "Adafruit Unified Sensor"
 *   - TEST_SERVO / TEST_POUBELLE : "ESP32Servo" (Kevin Harrington)
 *   - TEST_MQTT_LAMPES          : "WiFiManager" (tzapu) + "PubSubClient" (Nick O'Leary)
 */

// ===== CHOISIS LE TEST (un seul a la fois) =====
// #define TEST_LED_INTEGREE
// #define TEST_4_SORTIES
// #define TEST_CLIGNOTE_4
// #define TEST_DHT
// #define TEST_PIR
// #define TEST_ULTRASON
// #define TEST_SERVO
// #define TEST_POUBELLE      // ultrason + servo
#define TEST_MQTT_LAMPES      // WiFiManager + MQTT : lampes depuis le web
// #define TEST_BUZZER
// #define TEST_RELAIS
// #define TEST_LDR
// #define TEST_GAZ

// ===== PINS (adapte a ton cablage) =====
#define PIN_LED_INTEGREE 2
const int PINS_SORTIES[] = {16, 17, 22, 21};  // LEDs des pieces
#define PIN_DHT      4    // capteur temperature / humidite (DHT11)
#define PIN_PIR      27   // detecteur de mouvement
#define PIN_TRIG     5    // HC-SR04 Trig
#define PIN_ECHO     18   // HC-SR04 Echo (via pont diviseur 1k/2k !)
#define PIN_SERVO    13   // servo de la porte / poubelle
#define PIN_BUZZER   25   // buzzer
#define PIN_RELAIS   26   // module relais (ventilateur, lampe...)
#define PIN_LDR      34   // capteur de lumiere (entree analogique)
#define PIN_GAZ      35   // capteur de gaz MQ-2 (sortie AO, analogique)

// ===== ANGLES DU SERVO (vos reglages) =====
#define ANGLE_FERME  180   // bras horizontal
#define ANGLE_OUVERT 110   // ouvert


// =====================================================
#ifdef TEST_LED_INTEGREE
void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_INTEGREE, OUTPUT);
  Serial.println("Test LED integree");
}
void loop() {
  digitalWrite(PIN_LED_INTEGREE, HIGH); delay(500);
  digitalWrite(PIN_LED_INTEGREE, LOW);  delay(500);
}
#endif

// =====================================================
#ifdef TEST_4_SORTIES
const int NB = 4;
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < NB; i++) {
    pinMode(PINS_SORTIES[i], OUTPUT);
    digitalWrite(PINS_SORTIES[i], HIGH);
  }
  Serial.println("1-4 = basculer une sortie, a = tout ON, e = tout OFF");
}
void loop() {
  if (!Serial.available()) return;
  char c = Serial.read();
  if (c >= '1' && c <= '4') {
    int p = PINS_SORTIES[c - '1'];
    digitalWrite(p, !digitalRead(p));
    Serial.printf("G%d -> %s\n", p, digitalRead(p) ? "ON" : "OFF");
  }
  if (c == 'a') for (int i = 0; i < NB; i++) digitalWrite(PINS_SORTIES[i], HIGH);
  if (c == 'e') for (int i = 0; i < NB; i++) digitalWrite(PINS_SORTIES[i], LOW);
}
#endif

// =====================================================
#ifdef TEST_CLIGNOTE_4
void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) pinMode(PINS_SORTIES[i], OUTPUT);
  Serial.println("Test clignotement des 4 LEDs");
}
void loop() {
  // 1) les 4 ensemble, 3 fois
  for (int n = 0; n < 3; n++) {
    for (int i = 0; i < 4; i++) digitalWrite(PINS_SORTIES[i], HIGH);
    delay(400);
    for (int i = 0; i < 4; i++) digitalWrite(PINS_SORTIES[i], LOW);
    delay(400);
  }
  // 2) chenillard : une LED apres l'autre (repere une LED mal branchee)
  for (int i = 0; i < 4; i++) {
    digitalWrite(PINS_SORTIES[i], HIGH);
    Serial.printf("LED G%d\n", PINS_SORTIES[i]);
    delay(300);
    digitalWrite(PINS_SORTIES[i], LOW);
  }
}
#endif

// =====================================================
#ifdef TEST_DHT
#include <DHT.h>
DHT dht(PIN_DHT, DHT11);   // mets DHT22 si c'est ton modele
void setup() {
  Serial.begin(115200);
  dht.begin();
  Serial.println("Test DHT11");
}
void loop() {
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) || isnan(h)) Serial.println("Erreur lecture DHT (cablage ?)");
  else Serial.printf("Temperature : %.1f C | Humidite : %.0f %%\n", t, h);
  delay(2000);   // le DHT11 ne lit pas plus vite que 1 fois / 2 s
}
#endif

// =====================================================
#ifdef TEST_PIR
void setup() {
  Serial.begin(115200);
  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_LED_INTEGREE, OUTPUT);
  Serial.println("Test PIR (attendre ~30 s de calibration)");
}
void loop() {
  bool mouvement = digitalRead(PIN_PIR);
  digitalWrite(PIN_LED_INTEGREE, mouvement);
  Serial.println(mouvement ? "Mouvement detecte" : "Rien");
  delay(500);
}
#endif

// =====================================================
#ifdef TEST_ULTRASON
void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  Serial.println("Test HC-SR04 : approche la main du capteur");
}
void loop() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);   // impulsion de 10 us
  digitalWrite(PIN_TRIG, LOW);
  long duree = pulseIn(PIN_ECHO, HIGH, 30000);           // timeout 30 ms (~5 m)
  if (duree == 0) Serial.println("Hors portee ou erreur cablage");
  else Serial.printf("Distance : %.1f cm\n", duree * 0.0343 / 2);
  delay(500);
}
#endif

// =====================================================
#ifdef TEST_SERVO
#include <ESP32Servo.h>
Servo porte;
int angleActuel = ANGLE_FERME;

// deplacement progressif (plus doux qu'un saut direct)
void allerA(int cible) {
  int pas = (cible > angleActuel) ? 1 : -1;
  while (angleActuel != cible) {
    angleActuel += pas;
    porte.write(angleActuel);
    delay(5);                       // augmente pour ralentir
  }
}

void setup() {
  Serial.begin(115200);
  porte.attach(PIN_SERVO, 500, 2400);
  porte.write(ANGLE_FERME);
  Serial.println("Test servo : o = ouvrir, f = fermer, a = auto");
}

bool modeAuto = true;
void loop() {
  if (Serial.available()) {
    char c = Serial.read();
    if (c == 'o') { modeAuto = false; allerA(ANGLE_OUVERT); Serial.println("Porte ouverte"); }
    if (c == 'f') { modeAuto = false; allerA(ANGLE_FERME);  Serial.println("Porte fermee"); }
    if (c == 'a') { modeAuto = true;  Serial.println("Mode auto"); }
  }
  if (modeAuto) {
    allerA(ANGLE_OUVERT); Serial.println("Porte ouverte"); delay(2000);
    allerA(ANGLE_FERME);  Serial.println("Porte fermee");  delay(2000);
  }
}
#endif

// =====================================================
#ifdef TEST_POUBELLE
#include <ESP32Servo.h>
#define SEUIL_CM          20    // ouvre si la personne est a moins de 20 cm
#define SEUIL_MAINTIEN_CM 40    // reste ouverte tant qu'elle est a moins de 40 cm
#define ABSENCES_AVANT_FERMETURE 3  // 3 mesures vides de suite (~0,3 s) -> fermeture
#define VITESSE_OUVERTURE 3     // ms par degre : 0 = instantane, monte pour adoucir
#define VITESSE_FERMETURE 8     // ms par degre : fermeture plus douce

Servo couvercle;
int angleActuel = ANGLE_FERME;
bool ouverte = false;
unsigned long derniereDetection = 0;
int detectionsConsecutives = 0;

float lireDistance() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  long duree = pulseIn(PIN_ECHO, HIGH, 30000);
  if (duree == 0) return -1;            // rien en face / hors portee
  return duree * 0.0343 / 2;
}

void allerA(int cible, int vitesse) {
  if (vitesse == 0) {                   // saut direct, le plus rapide
    couvercle.write(cible);
    angleActuel = cible;
    return;
  }
  int pas = (cible > angleActuel) ? 1 : -1;
  while (angleActuel != cible) {
    angleActuel += pas;
    couvercle.write(angleActuel);
    delay(vitesse);
  }
}

int absencesConsecutives = 0;
unsigned long dernierLogAttente = 0;
unsigned long heureOuverture = 0;

void logDistance(const char* etat, float d) {
  if (d < 0) Serial.printf("[%s] distance : rien en face\n", etat);
  else       Serial.printf("[%s] distance : %.1f cm\n", etat, d);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  couvercle.attach(PIN_SERVO, 500, 2400);
  couvercle.write(ANGLE_FERME);
  Serial.println("=== Poubelle intelligente ===");
  Serial.printf("Ouverture < %d cm | maintien < %d cm\n", SEUIL_CM, SEUIL_MAINTIEN_CM);
  Serial.println("[ATTENTE] couvercle ferme, en attente d'une personne...");
}

void loop() {
  float d = lireDistance();

  if (!ouverte) {
    // ----- FERMEE : on attend quelqu'un -----
    bool presence = (d > 0 && d < SEUIL_CM);
    detectionsConsecutives = presence ? detectionsConsecutives + 1 : 0;

    if (presence && detectionsConsecutives == 1)
      Serial.printf("[ATTENTE] quelque chose approche (%.1f cm), verification...\n", d);

    if (millis() - dernierLogAttente > 1000) {   // log toutes les 1 s, pas plus
      logDistance("ATTENTE", d);
      dernierLogAttente = millis();
    }

    if (detectionsConsecutives >= 2) {
      Serial.printf(">>> PERSONNE DETECTEE (%.1f cm) -> OUVERTURE\n", d);
      allerA(ANGLE_OUVERT, VITESSE_OUVERTURE);
      ouverte = true;
      absencesConsecutives = 0;
      heureOuverture = millis();
      Serial.println("[OUVERTE] couvercle ouvert");
    }
  } else {
    // ----- OUVERTE : on surveille la personne -----
    bool presence = (d > 0 && d < SEUIL_MAINTIEN_CM);

    if (presence) {
      if (absencesConsecutives > 0) Serial.println("[OUVERTE] personne toujours la");
      absencesConsecutives = 0;
      logDistance("OUVERTE", d);
    } else {
      absencesConsecutives++;
      Serial.printf("[OUVERTE] personne absente ? (%d/%d)\n", absencesConsecutives, ABSENCES_AVANT_FERMETURE);
    }

    // ferme des que la personne est partie (quelques mesures pour confirmer)
    if (absencesConsecutives >= ABSENCES_AVANT_FERMETURE) {
      Serial.printf("<<< PERSONNE PARTIE -> FERMETURE (ouverte %.1f s)\n",
                    (millis() - heureOuverture) / 1000.0);
      allerA(ANGLE_FERME, VITESSE_FERMETURE);
      ouverte = false;
      detectionsConsecutives = 0;
      Serial.println("[ATTENTE] couvercle ferme, en attente d'une personne...");
    }
  }

  delay(100);
}
#endif

// =====================================================
#ifdef TEST_MQTT_LAMPES
#include <WiFi.h>
#include <WiFiManager.h>
#include <PubSubClient.h>

// --- MQTT ---
#define MQTT_SERVEUR "broker.hivemq.com"   // broker public gratuit
#define MQTT_PORT    1883
#define MQTT_PREFIX  "smarthome-gsh"       // CHANGE-LE : nom unique au groupe (le broker est public)

// --- WiFiManager ---
#define AP_NOM       "SmartHome-Config"    // WiFi cree par l'ESP32 pour la configuration
#define AP_MDP       "smarthome123"        // 8 caracteres minimum
#define PIN_RESET_WIFI 0                   // bouton BOOT : efface le WiFi enregistre

/*
 * Topics MQTT (payload : ON, OFF ou TOGGLE)
 *   <prefix>/lampe/1/set ... <prefix>/lampe/4/set   -> commande d'une lampe
 *   <prefix>/lampes/set                             -> commande de toutes les lampes
 *   <prefix>/lampe/N/etat                           -> etat publie par l'ESP32 (retenu)
 *   <prefix>/statut                                 -> online / offline
 */

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
bool etatLampe[4] = {false, false, false, false};
String base = MQTT_PREFIX;

void publierEtat(int i) {
  String t = base + "/lampe/" + String(i + 1) + "/etat";
  mqtt.publish(t.c_str(), etatLampe[i] ? "ON" : "OFF", true);
}

void setLampe(int i, bool on) {
  etatLampe[i] = on;
  digitalWrite(PINS_SORTIES[i], on ? HIGH : LOW);
  Serial.printf("[LAMPE] lampe %d (G%d) -> %s\n", i + 1, PINS_SORTIES[i], on ? "ON" : "OFF");
  publierEtat(i);
}

bool interpreter(String p, bool actuel) {
  p.toUpperCase();
  if (p == "ON"  || p == "1") return true;
  if (p == "OFF" || p == "0") return false;
  if (p == "TOGGLE")          return !actuel;
  Serial.printf("[MQTT] commande inconnue : %s\n", p.c_str());
  return actuel;
}

void messageRecu(char* topic, byte* payload, unsigned int len) {
  String t = topic, p;
  for (unsigned int i = 0; i < len; i++) p += (char)payload[i];
  p.trim();
  Serial.printf("[MQTT] recu %s : %s\n", topic, p.c_str());

  if (t == base + "/lampes/set") {                 // toutes les lampes
    for (int i = 0; i < 4; i++) setLampe(i, interpreter(p, etatLampe[i]));
    return;
  }
  for (int i = 0; i < 4; i++) {                    // une lampe
    if (t == base + "/lampe/" + String(i + 1) + "/set") setLampe(i, interpreter(p, etatLampe[i]));
  }
}

void connecterMQTT() {
  String id = "esp32-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  String statut = base + "/statut";
  while (!mqtt.connected()) {
    Serial.printf("[MQTT] connexion a %s...\n", MQTT_SERVEUR);
    if (mqtt.connect(id.c_str(), statut.c_str(), 1, true, "offline")) {
      Serial.println("[MQTT] connecte");
      mqtt.publish(statut.c_str(), "online", true);
      mqtt.subscribe((base + "/lampe/+/set").c_str());
      mqtt.subscribe((base + "/lampes/set").c_str());
      for (int i = 0; i < 4; i++) publierEtat(i);
      Serial.printf("[MQTT] ecoute sur %s/lampe/N/set et %s/lampes/set\n", base.c_str(), base.c_str());
    } else {
      Serial.printf("[MQTT] echec (code %d), nouvel essai dans 3 s\n", mqtt.state());
      delay(3000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 4; i++) { pinMode(PINS_SORTIES[i], OUTPUT); digitalWrite(PINS_SORTIES[i], LOW); }
  pinMode(PIN_RESET_WIFI, INPUT_PULLUP);

  // 3 s pour effacer le WiFi enregistre (appui sur BOOT)
  Serial.println("\n=== SmartHome - Lampes MQTT ===");
  Serial.println("[WIFI] appuie sur BOOT dans les 3 s pour reinitialiser le WiFi...");
  WiFiManager wm;
  unsigned long t0 = millis();
  while (millis() - t0 < 3000) {
    if (digitalRead(PIN_RESET_WIFI) == LOW) {
      Serial.println("[WIFI] reinitialisation des identifiants WiFi");
      wm.resetSettings();
      break;
    }
    delay(50);
  }

  // Connexion WiFi : sinon ouvre le portail de configuration
  wm.setConfigPortalTimeout(180);        // 3 min max sur le portail
  Serial.printf("[WIFI] si pas de WiFi connu : connecte-toi a \"%s\" (mdp %s) puis 192.168.4.1\n", AP_NOM, AP_MDP);
  if (!wm.autoConnect(AP_NOM, AP_MDP)) {
    Serial.println("[WIFI] echec de configuration, redemarrage...");
    delay(2000);
    ESP.restart();
  }
  Serial.printf("[WIFI] connecte a %s | IP : %s\n", WiFi.SSID().c_str(), WiFi.localIP().toString().c_str());

  mqtt.setServer(MQTT_SERVEUR, MQTT_PORT);
  mqtt.setCallback(messageRecu);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] connexion perdue, reconnexion...");
    WiFi.reconnect();
    delay(3000);
    return;
  }
  if (!mqtt.connected()) connecterMQTT();
  mqtt.loop();
}
#endif

// =====================================================
#ifdef TEST_BUZZER
void setup() {
  Serial.begin(115200);
  pinMode(PIN_BUZZER, OUTPUT);
  Serial.println("Test buzzer : bip toutes les secondes");
}
void loop() {
  digitalWrite(PIN_BUZZER, HIGH); delay(200);
  digitalWrite(PIN_BUZZER, LOW);  delay(800);
}
#endif

// =====================================================
#ifdef TEST_RELAIS
void setup() {
  Serial.begin(115200);
  pinMode(PIN_RELAIS, OUTPUT);
  Serial.println("Test relais : clic toutes les 2 s");
}
void loop() {
  // beaucoup de modules relais s'activent a LOW : si c'est inverse, c'est normal
  digitalWrite(PIN_RELAIS, HIGH); Serial.println("Relais HIGH"); delay(2000);
  digitalWrite(PIN_RELAIS, LOW);  Serial.println("Relais LOW");  delay(2000);
}
#endif

// =====================================================
#ifdef TEST_LDR
void setup() {
  Serial.begin(115200);
  Serial.println("Test LDR : cache le capteur avec la main");
}
void loop() {
  int lum = analogRead(PIN_LDR);   // 0 a 4095
  Serial.printf("Lumiere : %d\n", lum);
  delay(500);
}
#endif

// =====================================================
#ifdef TEST_GAZ
void setup() {
  Serial.begin(115200);
  Serial.println("Test MQ-2 : chauffe 1 a 2 min avant des valeurs stables");
}
void loop() {
  int gaz = analogRead(PIN_GAZ);   // 0 a 4095, monte en presence de gaz/fumee
  Serial.printf("Gaz : %d\n", gaz);
  delay(1000);
}
#endif
