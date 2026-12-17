# Hướng dẫn thiết bị IoT: đổi mạng, thêm thiết bị, nhập mã

Áp dụng cho trạm cảm biến ESP32 (`esp32-01`, firmware 2.2.1) và camera ESP32-CAM (`ESP32-CAM-001`).
Web: https://duriancare.io.vn

## 1. Cần nhớ trước

- **Thiết bị và điện thoại/laptop không cần chung mạng.** Thiết bị gửi dữ liệu lên VPS qua internet, bạn xem trên web từ mạng nào cũng được.
- **Đổi mạng không phải thêm lại thiết bị và không cần mã mới.** Chỉ khai báo Wi-Fi mới cho thiết bị.
- Chỉ dùng được Wi-Fi **2,4 GHz**, không có trang đăng nhập (Wi-Fi quán, trường học thường không được).
- Có 2 loại mã khác nhau:

| Tên | Ví dụ | Lấy ở đâu |
|---|---|---|
| Mã thiết bị | `esp32-01` | Ghi sẵn trong firmware, không đổi được từ web |
| Mã kích hoạt (trên thiết bị ghi "Mã nhận thiết bị") | `ABCDE-12345` | Quản trị viên cấp, hiện **một lần**, dùng trong 72 giờ |

## 2. Đổi sang Wi-Fi khác

### Cách A: không phải cài đặt gì (nên dùng khi demo)

Phát hotspot điện thoại, đặt **tên và mật khẩu giống hệt** Wi-Fi thiết bị đang nhớ, băng tần 2,4 GHz
(iPhone: bật "Tối đa hóa khả năng tương thích"). Cắm nguồn, thiết bị tự vào mạng sau khoảng 1 phút.

### Cách B: khai báo Wi-Fi mới

1. Tắt Wi-Fi cũ hoặc mang thiết bị ra khỏi vùng phủ sóng, rồi cắm nguồn.
2. Chờ 4–5 phút. Thiết bị thử mạng cũ 6 lần không được thì phát Wi-Fi **`DurianCare-Setup-XXXX`** (4 ký tự cuối địa chỉ MAC), mở trong 10 phút. Hết 10 phút nó thử lại mạng cũ, rồi lại phát tiếp.
3. Điện thoại vào Wi-Fi đó. Nếu máy báo "không có internet" thì vẫn chọn giữ kết nối; nên tắt 4G.
4. Trang cài đặt tự mở. Nếu không, mở `http://192.168.4.1`. Bấm **Configure WiFi**.
5. Điền:

| Ô | Điền gì |
|---|---|
| SSID / Password | Wi-Fi mới |
| Server URL | Giữ nguyên `https://api.duriancare.io.vn/iot` (không xóa, không thêm `/` ở cuối) |
| Mã nhận thiết bị | **Để trống** |

6. Bấm **Save**. Thiết bị khởi động lại, vào mạng mới và hiện trực tuyến trên web sau khoảng 1–2 phút.

Có 2 thiết bị thì làm lần lượt từng cái, phân biệt bằng 4 ký tự cuối tên Wi-Fi.

### Kiểm tra đã đổi xong

- Web → **Cảm biến IoT**: thiết bị trực tuyến, giờ đo cuối là hiện tại.
- Web → **Camera IoT**: có hình mới.
- Vẫn không lên: cắm USB, mở Serial Monitor ở 115200 và đọc dòng:
  - `[wifi] OK — IP …`: đã vào Wi-Fi.
  - `[wifi] Lượt kết nối hết hạn … lỗi 3/6`: sai mật khẩu, sóng yếu hoặc mạng 5 GHz.
  - `[portal] Mở portal cấu hình …`: đang phát Wi-Fi cài đặt.

## 3. Thêm một thiết bị mới

### Bước 0. Mạch phải có mã riêng

Mã thiết bị nằm trong firmware. Nạp y nguyên firmware cũ cho mạch thứ hai sẽ thành hai mạch trùng mã.

