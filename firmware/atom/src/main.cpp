// PawPad 標準ファーム（Atom系）
// UGOKU Pad / PawPad の Bluetooth 通信を受けて、ミニかわロボのサーボを動かす。
//   ch1 = 旋回（左右）  ch2 = 前後  ch3 = アーム   値は 2〜254、まんなか 128
// 車輪には (前後 ± 左右) / 2 を出す（ミニかわロボのサンプル MiniLeopard と同じ混ぜ方・同じピン）。
// 機体名は書き込み画面が pawcfg 区画に書く（例: MiniKawa3）。無ければ MiniKawa-XXXX（MACの下4桁）。
// AtomS3 / AtomS3R では M5Stack-Avatar の顔を出す。
//
// MIT License  (c) 2026 sin1n24
#include <M5Unified.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#include <esp_partition.h>
#include <esp_mac.h>
#if PAWPAD_AVATAR
#include <Avatar.h>
#endif

static const char *VERSION = "pawpad-atom 1.0";
static const char *SERVICE_UUID = "4fafc201-1fb5-459e-8fcc-c5c9c331914b";
static const char *CHARACTERISTIC_UUID = "beb5483e-36e1-4688-b7f5-ea07361b26a8";

// ───────── 設定（pawcfg 区画） ─────────
// 先頭 8 バイトが "PAWCFG1\0"、続く 32 バイトが機体名（\0 終わり）。残りは 0xFF
static char deviceName[32] = "";

static void loadConfig() {
  const esp_partition_t *part = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, (esp_partition_subtype_t)0x99, "pawcfg");
  uint8_t buf[40];
  if (part && esp_partition_read(part, 0, buf, sizeof(buf)) == ESP_OK && memcmp(buf, "PAWCFG1", 8) == 0) {
    memcpy(deviceName, buf + 8, 31);
    deviceName[31] = '\0';
    // 使える文字だけ残す（英数字と - _）
    for (char *p = deviceName; *p; p++) {
      if (!isalnum((unsigned char)*p) && *p != '-' && *p != '_') {
        *p = '\0';
        break;
      }
    }
  }
  if (deviceName[0] == '\0') {
    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_BT);
    snprintf(deviceName, sizeof(deviceName), "MiniKawa-%02X%02X", mac[4], mac[5]);
  }
}

// ───────── サーボ（MiniLeopard と同じピンとパルス幅） ─────────
static const int LEDC_BITS = 10;     // 50Hz で 1カウント ≒ 19.5µs
static const int PULSE_MIN = 26;     // -90°
static const int PULSE_MAX = 125;    // +90°
static int servoPins[4];
static int servoCount = 0;

static void initServos() {
  if (M5.getBoard() == m5::board_t::board_M5Atom || M5.getBoard() == m5::board_t::board_M5AtomPsram ||
      M5.getBoard() == m5::board_t::board_M5AtomU || M5.getBoard() == m5::board_t::board_M5AtomEcho) {
    const int pins[4] = {22, 19, 23, 33};
    memcpy(servoPins, pins, sizeof(pins));
  } else {
    // AtomS3 系（AtomS3 / AtomS3 Lite / AtomS3R）
    const int pins[4] = {5, 6, 7, 8};
    memcpy(servoPins, pins, sizeof(pins));
  }
  servoCount = 4;
  for (int i = 0; i < servoCount; i++) {
    ledcSetup(i, 50, LEDC_BITS);
    ledcAttachPin(servoPins[i], i);
  }
}

static void writeServo(int index, int degree) {
  degree = constrain(degree, -90, 90);
  ledcWrite(index, map(degree, -90, 90, PULSE_MIN, PULSE_MAX));
}

// 左右の車輪とアーム（左右対称に2つ）
static void drive(int turn, int throttle, int arm) {
  writeServo(0, (throttle + turn) / 2);
  writeServo(1, -(throttle - turn) / 2);
  writeServo(2, arm);
  writeServo(3, -arm);
}

// ───────── 受信 ─────────
static volatile uint8_t channels[256];
static volatile uint32_t lastPacketMs = 0;
static volatile bool connected = false;
static BLEServer *server = nullptr;

class PadCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *ch) override {
    std::string raw = ch->getValue();
    if (raw.length() != 19) return;
    uint8_t cs = 0;
    for (int i = 0; i < 18; i++) cs ^= (uint8_t)raw[i];
    if (cs != (uint8_t)raw[18]) return;
    for (int i = 0; i < 9; i++) {
      uint8_t c = raw[2 * i];
      uint8_t v = raw[2 * i + 1];
      if (c != 0xFF && v != 0xFF) channels[c] = v;  // 0xFF は空き枠・未受信
    }
    lastPacketMs = millis();
  }
};

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *) override { connected = true; }
  void onDisconnect(BLEServer *) override {
    connected = false;
    BLEDevice::startAdvertising();  // すぐに次の接続を待つ
  }
};

