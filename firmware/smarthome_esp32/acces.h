/*
  acces.h — module « Accès » pour le firmware SmartHome v2 (Groupe SmartHome)
  ---------------------------------------------------------------------------
  Porte du salon : clavier à code 4×4 (PCF8574 0x20), écran LCD 16×2 I2C (0x27), serrure à servo (G16).
  Portail : bouton poussoir intérieur (G17) en plus du badge RFID déjà en place.
  LED : bureau, cuisine, chambre, salon, extérieur, verte, rouge sur le PCF8574 0x21 (actives au niveau bas).

  Tout est NON BLOQUANT (pas de delay) : à appeler dans la boucle avec les autres tâches.

  Intégration dans smarthome_esp32.ino (voir INTEGRATION.md) :
    #include "acces.h"
    setup() : Wire.begin(21, 22, 100000); accesSetup();
    loop()  : accesLoop();
    Commande MQTT {"action":"door","value":"open"|"close"}  ->  porteOuvrir("app") / porteFermer("app")
    Config  MQTT {"door_code":"4821"}                       ->  accesChangerCode("4821")
    Incendie                                                ->  accesUrgence(true) : porte ouverte, clavier ignoré
  À fournir par le firmware principal (déjà présents sous un autre nom chez vous) :
    void accesEvenement(const char* type, const char* message);   // publie smarthome/event
    void accesEtatChange();                                         // publie smarthome/state
    void portailOuvrirDepuis(const char* source);                   // même fonction que pour le badge
    void sireneBip(uint16_t ms);                                    // bip court sur le buzzer G26
*/
#pragma once
#include <Arduino.h>
#include <Wire.h>
#include <Preferences.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// ---------------- réglages ----------------
#define PIN_SERVO_PORTE       16
#define PIN_BTN_PORTAIL       17
#define I2C_CLAVIER           0x20
#define I2C_LED               0x21
#define I2C_LCD               0x27
#define PORTE_ANGLE_FERMEE    0
#define PORTE_ANGLE_OUVERTE   90
#define PORTE_AUTO_FERME_MS   10000UL
#define SAISIE_TIMEOUT_MS     8000UL
#define BLOCAGE_MS            30000UL
#define ECHECS_MAX            3

enum LedPcf : uint8_t { LED_BUREAU = 0, LED_CUISINE, LED_CHAMBRE, LED_SALON, LED_EXT, LED_VERTE, LED_ROUGE };

void accesEvenement(const char* type, const char* message);
void accesEtatChange();
void portailOuvrirDepuis(const char* source);
void sireneBip(uint16_t ms);

// ---------------- état ----------------
static LiquidCrystal_I2C accesLcd(I2C_LCD, 16, 2);
static Servo servoPorte;
static Preferences accesPrefs;
static char codePorte[7] = "1234";
static uint8_t etatLed = 0xFF;
static bool porteOuverte = false, urgence = false;
static unsigned long tOuverture = 0, tSaisie = 0, tDetach = 0, blocageJusqua = 0, tMsg = 0;
static char saisie[7] = ""; static uint8_t nSaisie = 0, echecs = 0;

// ---------------- PCF8574 ----------------
static void pcfEcrire(uint8_t a, uint8_t v) { Wire.beginTransmission(a); Wire.write(v); Wire.endTransmission(); }
static int pcfLire(uint8_t a) { return Wire.requestFrom((int)a, 1) == 1 ? Wire.read() : -1; }

// À utiliser à la place de digitalWrite(PIN_LED_xxx, ...) dans tout le firmware.
void ledSet(uint8_t i, bool on) {
  uint8_t avant = etatLed;
  if (on) etatLed &= ~(1 << i); else etatLed |= (1 << i);
  etatLed |= 0x80;                                  // P7 laissé en entrée (ILS facultatif)
  if (etatLed != avant) pcfEcrire(I2C_LED, etatLed);
}
bool ledGet(uint8_t i) { return !(etatLed & (1 << i)); }
// Pour le firmware principal, qui recalcule les LED verte et rouge à chaque tour de boucle
bool porteEstOuverte();
bool accesLedRouge();

static const char TOUCHES[4][4] = {{'1','2','3','A'},{'4','5','6','B'},{'7','8','9','C'},{'*','0','#','D'}};
static char scanBrut() {
  for (uint8_t r = 0; r < 4; r++) {
    pcfEcrire(I2C_CLAVIER, (uint8_t)(0xFF & ~(1 << r)));
    int v = pcfLire(I2C_CLAVIER);
    if (v < 0) break;
    uint8_t cols = (~v >> 4) & 0x0F;
    for (uint8_t c = 0; c < 4; c++) if (cols & (1 << c)) { pcfEcrire(I2C_CLAVIER, 0xFF); return TOUCHES[r][c]; }
  }
  pcfEcrire(I2C_CLAVIER, 0xFF);
  return 0;
}
static char lireTouche() {                          // une touche par appui, anti-rebond 30 ms
  static char derniere = 0, candidate = 0; static unsigned long t0 = 0;
  char k = scanBrut();
  if (k != candidate) { candidate = k; t0 = millis(); return 0; }
  if (millis() - t0 < 30) return 0;
  if (k != derniere) { derniere = k; return k; }
  return 0;
}

// ---------------- LCD ----------------
static void lcd2(const char* l1, const char* l2) {
  accesLcd.clear(); accesLcd.setCursor(0, 0); accesLcd.print(l1); accesLcd.setCursor(0, 1); accesLcd.print(l2);
}
static void lcdRepos() {
  if (urgence) lcd2("! INCENDIE !", "Porte ouverte");
  else lcd2(porteOuverte ? "Porte: OUVERTE" : "Porte: FERMEE", porteOuverte ? "Ferme auto 10 s" : "Code puis #");
}

