// =====================================================================
//  SmartHome - test des composants un par un
//  Moniteur série à 115200 bauds, fin de ligne "Nouvelle ligne".
//  Tapez le numéro d'un test, puis Entrée. Tapez 0 pour arrêter un test
//  en continu. Même brochage que le programme principal (config.h).
// =====================================================================
#include <SPI.h>
#include <MFRC522.h>
#include <DHT.h>
#include <ESP32Servo.h>
#include "config.h"   // copie du config.h principal : garder les deux identiques

MFRC522 rfid(PIN_RFID_SS, MFRC522::UNUSED_PIN);
DHT     dht(PIN_DHT, DHT11);
Servo   servo;

int  current = 0;                 // test en continu en cours
unsigned long tLast = 0;

#ifndef WATER_RELAY_ACTIVE_LOW
#define WATER_RELAY_ACTIVE_LOW RELAY_ACTIVE_LOW
#endif
void relayWrite(int pin, bool on) {
  bool activeLow = (pin == PIN_RELAY_WATER) ? WATER_RELAY_ACTIVE_LOW : RELAY_ACTIVE_LOW;
  digitalWrite(pin, (on ^ activeLow) ? HIGH : LOW);
}

void menu() {
  Serial.println();
  Serial.println("========= TEST DES COMPOSANTS =========");
  Serial.println(" Capteurs (lecture continue, 0 pour arrêter)");
  Serial.println("  1  LDR (luminosité)        2  DHT11 (temp., humidité)");
  Serial.println("  3  PIR (mouvement)         4  MQ-2 (gaz)");
  Serial.println("  5  Flamme                  6  Humidité du sol");
  Serial.println("  7  HC-SR04 (distance)      8  RFID (identifiant badge)");
  Serial.println(" Actionneurs (une fois)");
  Serial.println("  11 LED des 4 zones         12 LED verte et rouge");
  Serial.println("  13 Buzzer                  14 Servo du portail");
  Serial.println("  15 Relais ventilateur      16 Relais pompe arrosage");
  Serial.println("  17 Relais pompe incendie (3 s seulement, bac rempli !)");
  Serial.println(" Tests de module (fonction complète, sans Wi-Fi, 0 pour arrêter)");
  Serial.println("  21 M2 Éclairage : LDR -> 4 LED     22 M3 Climat : DHT11 -> ventilateur");
  Serial.println("  23 M4 Gaz : MQ-2 -> sirène          24 M5 Incendie : flamme -> pompe (3 s max)");
  Serial.println("  25 M6 Intrusion : PIR -> bip        26 M7 Portail : badge -> servo + LED verte");
  Serial.println("  27 M8 Arrosage : sol sec -> pompe   28 M9 Poubelle : distance -> % + LED rouge");
  Serial.println("  0  Arrêter / afficher ce menu");
  Serial.println("========================================");
}

void blink(int pin, const char* name) {
  Serial.printf("  %s : allumée 1 s\n", name);
  digitalWrite(pin, HIGH); delay(1000); digitalWrite(pin, LOW); delay(200);
}

void relayPulse(int pin, const char* name, unsigned long ms) {
  Serial.printf("  %s : collé %lu ms (vous devez entendre un clic)\n", name, ms);
  relayWrite(pin, true); delay(ms); relayWrite(pin, false);
  Serial.println("  relâché");
}

void runOnce(int n) {
  switch (n) {
    case 11:
      blink(PIN_LED_SALON, "Salon"); blink(PIN_LED_CUISINE, "Cuisine");
      blink(PIN_LED_CHAMBRE, "Chambre"); blink(PIN_LED_EXT, "Extérieur");
      break;
    case 12:
      blink(PIN_LED_GREEN, "Verte"); blink(PIN_LED_RED, "Rouge");
      break;
    case 13:
      Serial.println("  Buzzer : 3 bips");
      for (int i = 0; i < 3; i++) { digitalWrite(PIN_BUZZER, HIGH); delay(200);
                                    digitalWrite(PIN_BUZZER, LOW);  delay(200); }
      break;
    case 14:
      Serial.printf("  Servo : ouvert (%d°)\n", SERVO_OPEN_DEG);
      servo.write(SERVO_OPEN_DEG); delay(1500);
      Serial.printf("  Servo : fermé (%d°)\n", SERVO_CLOSED_DEG);
      servo.write(SERVO_CLOSED_DEG); delay(1000);
      break;
    case 15: relayPulse(PIN_RELAY_FAN, "Ventilateur", 3000); break;
    case 16: relayPulse(PIN_RELAY_WATER, "Pompe arrosage", 3000); break;
    case 17: relayPulse(PIN_RELAY_FIRE, "Pompe incendie", 3000); break;
  }
}

