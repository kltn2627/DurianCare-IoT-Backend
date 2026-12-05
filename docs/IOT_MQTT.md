# MQTT cho trạm cảm biến

Trạm cảm biến (firmware 2.1.0) gửi số đo qua MQTT tới EMQX; HTTP `POST /api/v1/sensors/data` là đường dự phòng. Camera vẫn dùng HTTP (ảnh, heartbeat, lệnh).

## Luồng

```text
ESP32 ──MQTT──> EMQX :1883 ──> iot-service (subscribe duriancare/devices/+/telemetry)
  │               │  hỏi quyền: POST /internal/mqtt/auth, /internal/mqtt/acl (X-Internal-Token)
  │               └─ config:  duriancare/devices/<uid>/config  (QoS 1) ──> ESP32
  └──HTTP (dự phòng)──> POST /api/v1/sensors/data
```

Cả hai đường gọi chung `ingestSensorReading` trong `src/main.js`: cùng kiểm tra giá trị, cùng trường chất lượng (`soil_raw`, `soil_status`, `dht_status`), `wifi_rssi`, `firmware_version`, `config_version`, Kafka, cảnh báo và cấu hình từ xa.

## Topic và quyền

| Topic | Thiết bị được | Payload |
|---|---|---|
| `duriancare/devices/<uid>/telemetry` | publish | JSON giống body HTTP; `device_id` có thể bỏ, nếu có phải khớp `<uid>` |
| `duriancare/devices/<uid>/config` | subscribe | `{"version":N,"publish_interval_seconds":S}` khi có cấu hình chưa áp dụng |

Mọi topic khác bị từ chối (`no_match = deny`, `deny_action = disconnect`).

## Xác thực (EMQX → iot-service)

- `username` = `device_uid`, `clientid` = `device_uid`, `password` = token thiết bị (cấp khi kích hoạt bằng mã nhận, giống `X-Device-Token`).
- Thiết bị chưa có token: chỉ được nhận ở chế độ LOCAL (`IOT_DEVICE_AUTH_MODE` khác `REQUIRED`), như đường HTTP.
- Thiết bị phải ở trạng thái `CLAIMED`. Không có kết nối ẩn danh.
- iot-service đăng nhập bằng `MQTT_SERVICE_USERNAME` / `MQTT_SERVICE_PASSWORD` (mặc định dùng `INTERNAL_SERVICE_TOKEN`), là superuser.

Cấu hình EMQX nằm trong biến môi trường `EMQX_AUTHENTICATION` và `EMQX_AUTHORIZATION__SOURCES` của service `emqx` trong `infrastructure/docker-compose.yml`.

## Firmware

- `arduino/sketch_jul25a/dc_mqtt.*`, hằng số `DC_MQTT_*` trong `duriancare_config.h`. Cần thư viện **PubSubClient** (Nick O'Leary).
- Broker = host của Backend `http://` tìm được (Server URL trong NVS hoặc beacon), cổng 1883. Backend `https://` (cloud) chưa có broker TLS nên thiết bị giữ HTTP.
- Broker chưa kết nối, gửi lỗi, hoặc sai token (thử lại sau 5 phút): số đo đi bằng HTTP, không mất mẫu.
- Tắt MQTT: `#define DC_MQTT_ENABLED 0`.

## Kiểm tra

```bash
npm test --prefix duriancare-iot-service   # test/mqtt-ingest.test.js: auth, ACL, ingest, config
```

Log khi thiết bị gửi qua MQTT: `📡 [IoT Push] MQTT OK -> duriancare/devices/<id>/telemetry` (Serial). Phía server, tin bị từ chối được ghi `[mqtt] Telemetry from <uid> refused (<status>)`.

## Triển khai cloud

Mở cổng 1883 ra Internet là không mã hóa. Khi deploy: dùng listener TLS 8883 của EMQX với chứng chỉ thật, đổi `DC_MQTT_PORT` và dùng `WiFiClientSecure` trong `dc_mqtt.cpp`, hoặc giữ thiết bị ngoài LAN ở HTTPS.