// ---------------- servo (attaché le temps du mouvement) ----------------
static void servoAller(int angle) {
  servoPorte.attach(PIN_SERVO_PORTE, 500, 2400);
  servoPorte.write(angle);
  tDetach = millis() + 700;
}

// ---------------- API ----------------
bool porteEstOuverte() { return porteOuverte; }
bool accesLedRouge() { return tMsg != 0 || blocageJusqua != 0; }   // code faux affiché ou clavier bloqué
const char* porteEtat() { return urgence ? "urgence" : porteOuverte ? "ouverte" : (blocageJusqua ? "bloquee" : "fermee"); }

void porteOuvrir(const char* source) {
  porteOuverte = true; tOuverture = millis();
  servoAller(PORTE_ANGLE_OUVERTE);
  ledSet(LED_VERTE, true);
  lcdRepos();
  char m[40]; snprintf(m, sizeof m, "porte ouverte (%s)", source);
  accesEvenement("door", m); accesEtatChange();
}
void porteFermer(const char* source) {
  if (urgence) return;                              // jamais fermée pendant un incendie
  porteOuverte = false;
  servoAller(PORTE_ANGLE_FERMEE);
  ledSet(LED_VERTE, false);
  lcdRepos();
  char m[40]; snprintf(m, sizeof m, "porte fermee (%s)", source);
  accesEvenement("door", m); accesEtatChange();
}
void accesUrgence(bool on) {
  if (on == urgence) return;
  urgence = on;
  if (on) { porteOuverte = true; servoAller(PORTE_ANGLE_OUVERTE); }
  lcdRepos(); accesEtatChange();
}
bool accesChangerCode(const char* nouveau) {
  size_t n = strlen(nouveau);
  if (n < 4 || n > 6) return false;
  for (size_t i = 0; i < n; i++) if (!isDigit(nouveau[i])) return false;
  strcpy(codePorte, nouveau);
  accesPrefs.putString("door_code", codePorte);
  return true;
}

void accesSetup() {
  pinMode(PIN_BTN_PORTAIL, INPUT_PULLUP);
  pcfEcrire(I2C_LED, 0xFF); pcfEcrire(I2C_CLAVIER, 0xFF);
  accesPrefs.begin("acces", false);
  String c = accesPrefs.getString("door_code", "1234");
  strncpy(codePorte, c.c_str(), 6); codePorte[6] = 0;
  accesLcd.init(); accesLcd.backlight();
  servoAller(PORTE_ANGLE_FERMEE);
  lcdRepos();
}

static void validerCode() {
  if (strcmp(saisie, codePorte) == 0) {
    echecs = 0; sireneBip(80); porteOuvrir("code");
  } else {
    echecs++;
    char l2[17]; snprintf(l2, sizeof l2, "Code faux %u/%u", echecs, ECHECS_MAX);
    lcd2("Porte: FERMEE", l2); ledSet(LED_ROUGE, true); sireneBip(300); tMsg = millis();
    if (echecs >= ECHECS_MAX) {
      blocageJusqua = millis() + BLOCAGE_MS;
      lcd2("ALERTE", "Bloque 30 s");
      accesEvenement("access_attempt", "3 codes faux a la porte du salon");
      accesEtatChange();
    }
  }
  nSaisie = 0; saisie[0] = 0;
}

void accesLoop() {
  unsigned long now = millis();
  if (tDetach && (long)(now - tDetach) >= 0) { servoPorte.detach(); tDetach = 0; }

  // bouton du portail (actif bas, anti-rebond 50 ms)
  static bool btnAvant = true; static unsigned long tBtn = 0;
  bool btn = digitalRead(PIN_BTN_PORTAIL);
  if (btn != btnAvant && now - tBtn > 50) { tBtn = now; btnAvant = btn; if (!btn) portailOuvrirDepuis("bouton"); }

  if (porteOuverte && !urgence && now - tOuverture > PORTE_AUTO_FERME_MS) porteFermer("auto");
  if (tMsg && now - tMsg > 1500 && !blocageJusqua) { tMsg = 0; ledSet(LED_ROUGE, false); lcdRepos(); }
  if (blocageJusqua) {
    if ((long)(now - blocageJusqua) < 0) return;    // clavier ignoré pendant le blocage
    blocageJusqua = 0; echecs = 0; tMsg = 0; ledSet(LED_ROUGE, false); lcdRepos(); accesEtatChange();
  }
  if (nSaisie && now - tSaisie > SAISIE_TIMEOUT_MS) { nSaisie = 0; saisie[0] = 0; lcdRepos(); }

  static unsigned long tScan = 0;                    // clavier lu toutes les 20 ms
  if (now - tScan < 20 || urgence) return;
  tScan = now;
  char k = lireTouche();
  if (!k) return;
  tSaisie = now;
  if (k >= '0' && k <= '9' && nSaisie < 6) {
    saisie[nSaisie++] = k; saisie[nSaisie] = 0;
    accesLcd.setCursor(0, 1); accesLcd.print("Code: ");
    for (uint8_t i = 0; i < nSaisie; i++) accesLcd.print('*');
    accesLcd.print("          ");
  } else if (k == '*') { nSaisie = 0; saisie[0] = 0; lcdRepos(); }
  else if (k == '#') validerCode();
  else if (k == 'A' && porteOuverte) porteFermer("clavier");
}