static void startBle() {
  BLEDevice::init(deviceName);
  server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());
  BLEService *service = server->createService(SERVICE_UUID);
  BLECharacteristic *ch = service->createCharacteristic(
      CHARACTERISTIC_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE |
                               BLECharacteristic::PROPERTY_WRITE_NR | BLECharacteristic::PROPERTY_NOTIFY);
  ch->addDescriptor(new BLE2902());
  ch->setCallbacks(new PadCallbacks());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
}

// ───────── 表示（LED か アバター） ─────────
static bool hasDisplay = false;
static int ledPin = -1;

static void led(uint8_t r, uint8_t g, uint8_t b) {
  if (ledPin >= 0) neopixelWrite(ledPin, r, g, b);
}

#if PAWPAD_AVATAR
static m5avatar::Avatar avatar;
static uint32_t moodUntil = 0;

static void mood(m5avatar::Expression e, uint32_t ms = 0) {
  avatar.setExpression(e);
  moodUntil = ms ? millis() + ms : 0;
}

static void showName() {
  avatar.setSpeechText(deviceName);
  moodUntil = millis() + 2500;
}
#endif

void setup() {
  auto cfg = M5.config();
  M5.begin(cfg);
  Serial.begin(115200);
  for (int i = 0; i < 256; i++) channels[i] = 0xFF;
  loadConfig();
  Serial.printf("%s  name=%s\n", VERSION, deviceName);

  switch (M5.getBoard()) {
    case m5::board_t::board_M5Atom:
    case m5::board_t::board_M5AtomPsram:
    case m5::board_t::board_M5AtomU:
    case m5::board_t::board_M5AtomEcho:
      ledPin = 27;
      break;
    case m5::board_t::board_M5AtomS3Lite:
      ledPin = 35;
      break;
    default:
      break;
  }
  hasDisplay = M5.Display.width() > 0 && M5.Display.height() > 0 && ledPin < 0;

  initServos();
  drive(0, 0, 0);
  startBle();

#if PAWPAD_AVATAR
  if (hasDisplay) {
    // 起動時に機体名を大きく出す
    M5.Display.setRotation(2);
    M5.Display.fillScreen(TFT_BLACK);
    M5.Display.setTextColor(TFT_WHITE);
    M5.Display.setTextDatum(middle_center);
    M5.Display.setFont(&fonts::Font4);
    M5.Display.drawString(deviceName, M5.Display.width() / 2, M5.Display.height() / 2);
    delay(1500);
    avatar.setScale(0.4);
    avatar.setPosition(-56, -96);
    avatar.init();
    mood(m5avatar::Expression::Sleepy);
  }
#endif
}

void loop() {
  M5.update();
  const uint32_t now = millis();
  // 受信が 0.5 秒とだえたら止める（電波切れ・アプリの終了）
  const bool fresh = connected && now - lastPacketMs < 500;

  // MiniLeopard と同じく「128 − 値」（未受信のチャンネルは 0 = 止まる）
  auto centered = [](uint8_t v) { return v == 0xFF ? 0 : 128 - (int)v; };
  int turn = fresh ? centered(channels[1]) : 0;
  int throttle = fresh ? centered(channels[2]) : 0;
  int arm = fresh ? centered(channels[3]) : 0;
  drive(turn, throttle, arm);

  static bool wasConnected = false;
  if (connected != wasConnected) {
    wasConnected = connected;
#if PAWPAD_AVATAR
    if (hasDisplay) {
      if (connected) {
        avatar.setSpeechText("");
        mood(m5avatar::Expression::Happy, 1500);
      } else {
        mood(m5avatar::Expression::Sad, 2000);
      }
    }
#endif
  }

  if (!hasDisplay) {
    // LED: 待っている間は青く点滅、つながったら緑（受信が止まっていれば黄）
    if (!connected) led(0, 0, (now / 400) % 2 ? 40 : 0);
    else if (fresh) led(0, 40, 0);
    else led(40, 30, 0);
  }

#if PAWPAD_AVATAR
  if (hasDisplay) {
    if (M5.BtnA.wasClicked()) showName();
    if (moodUntil && now > moodUntil) {
      moodUntil = 0;
      avatar.setSpeechText("");
      mood(connected ? m5avatar::Expression::Neutral : m5avatar::Expression::Sleepy);
    }
    if (connected && !moodUntil) {
      // アームを大きく上げたら怒り顔、走っている速さで口を開ける
      static bool angry = false;
      bool nowAngry = abs(arm) > 60;
      if (nowAngry != angry) {
        angry = nowAngry;
        avatar.setExpression(angry ? m5avatar::Expression::Angry : m5avatar::Expression::Neutral);
      }
      avatar.setMouthOpenRatio(min(1.0f, (abs(throttle) + abs(turn)) / 160.0f));
    }
  }
#else
  if (M5.BtnA.wasClicked()) {
    // 画面のない機種: 名前をシリアルに出す（PCでの確認用）
    Serial.printf("name=%s\n", deviceName);
  }
#endif
  delay(10);
}