// ---------- Tests de module : capteur + actionneur ensemble ----------
const int MOD_SEUIL_LUMIERE = 30;     // %   (comme DEF_LIGHT_DARK)
const float MOD_TEMP_ON = 28.0;       // °C  (comme DEF_TEMP_ON)
const int MOD_SEUIL_GAZ = 1800;       // brut (comme DEF_GAS_LIMIT, à calibrer)
unsigned long pumpStartMs = 0;

void allOff() {
  int leds[] = {PIN_LED_SALON, PIN_LED_CUISINE, PIN_LED_CHAMBRE, PIN_LED_EXT, PIN_LED_GREEN, PIN_LED_RED, PIN_BUZZER};
  for (int p : leds) digitalWrite(p, LOW);
  relayWrite(PIN_RELAY_FAN, false); relayWrite(PIN_RELAY_WATER, false); relayWrite(PIN_RELAY_FIRE, false);
  pumpStartMs = 0;
}

float distanceCm() {
  digitalWrite(PIN_US_TRIG, LOW); delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);
  unsigned long us = pulseIn(PIN_US_ECHO, HIGH, 25000UL);
  return us ? us / 58.0 : -1;
}

void moduleTest() {
  switch (current) {
    case 21: {   // M2 : LDR -> 4 LED
      int leds[] = {PIN_LED_SALON, PIN_LED_CUISINE, PIN_LED_CHAMBRE, PIN_LED_EXT};
#if LDR_NUMERIQUE
      bool nuit = digitalRead(PIN_LDR) == LDR_DO_SOMBRE;
      for (int p : leds) digitalWrite(p, nuit);
      Serial.printf("M2 DO=%d -> %s : cachez le capteur, les 4 LED doivent s'allumer (seuil : vis bleue)\n",
                    digitalRead(PIN_LDR), nuit ? "NUIT, LED allumées" : "jour, LED éteintes");
#else
      int pct = map(analogRead(PIN_LDR), 0, 4095, 0, 100);
      bool nuit = pct < MOD_SEUIL_LUMIERE;
      for (int p : leds) digitalWrite(p, nuit);
      Serial.printf("M2 lumière %3d %% -> %s (seuil %d %%) : cachez la LDR, les 4 LED doivent s'allumer\n",
                    pct, nuit ? "NUIT, LED allumées" : "jour, LED éteintes", MOD_SEUIL_LUMIERE);
#endif
    } break;
    case 22: {   // M3 : DHT11 -> relais ventilateur
      float t = dht.readTemperature();
      if (isnan(t)) { Serial.println("M3 : DHT11 ne répond pas"); break; }
      bool on = t >= MOD_TEMP_ON;
      relayWrite(PIN_RELAY_FAN, on);
      Serial.printf("M3 %.1f °C -> ventilateur %s (marche à %.0f °C) : chauffez le capteur avec la main\n",
                    t, on ? "EN MARCHE" : "arrêté", MOD_TEMP_ON);
    } break;
    case 23: {   // M4 : MQ-2 -> sirène + LED rouge
      int g = analogRead(PIN_MQ2);
      bool alarme = g > MOD_SEUIL_GAZ;
      digitalWrite(PIN_LED_RED, alarme); digitalWrite(PIN_BUZZER, alarme);
      Serial.printf("M4 gaz %4d / seuil %d -> %s (attendez 2 min de chauffe)\n", g, MOD_SEUIL_GAZ, alarme ? "ALARME" : "calme");
    } break;
    case 24: {   // M5 : flamme -> pompe d'extinction, 3 s au maximum
      bool v = digitalRead(PIN_FLAME);
      bool flamme = FLAME_ACTIVE_LOW ? !v : v;
      if (flamme && pumpStartMs == 0) pumpStartMs = millis();
      bool pompe = flamme && millis() - pumpStartMs < 3000;
      if (!flamme) pumpStartMs = 0;
      relayWrite(PIN_RELAY_FIRE, pompe); digitalWrite(PIN_LED_RED, flamme); digitalWrite(PIN_BUZZER, flamme);
      Serial.printf("M5 flamme %s -> pompe %s, sirène %s\n", flamme ? "VUE" : "non", pompe ? "EN MARCHE" : "arrêtée", flamme ? "ON" : "off");
    } break;
    case 25: {   // M6 : PIR -> bip
      bool m = digitalRead(PIN_PIR);
      digitalWrite(PIN_BUZZER, m); digitalWrite(PIN_LED_RED, m);
      Serial.printf("M6 PIR %s\n", m ? "MOUVEMENT -> bip" : "calme (attendez 60 s après la mise sous tension)");
    } break;
    case 26:     // M7 : badge -> servo + LED verte (tout badge accepté ici)
      if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
        rfid.PICC_HaltA();
        Serial.println("M7 badge lu -> portail ouvert 3 s");
        digitalWrite(PIN_LED_GREEN, HIGH); servo.write(SERVO_OPEN_DEG); delay(3000);
        servo.write(SERVO_CLOSED_DEG); digitalWrite(PIN_LED_GREEN, LOW);
        Serial.println("M7 portail refermé");
      }
      break;
    case 27: {   // M8 : sol sec -> pompe d'arrosage, 5 s au maximum
      int raw = analogRead(PIN_SOIL);
      int pct = constrain(map(raw, SOIL_RAW_DRY, SOIL_RAW_WET, 0, 100), 0, 100);
      bool sec = pct < DEF_SOIL_DRY;
      if (sec && pumpStartMs == 0) pumpStartMs = millis();
      bool pompe = sec && millis() - pumpStartMs < 5000;
      if (!sec) pumpStartMs = 0;
      relayWrite(PIN_RELAY_WATER, pompe);
      Serial.printf("M8 sol %3d %% (brut %d) -> %s\n", pct, raw, pompe ? "ARROSAGE" : (sec ? "sec, pompe coupée après 5 s" : "humide, pompe arrêtée"));
    } break;
    case 28: {   // M9 : distance -> remplissage
      float d = distanceCm();
      if (d < 0) { Serial.println("M9 : pas d'écho"); break; }
      int fill = constrain((int)((1.0 - d / DEF_BIN_DEPTH_CM) * 100), 0, 100);
      digitalWrite(PIN_LED_RED, fill >= DEF_BIN_FULL);
      Serial.printf("M9 %.1f cm -> poubelle pleine à %d %%%s\n", d, fill, fill >= DEF_BIN_FULL ? " : À VIDER (LED rouge)" : "");
    } break;
  }
}

