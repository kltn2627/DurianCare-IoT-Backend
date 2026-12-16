// DurianCare — gửi số đo qua MQTT (EMQX), HTTP POST là đường dự phòng.
// Broker: cùng host với Backend đã tìm được. http:// (LAN) -> DC_MQTT_PORT; https:// (cloud) -> TLS, DC_MQTT_TLS_PORT.
// Đăng nhập: username = device_id,
// password = token thiết bị (rỗng với thiết bị cũ ở chế độ LOCAL). Chỉ được publish
// duriancare/devices/<id>/telemetry và subscribe duriancare/devices/<id>/config (Backend kiểm tra quyền).
// Mỗi lần thử kết nối có timeout (LAN ~4 s, TLS tối đa ~17 s, dưới watchdog 30 s) và backoff 5..60 s.
#ifndef DC_MQTT_H
#define DC_MQTT_H
#include <Arduino.h>

namespace dc {

// Hàm nhận payload cấu hình (JSON {"version":N,"publish_interval_seconds":S}) từ topic config.
typedef void (*MqttConfigHandler)(const char *payload, unsigned int length);

void mqttBegin(const char *deviceId, MqttConfigHandler onConfig);
// Gọi mỗi vòng loop() khi Wi-Fi + Backend đã sẵn sàng; tự kết nối lại theo backoff.
void mqttLoop(const String &endpointBase, const String &password);
// Gọi khi Wi-Fi mất / đổi máy chủ: ngắt phiên hiện tại để lần sau kết nối lại đúng host.
void mqttReset();
bool mqttConnected();
// true nếu broker đã nhận gói (QoS 0). false: gọi HTTP POST thay thế.
bool mqttPublishTelemetry(const String &json);
const char *mqttStateText();

}  // namespace dc

#endif
