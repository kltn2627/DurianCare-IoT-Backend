# Deploy Backend lên VPS

Toàn bộ Backend chạy bằng Docker Compose trên một VPS Ubuntu. Caddy nhận HTTPS (chứng chỉ Let's Encrypt tự động) và là cổng duy nhất mở ra internet. Web vẫn ở Netlify.

```text
Internet ──443──> Caddy ──> /iot/... (thiết bị) ──> iot-service
                        └─> mọi đường khác     ──> Gateway (JWT) ──> các service
```

Bộ file: `infrastructure/deploy/` (`docker-compose.prod.yml`, `Caddyfile`, `env.production.example`, `bootstrap-vps.sh`, `generate-secrets.sh`, `deploy.sh`, `backup.sh`).

## 0. Cần chuẩn bị

| Hạng mục | Yêu cầu |
|---|---|
| VPS | Ubuntu 22.04/24.04, **tối thiểu 4 vCPU, 8 GB RAM, 80 GB SSD** (16 GB RAM thì chạy thoải mái hơn) |
| Domain | Bản ghi `A api.duriancare.io.vn → IP VPS` (đổi tên miền thì sửa `API_DOMAIN`) |
| Quyền GitHub | Clone được repo Backend (deploy key hoặc Personal Access Token chỉ đọc) |
| File không có trong git | 2 model AI: `leaf_detector_best.pt`, `mobilenetv2_classifier_high_acc.pth` |
| Khóa ngoài | `GEMINI_API_KEY`; SMTP (Brevo) nếu gửi mail; Firebase nếu bật push |

Hệ thống đang dùng khoảng 6,7 GB RAM khi chạy đủ 18 container; file override giới hạn heap Java ở 384 MB/service và `bootstrap-vps.sh` thêm 4 GB swap.

## 1. Chuẩn bị VPS (một lần)

```bash
ssh root@<IP_VPS>
git clone -b duy/cleanup-fixes https://github.com/kltn2627/DurianCare-IoT-Backend.git /opt/duriancare
sudo bash /opt/duriancare/infrastructure/deploy/bootstrap-vps.sh
```

Script cài Docker + Compose, bật tường lửa (chỉ mở 22, 80, 443), thêm swap, xoay vòng log container và đặt `vm.max_map_count` cho Elasticsearch.

## 2. Chép model AI từ máy Windows lên VPS

Chạy trên máy Windows (PowerShell), trong thư mục repo:

```powershell
scp DurianCare-IoT-Backend\duriancare-ai-service\models\leaf_detector_best.pt DurianCare-IoT-Backend\duriancare-ai-service\models\mobilenetv2_classifier_high_acc.pth root@<IP_VPS>:/opt/duriancare/duriancare-ai-service/models/
```

## 3. Tạo `.env` production

```bash
cd /opt/duriancare/infrastructure
cp deploy/env.production.example .env
./deploy/generate-secrets.sh
nano .env
```

`generate-secrets.sh` thay mọi giá trị `CHANGE_ME_*` (mật khẩu DB, Redis, JWT, token nội bộ, admin, EMQX) bằng chuỗi ngẫu nhiên và đặt quyền `600`. Bạn tự điền:

- `API_DOMAIN`, `WEB_DOMAIN`, `ACME_EMAIL`, `CORS_ALLOWED_ORIGINS` (domain Web thật).
- `GEMINI_API_KEY`.
- SMTP (`SPRING_MAIL_USERNAME`, `SPRING_MAIL_PASSWORD`, `MAIL_FROM_ADDRESS`) hoặc `MAIL_ENABLED=false`.
- `DEFAULT_ADMIN_EMAIL` (mật khẩu admin đã được sinh; xem bằng `grep DEFAULT_ADMIN_PASSWORD .env`, đổi ngay sau lần đăng nhập đầu).

Dữ liệu cũ trên laptop không được chuyển lên VPS; VPS bắt đầu với cơ sở dữ liệu trống (xem mục 9 nếu muốn chuyển dữ liệu).

## 4. Build và chạy

```bash
./deploy/deploy.sh
```

Script kiểm tra `.env`, model AI và cấu hình Compose trước, rồi build (lần đầu 15–30 phút), chạy toàn bộ và chờ Gateway healthy. Kiểm tra từ bất kỳ máy nào:

```bash
curl -fsS https://api.duriancare.io.vn/actuator/health
curl -fsS https://api.duriancare.io.vn/iot/actuator/health
```

## 5. Trỏ Web, Mobile, thiết bị về VPS

**Netlify** (Site settings → Environment variables), rồi deploy lại:

| Biến | Giá trị |
|---|---|
| `DURIANCARE_API_URL` | `https://api.duriancare.io.vn` |
| `CHAT_SERVICE_URL` | `https://api.duriancare.io.vn` |
| `NEXT_PUBLIC_CHAT_SOCKET_URL` | `https://api.duriancare.io.vn` |
| `IOT_SERVICE_URL` | `https://api.duriancare.io.vn` |

**Mobile:** đặt `EXPO_PUBLIC_API_BASE_URL=https://api.duriancare.io.vn` trong `.env` của Mobile rồi build APK mới (biến được nhúng lúc build).

**Thiết bị ESP32:** ở chế độ CLOUD mọi thiết bị phải được kích hoạt bằng mã nhận.
1. Trên Web, mở thiết bị và tạo **mã nhận** mới.
2. Trên thiết bị: giữ BOOT 5 giây lúc cấp nguồn để mở portal `DurianCare-Setup-…` (thao tác này xóa cấu hình cũ trên bo), vào `http://192.168.4.1`, nhập Wi-Fi (WPA2), **Server URL** `https://api.duriancare.io.vn/iot` và **mã nhận**.
3. Thiết bị tự gọi `/activate`, lưu token và gửi số đo qua HTTPS. MQTT chỉ dùng trong LAN (broker không mở ra internet, xem `docs/IOT_MQTT.md`).

## 6. Sao lưu tự động

```bash
crontab -e
# thêm dòng:
30 2 * * * /opt/duriancare/infrastructure/deploy/backup.sh >> /var/log/duriancare-backup.log 2>&1
```

Bản sao lưu ở `/var/backups/duriancare`, giữ 7 ngày. Nên chép định kỳ ra ngoài VPS (ví dụ `rsync` về máy khác).

Khôi phục:

```bash
docker exec -i duriancare-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists' < /var/backups/duriancare/postgres-<thời_điểm>.dump
docker exec -i duriancare-mongodb sh -c 'mongorestore --drop --archive --gzip -u "$MONGO_INITDB_ROOT_USERNAME" -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin' < /var/backups/duriancare/mongo-<thời_điểm>.archive.gz
```

## 7. Cập nhật và quay lại bản cũ

```bash
cd /opt/duriancare/infrastructure && ./deploy/deploy.sh          # kéo code mới, build lại, khởi động lại
git -C /opt/duriancare checkout <commit_cũ> && ./deploy/deploy.sh --no-pull   # quay lại bản trước
```

Không chạy `docker compose down -v`: lệnh này xóa volume (toàn bộ dữ liệu).

## 8. Quản trị

- Xem log: `docker logs -f duriancare-gateway` (hoặc tên service khác).
- Trạng thái: `docker compose -p duriancare -f docker-compose.yml -f deploy/docker-compose.prod.yml ps`.
- Dashboard EMQX chỉ nghe trên `127.0.0.1` của VPS: trên máy bạn chạy `ssh -L 18083:127.0.0.1:18083 root@<IP_VPS>` rồi mở `http://localhost:18083` (tài khoản `EMQX_DASHBOARD_*` trong `.env`).
- Push FCM: đặt file service account vào `infrastructure/secrets/firebase-service-account.json`, `FCM_ENABLED=true` trong `.env`, chạy lại `deploy.sh` (chi tiết `docs/FCM_SETUP_GUIDE.md`).

## 9. Chuyển dữ liệu từ laptop lên VPS (tùy chọn)

Trên laptop chạy `backup.sh` tương đương bằng tay (hoặc `docker exec ... pg_dump` / `mongodump` như trong script), chép 2 file lên VPS bằng `scp`, rồi khôi phục theo mục 6. Dữ liệu demo (`scripts/demo-seed`) cũng có thể chạy lại trên VPS thay vì chuyển.

## 10. Lỗi thường gặp

| Hiện tượng | Nguyên nhân / cách xử lý |
|---|---|
| Caddy báo lỗi chứng chỉ | DNS chưa trỏ đúng IP hoặc cổng 80/443 bị chặn ở nhà cung cấp VPS |
| Elasticsearch khởi động lại liên tục | Thiếu `vm.max_map_count` (chạy lại `bootstrap-vps.sh`) hoặc thiếu RAM |
| Container bị kill (exit 137) | Hết RAM: kiểm tra `free -h`, nâng VPS hoặc giảm `-Xmx` trong `JAVA_TOOL_OPTIONS` |
| Thiết bị báo 401 | Chưa kích hoạt bằng mã nhận (chế độ `REQUIRED`) |
| Web đăng nhập được nhưng không có dữ liệu | Netlify chưa đổi biến và deploy lại; hoặc `CORS_ALLOWED_ORIGINS` sai domain |

## 11. CI/CD trên GitHub

**CI** (`.github/workflows/ci.yml`) chạy khi push lên `main`, `dev`, `duy/**` và mọi PR vào `dev`/`main`:

| Job | Kiểm tra |
|---|---|
| Spring Boot modules | `mvn clean test` toàn bộ module Java |
| IoT service | `npm test` (có PostgreSQL tạm cho test fixture) |
| Chat service | type check, test bảo mật |
| AI service | unit test Python |
| Validate Docker Compose | compose dev, compose production (chỉ Caddy được mở cổng public), Caddyfile, cú pháp script deploy |
| Docker build | build image IoT và chat |

**CD** (`.github/workflows/deploy.yml`) tự deploy khi CI xanh trên `main`, hoặc bấm tay (*Actions → Deploy to VPS → Run workflow*, có thể chọn branch/commit). Khi chưa bật thì job bị bỏ qua, không báo đỏ.

Bật CD sau khi VPS chạy được bằng tay (mục 1–4):

1. Trên VPS tạo khóa SSH riêng cho GitHub: `ssh-keygen -t ed25519 -f ~/.ssh/github_deploy -N ""`, rồi `cat ~/.ssh/github_deploy.pub >> ~/.ssh/authorized_keys`.
2. Repo GitHub → *Settings → Secrets and variables → Actions*:
   - **Secrets**: `VPS_HOST` (IP), `VPS_USER` (ví dụ `root`), `VPS_SSH_KEY` (nội dung file `~/.ssh/github_deploy`), `VPS_PORT` nếu khác 22.
   - **Variables**: `DEPLOY_ENABLED=true`, `API_DOMAIN=api.duriancare.io.vn`; tùy chọn `DEPLOY_PATH` (mặc định `/opt/duriancare`), `DEPLOY_BRANCH` (mặc định `main`).
3. Trên VPS repo phải `git fetch` được (repo riêng tư: thêm deploy key chỉ đọc của VPS vào repo).

Mỗi lần deploy: SSH vào VPS, checkout đúng commit vừa qua CI, chạy `infrastructure/deploy/deploy.sh --no-pull`, rồi gọi `https://<API_DOMAIN>/actuator/health` và `/iot/actuator/health` từ GitHub để xác nhận.
