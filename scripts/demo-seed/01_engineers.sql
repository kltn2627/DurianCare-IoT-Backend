-- Demo engineers connected to the farmer account minhdii1510@gmail.com (thesis demo, local dev DB only).
-- Fixed ids (prefix d3m0...) make it idempotent and easy to remove: see 99_remove_demo.sql.
-- Emails use the reserved .example domain; passwords are random bcrypt hashes nobody knows (no login).
BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

WITH engineers(id, email, full_name, phone, province, bio, workplace, specialization, years, joined) AS (
  VALUES
  ('d3a00000-0000-4000-8000-000000000001'::uuid, 'hau.nguyen@kysu.duriancare.example', 'TS. Nguyễn Văn Hậu', '+84900000101', 'Tiền Giang',
   'Tiến sĩ Bảo vệ thực vật, 14 năm theo dõi bệnh cháy lá, thối rễ và đốm lá trên sầu riêng vùng Đồng bằng sông Cửu Long.',
   'Viện Cây ăn quả miền Nam', 'Bảo vệ thực vật – bệnh hại sầu riêng', 14, '2026-05-06 08:15:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000002'::uuid, 'linh.tran@kysu.duriancare.example', 'ThS. Trần Thị Mỹ Linh', '+84900000102', 'Tiền Giang',
   'Thạc sĩ Khoa học cây trồng, tư vấn dinh dưỡng theo giai đoạn: phục hồi sau thu hoạch, làm bông, nuôi trái.',
   'Chi cục Trồng trọt và Bảo vệ thực vật Tiền Giang', 'Dinh dưỡng cây trồng', 9, '2026-05-18 09:40:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000003'::uuid, 'bao.le@kysu.duriancare.example', 'KS. Lê Quốc Bảo', '+84900000103', 'Tiền Giang',
   'Kỹ sư nông học, phụ trách quy trình VietGAP cho các vườn sầu riêng thành viên hợp tác xã.',
   'Hợp tác xã Sầu riêng Ngũ Hiệp', 'Kỹ thuật canh tác sầu riêng VietGAP', 11, '2026-06-02 14:05:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000004'::uuid, 'tuan.pham@kysu.duriancare.example', 'KS. Phạm Minh Tuấn', '+84900000104', 'Bến Tre',
   'Chuyên tưới nhỏ giọt, quản lý mặn và xiết nước kích thích ra hoa cho sầu riêng.',
   'Trung tâm Khuyến nông Bến Tre', 'Tưới tiêu và quản lý nước', 7, '2026-06-11 10:30:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000005'::uuid, 'truc.vo@kysu.duriancare.example', 'ThS. Võ Thị Thanh Trúc', '+84900000105', 'Cần Thơ',
   'Giảng viên Bệnh học thực vật, nghiên cứu chế phẩm sinh học Trichoderma và Bacillus cho cây ăn trái.',
   'Trường Nông nghiệp – Đại học Cần Thơ', 'Bệnh hại và chế phẩm sinh học', 8, '2026-06-24 16:20:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000006'::uuid, 'nam.dang@kysu.duriancare.example', 'KS. Đặng Hoàng Nam', '+84900000106', 'TP. Hồ Chí Minh',
   'Tư vấn mã số vùng trồng, ngưỡng dư lượng MRL và hồ sơ truy xuất cho sầu riêng xuất khẩu Trung Quốc, EU.',
   'Trung tâm Tư vấn Tiêu chuẩn Xuất khẩu Nông sản', 'Tiêu chuẩn xuất khẩu và truy xuất nguồn gốc', 10, '2026-07-03 08:55:00'::timestamp)
), inserted_users AS (
  INSERT INTO duriancare_auth.users (id, email, password, status, role, created_at, updated_at)
  SELECT id, email, crypt(gen_random_uuid()::text, gen_salt('bf', 10)), 'ACTIVE', 'ENGINEER', joined, joined FROM engineers
  ON CONFLICT (id) DO NOTHING
  RETURNING id
), inserted_profiles AS (
  INSERT INTO duriancare_auth.user_profiles (id, user_id, full_name, phone_number, province_city, bio, created_at, updated_at)
  SELECT gen_random_uuid(), e.id, e.full_name, e.phone, e.province, e.bio, e.joined, e.joined
  FROM engineers e
  WHERE NOT EXISTS (SELECT 1 FROM duriancare_auth.user_profiles p WHERE p.user_id = e.id)
  RETURNING user_id
)
INSERT INTO duriancare_auth.engineer_applications
  (id, user_id, workplace, specialization, years_experience, biography, status, reviewed_by, reviewed_at, created_at, updated_at)
