// DurianCare — MQTT cho trạm cảm biến. Cần thư viện PubSubClient (Nick O'Leary) trong Library Manager.
#include "dc_mqtt.h"
#include <WiFi.h>
#include <PubSubClient.h>
#include "duriancare_config.h"

namespace dc {

static WiFiClient s_net;
static PubSubClient s_client(s_net);
static String s_deviceId;
static String s_host;
static String s_telemetryTopic;
static String s_configTopic;
static MqttConfigHandler s_onConfig = nullptr;
static unsigned long s_nextAttemptMs = 0;
static uint8_t s_failures = 0;
static int s_lastState = MQTT_DISCONNECTED;

static bool timeReached(unsigned long now, unsigned long at) { return (long)(now - at) >= 0; }

// "http://192.168.1.10:3001" -> "192.168.1.10". Chỉ dùng MQTT không mã hóa cho Backend http:// trong LAN;
// Backend https:// (cloud) cần broker TLS riêng nên giữ HTTP.
static String hostFromBase(const String &base) {
  if (!base.startsWith("http://")) return "";
  int start = 7;
  int end = base.indexOf('/', start);
  String hostPort = end < 0 ? base.substring(start) : base.substring(start, end);
  int colon = hostPort.lastIndexOf(':');
  return colon < 0 ? hostPort : hostPort.substring(0, colon);
}

static void onMessage(char *topic, byte *payload, unsigned int length) {
  if (s_onConfig && s_configTopic == topic && length > 0 && length <= 512) {
    s_onConfig((const char *)payload, length);
  }
}

void mqttBegin(const char *deviceId, MqttConfigHandler onConfig) {
  s_deviceId = deviceId;
  s_onConfig = onConfig;
  s_telemetryTopic = String("duriancare/devices/") + deviceId + "/telemetry";
  s_configTopic = String("duriancare/devices/") + deviceId + "/config";
  s_client.setBufferSize(DC_MQTT_BUFFER_BYTES);
  s_client.setKeepAlive(DC_MQTT_KEEPALIVE_S);
  s_client.setSocketTimeout(DC_MQTT_SOCKET_TIMEOUT_S);
  s_client.setCallback(onMessage);
}

void mqttReset() {
  if (s_client.connected()) s_client.disconnect();
  s_host = "";
  s_failures = 0;
  s_nextAttemptMs = millis();
}

bool mqttConnected() { return s_client.connected(); }

void mqttLoop(const String &endpointBase, const String &password) {
  String host = hostFromBase(endpointBase);
  if (host.length() == 0) {
    if (s_client.connected()) s_client.disconnect();
    return;
  }
  if (host != s_host) {
    if (s_client.connected()) s_client.disconnect();
    s_host = host;
    s_client.setServer(s_host.c_str(), DC_MQTT_PORT);
    s_failures = 0;
    s_nextAttemptMs = millis();
  }
  if (s_client.connected()) {
    s_client.loop();
    return;
  }
  if (!timeReached(millis(), s_nextAttemptMs)) return;

  s_net.setTimeout(DC_MQTT_SOCKET_TIMEOUT_S * 1000);
  bool ok = s_client.connect(s_deviceId.c_str(), s_deviceId.c_str(), password.c_str());
  s_lastState = s_client.state();
  if (ok && s_client.subscribe(s_configTopic.c_str(), 1)) {
    s_failures = 0;
    Serial.printf("📶 [mqtt] Đã kết nối broker %s:%d (topic %s)\n", s_host.c_str(), DC_MQTT_PORT, s_telemetryTopic.c_str());
    return;
  }
  if (ok) s_client.disconnect();
  if (s_failures < 255) s_failures++;
  unsigned long wait;
  if (s_lastState == MQTT_CONNECT_BAD_CREDENTIALS || s_lastState == MQTT_CONNECT_UNAUTHORIZED) {
    wait = DC_MQTT_AUTH_RETRY_MS;  // sai token / chưa nhận: không thử dồn dập, HTTP vẫn gửi số đo
  } else {
    wait = DC_MQTT_RETRY_MIN_MS << (s_failures > 4 ? 4 : s_failures - 1);
    if (wait > DC_MQTT_RETRY_MAX_MS) wait = DC_MQTT_RETRY_MAX_MS;
    wait += esp_random() % 1000;
  }
  s_nextAttemptMs = millis() + wait;
  Serial.printf("[mqtt] Chưa kết nối được broker %s:%d (%s) — dùng HTTP, thử lại sau %lus\n",
                s_host.c_str(), DC_MQTT_PORT, mqttStateText(), wait / 1000);
}

bool mqttPublishTelemetry(const String &json) {
  if (!s_client.connected()) return false;
  bool ok = s_client.publish(s_telemetryTopic.c_str(), json.c_str());
  if (!ok) {
    Serial.println("[mqtt] Gửi thất bại — chuyển sang HTTP cho lần này.");
    s_client.disconnect();
    s_nextAttemptMs = millis();
  }
  return ok;
}

const char *mqttStateText() {
  switch (s_lastState) {
    case MQTT_CONNECTION_TIMEOUT: return "hết thời gian chờ";
    case MQTT_CONNECTION_LOST: return "mất kết nối";
    case MQTT_CONNECT_FAILED: return "không mở được kết nối TCP";
    case MQTT_DISCONNECTED: return "chưa kết nối";
    case MQTT_CONNECTED: return "đã kết nối";
    case MQTT_CONNECT_BAD_PROTOCOL: return "sai giao thức";
    case MQTT_CONNECT_BAD_CLIENT_ID: return "client id bị từ chối";
    case MQTT_CONNECT_UNAVAILABLE: return "broker không sẵn sàng";
    case MQTT_CONNECT_BAD_CREDENTIALS: return "sai token thiết bị";
    case MQTT_CONNECT_UNAUTHORIZED: return "thiết bị chưa được phép";
    default: return "lỗi khác";
  }
}

}  // namespace dc