- Trạm cảm biến: `arduino/sketch_jul25a/sketch_jul25a.ino`, dòng `const char *deviceId = "esp32-01";` → ví dụ `"esp32-02"`.
- Camera: `CAMERA_ID` trong `arduino/CameraWebServer/camera_registry_config.h` → ví dụ `ESP32-CAM-002`.

### Bước 1. Quản trị viên tạo mã

Đăng nhập tài khoản quản trị → **Thiết bị IoT** → nhập mã thiết bị đúng như trong firmware → chọn loại → **Đăng ký**.
Chép ngay mã kích hoạt vì chỉ hiện một lần. Lỡ mất thì cấp mã lại ở danh sách bên dưới.

### Bước 2. Nhập mã vào thiết bị

Cắm nguồn. Mạch chưa có Wi-Fi sẽ phát `DurianCare-Setup-XXXX` ngay. Làm như mục 2 cách B, nhưng:

- Server URL: `https://api.duriancare.io.vn/iot`
- Mã nhận thiết bị: nhập mã ở bước 1

### Bước 3. Nhập mã trên web để gắn vào vườn

Đăng nhập tài khoản **chủ vườn** → **Cảm biến IoT** → **Thêm thiết bị** → nhập mã thiết bị, **cùng mã kích hoạt đó**, chọn trang trại và khu.

Bước 2 và 3 làm trước cái nào cũng được, miễn trong 72 giờ.

## 4. Thử khi không có thiết bị thật

Thử được toàn bộ phần web:

1. Quản trị viên đăng ký `esp32-test-01`, loại Cảm biến, chép mã.
2. Chủ vườn → Thêm thiết bị → **cố ý nhập sai** một ký tự: phải báo mã không đúng.
3. Nhập đúng: thiết bị xuất hiện trong vườn, ở trạng thái chưa có dữ liệu. Như vậy là đúng.
4. Nhập lại chính mã đó lần nữa: phải báo đã dùng.

Không nhập sai quá 4 lần: sai 5 lần thì mã bị khóa, phải cấp mã mới.

## 5. Lỗi hay gặp khi nhập mã

| Web báo | Nghĩa là | Xử lý |
|---|---|---|
| Mã không đúng (400) | Sai mã thiết bị hoặc mã kích hoạt | Kiểm tra cả hai, viết đúng chữ hoa/thường của mã thiết bị |
| Đã được dùng (409) | Thiết bị đã thuộc một vườn | Không cần thêm lại |
| Hết hạn (410) | Quá 72 giờ | Quản trị viên cấp mã mới |
| Bị khóa (429) | Nhập sai 5 lần | Quản trị viên cấp mã mới |

## 6. Cài lại từ đầu (chỉ khi cách khác không được)

1. Khi thiết bị **đang có nguồn**: bấm rồi thả nút EN/RST, ngay sau đó bấm giữ **BOOT** (camera: IO0) đủ 5 giây.
   Không giữ BOOT trong lúc cắm nguồn hoặc lúc bấm RST: mạch sẽ vào chế độ nạp chương trình và đứng im.
2. Cách này xóa cả khóa đăng nhập của thiết bị. Quản trị viên vào **Thiết bị IoT** → **Cấp mã kích hoạt lại**.
3. Nhập mã đó **chỉ trong trang cài đặt của thiết bị**, kèm Wi-Fi và Server URL. Không cần thêm lại trên web: thiết bị vẫn thuộc vườn cũ, dữ liệu cũ còn nguyên.

## 7. Danh sách kiểm tra trước buổi demo

- [ ] Thử đổi mạng ở nhà ít nhất một lần, đừng để tới lúc demo.
- [ ] Mang hotspot đặt trùng tên và mật khẩu Wi-Fi đã lưu (cách A) để dự phòng.
- [ ] Cắm nguồn trước 5 phút; đặt camera gần nguồn phát vì ESP32-CAM bắt sóng yếu.
- [ ] Mở web, xem giờ đo cuối và hình camera.
- [ ] Nếu demo thêm thiết bị: đăng ký sẵn mã mới trong vòng 72 giờ.
