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
- Broker = host của Backend tìm được (Server URL trong NVS hoặc beacon). `http://` (LAN) → cổng 1883; `https://` (cloud) → MQTT **TLS cổng 8883**, kiểm tra chứng chỉ bằng bundle CA của ESP32 (từ firmware 2.2.0).
- Broker chưa kết nối, gửi lỗi, hoặc sai token (thử lại sau 5 phút): số đo đi bằng HTTP, không mất mẫu.
- Tắt MQTT: `#define DC_MQTT_ENABLED 0`.

## Kiểm tra

```bash
npm test --prefix duriancare-iot-service   # test/mqtt-ingest.test.js: auth, ACL, ingest, config
```

Log khi thiết bị gửi qua MQTT: `📡 [IoT Push] MQTT OK -> duriancare/devices/<id>/telemetry` (Serial). Phía server, tin bị từ chối được ghi `[mqtt] Telemetry from <uid> refused (<status>)`.

## Triển khai cloud

```text
ESP32 ──TLS 8883──> mqtt-tls (nginx) ──1883, mạng Docker──> EMQX ──> iot-service
```

- Cổng 1883 không mở ra internet. `mqtt-tls` (`infrastructure/deploy/mqtt-tls/`) giải mã TLS bằng chính chứng chỉ Let's Encrypt mà Caddy xin cho `API_DOMAIN`, tự nạp lại khi chứng chỉ được gia hạn.
- Xác thực không đổi: username = clientid = `device_uid`, password = token thiết bị; EMQX hỏi `iot-service` cho từng kết nối và từng topic.
- Thiết bị chỉ kết nối TLS khi đã có giờ đúng (NTP) và đã có token (kích hoạt bằng mã nhận). Lúc chờ, hoặc khi MQTT lỗi, số đo đi qua HTTPS.
- Dòng log khi kết nối được: `[mqtt] Đã kết nối broker api.duriancare.io.vn:8883 qua TLS`.