void readContinuous() {
  switch (current) {
    case 1: {
#if LDR_NUMERIQUE
      Serial.printf("Module lumière DO=%d -> %s  (cachez-le : la valeur doit changer)\n",
                    digitalRead(PIN_LDR), digitalRead(PIN_LDR) == LDR_DO_SOMBRE ? "SOMBRE" : "clair");
#else
      int raw = analogRead(PIN_LDR);
      Serial.printf("LDR brut=%4d  -> %3d %%  (cachez la LDR : la valeur doit baisser)\n",
                    raw, map(raw, 0, 4095, 0, 100));
#endif
    } break;
    case 2: {
      float t = dht.readTemperature(), h = dht.readHumidity();
      if (isnan(t) || isnan(h)) Serial.println("DHT11 : pas de réponse (câblage, résistance 10k ?)");
      else Serial.printf("DHT11 : %.1f °C  %.0f %%\n", t, h);
    } break;
    case 3:
      Serial.printf("PIR : %s\n", digitalRead(PIN_PIR) ? "MOUVEMENT" : "calme");
      break;
    case 4:
      Serial.printf("MQ-2 brut=%4d  (notez la valeur au repos, puis avec du gaz de briquet)\n",
                    analogRead(PIN_MQ2));
      break;
    case 5: {
      bool v = digitalRead(PIN_FLAME);
      bool flame = FLAME_ACTIVE_LOW ? !v : v;
      Serial.printf("Flamme : %s  (réglez le potentiomètre bleu du module)\n",
                    flame ? "DETECTEE" : "rien");
    } break;
    case 6: {
      int raw = analogRead(PIN_SOIL);
      Serial.printf("Sol brut=%4d  (à l'air = SOIL_RAW_DRY, dans l'eau = SOIL_RAW_WET)\n", raw);
    } break;
    case 7: {
      digitalWrite(PIN_US_TRIG, LOW); delayMicroseconds(2);
      digitalWrite(PIN_US_TRIG, HIGH); delayMicroseconds(10);
      digitalWrite(PIN_US_TRIG, LOW);
      unsigned long us = pulseIn(PIN_US_ECHO, HIGH, 25000UL);
      if (us == 0) Serial.println("HC-SR04 : pas d'écho (câblage, pont diviseur ?)");
      else Serial.printf("HC-SR04 : %.1f cm\n", us / 58.0);
    } break;
    case 8:
      if (rfid.PICC_IsNewCardPresent() && rfid.PICC_ReadCardSerial()) {
        Serial.print("Badge : ");
        for (byte i = 0; i < rfid.uid.size; i++) {
          if (rfid.uid.uidByte[i] < 0x10) Serial.print("0");
          Serial.print(rfid.uid.uidByte[i], HEX);
          if (i < rfid.uid.size - 1) Serial.print(":");
        }
        Serial.println("   <- à recopier dans l'application (Réglages > Badges)");
        rfid.PICC_HaltA();
      }
      break;
  }
}