SELECT gen_random_uuid(), e.id, e.workplace, e.specialization, e.years, e.bio, 'APPROVED',
       (SELECT id FROM duriancare_auth.users WHERE role = 'ADMIN' ORDER BY created_at LIMIT 1),
       e.joined + interval '2 day', e.joined, e.joined + interval '2 day'
FROM engineers e
ON CONFLICT (user_id) DO NOTHING;

-- Accepted connections farmer <-> engineer, requested by the farmer from the community page or phone search.
WITH farmer AS (SELECT id FROM duriancare_auth.users WHERE email = 'minhdii1510@gmail.com'),
links(engineer_id, source, requested, responded) AS (
  VALUES
  ('d3a00000-0000-4000-8000-000000000001'::uuid, 'COMMUNITY',    '2026-07-24 19:12:00'::timestamp, '2026-07-24 21:03:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000002'::uuid, 'PHONE_SEARCH', '2026-08-02 07:45:00'::timestamp, '2026-08-02 08:30:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000003'::uuid, 'COMMUNITY',    '2026-08-15 20:10:00'::timestamp, '2026-08-16 06:55:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000004'::uuid, 'PHONE_SEARCH', '2026-09-03 10:20:00'::timestamp, '2026-09-03 11:02:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000005'::uuid, 'COMMUNITY',    '2026-09-21 15:35:00'::timestamp, '2026-09-21 18:40:00'::timestamp),
  ('d3a00000-0000-4000-8000-000000000006'::uuid, 'PHONE_SEARCH', '2026-10-12 09:05:00'::timestamp, '2026-10-12 13:15:00'::timestamp)
)
INSERT INTO duriancare_auth.user_connections
  (id, requester_id, receiver_id, user_low_id, user_high_id, requester_role, receiver_role, status, source,
   created_at, updated_at, responded_at, version)
SELECT gen_random_uuid(), f.id, l.engineer_id, LEAST(f.id, l.engineer_id), GREATEST(f.id, l.engineer_id),
       'FARMER', 'ENGINEER', 'ACCEPTED', l.source, l.requested, l.responded, l.responded, 0
FROM farmer f CROSS JOIN links l
WHERE NOT EXISTS (
  SELECT 1 FROM duriancare_auth.user_connections c
  WHERE c.user_low_id = LEAST(f.id, l.engineer_id) AND c.user_high_id = GREATEST(f.id, l.engineer_id));

-- The farmer's own profile: where the orchard is (shown on the profile and in chats).
UPDATE duriancare_auth.user_profiles
SET province_city = COALESCE(NULLIF(province_city, ''), 'Tiền Giang'),
    farm_address = COALESCE(NULLIF(farm_address, ''), 'Ấp Mỹ Hòa, xã Ngũ Hiệp, huyện Cai Lậy, Tiền Giang'),
    bio = COALESCE(NULLIF(bio, ''), 'Chủ vườn sầu riêng 4,2 ha ở Cai Lậy: Monthong, Ri6, Musang King, Kanyao. Canh tác theo VietGAP, hướng tới xuất khẩu.'),
    updated_at = now()
WHERE user_id = (SELECT id FROM duriancare_auth.users WHERE email = 'minhdii1510@gmail.com');

COMMIT;

SELECT u.email, p.full_name, c.status AS connection
FROM duriancare_auth.users u
JOIN duriancare_auth.user_profiles p ON p.user_id = u.id
LEFT JOIN duriancare_auth.user_connections c ON c.receiver_id = u.id
WHERE u.id::text LIKE 'd3a00000-%' ORDER BY u.created_at;