void setup() {
  Serial.begin(115200);
  delay(300);
  int outs[] = {PIN_LED_SALON, PIN_LED_CUISINE, PIN_LED_CHAMBRE, PIN_LED_EXT,
                PIN_LED_GREEN, PIN_LED_RED, PIN_BUZZER, PIN_US_TRIG,
                PIN_RELAY_FAN, PIN_RELAY_WATER, PIN_RELAY_FIRE};
  for (int p : outs) pinMode(p, OUTPUT);
  relayWrite(PIN_RELAY_FAN, false);
  relayWrite(PIN_RELAY_WATER, false);
  relayWrite(PIN_RELAY_FIRE, false);
  pinMode(PIN_FLAME, INPUT);
  pinMode(PIN_PIR, INPUT);
  pinMode(PIN_US_ECHO, INPUT);
  pinMode(PIN_LDR, INPUT);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  dht.begin();
  SPI.begin();
  rfid.PCD_Init();
  Serial.print("RC522 version : 0x");
  Serial.println(rfid.PCD_ReadRegister(MFRC522::VersionReg), HEX);
  Serial.println("(0x91 ou 0x92 = OK ; 0x00 ou 0xFF = RC522 non détecté)");

  servo.setPeriodHertz(50);
  servo.attach(PIN_SERVO, 500, 2400);
  servo.write(SERVO_CLOSED_DEG);
  menu();
}

void loop() {
  if (Serial.available()) {
    int n = Serial.parseInt();
    while (Serial.available()) Serial.read();   // vide la fin de ligne
    if (n == 0) { current = 0; allOff(); menu(); }
    else if (n >= 1 && n <= 8) {
      current = n;
      Serial.printf("\n--- Test %d en continu (0 pour arrêter) ---\n", n);
    } else if (n >= 21 && n <= 28) {
      allOff();
      current = n;
      Serial.printf("\n--- Test du module M%d en continu (0 pour arrêter) ---\n", n - 19);
    } else if (n >= 11 && n <= 17) {
      current = 0;
      Serial.printf("\n--- Test %d ---\n", n);
      runOnce(n);
      Serial.println("--- Terminé. Tapez 0 pour le menu. ---");
    }
  }
  unsigned long period = (current == 8) ? 200 : (current == 2 ? 2000 : 500);
  if (current >= 21) period = (current == 26) ? 200 : (current == 22 ? 2000 : 500);
  if (current && millis() - tLast >= period) { tLast = millis(); if (current >= 21) moduleTest(); else readContinuous(); }
}
