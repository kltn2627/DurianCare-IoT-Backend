// Demo history for the farmer account minhdii1510@gmail.com (thesis demo, local dev DB only).
// Story: account since 2026-07-22; the 4 zones are in fruit fill and harvest from Dec 2026 to Jan 2027.
// Idempotent: fixed ids (prefix "demo26-"), upserts, and deletes only documents this script created.
// Run: mongosh -u <root> -p <pw> --authenticationDatabase admin 02_farm_cultivation_chat.js
/* global db, print, ObjectId, NumberDecimal */

const FARMER = "9ffc2a41-eaa6-4567-ad6d-d6741acafeb7";
const FARMER_NAME = "Huynh Le Minh Duy";
const FARMER_PHONE = "+84376618764";
const FARM = "farm-khoa-luan-2026";
const NOW = new Date();
const DEMO = /^demo26-/;

const farmDb = db.getSiblingDB("duriancare_farm");
const cult = db.getSiblingDB("duriancare_cultivation");
const chat = db.getSiblingDB("duriancare_chat");
const notif = db.getSiblingDB("duriancare_notification");

// Vietnam-local wall clock -> Date.
const vn = (ymd, hh = 7, mm = 0) => { const [y, m, d] = ymd.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d, hh - 7, mm)); };
const day = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
let rngState = 20260722;
const rnd = () => { rngState = (rngState * 1103515245 + 12345) % 2147483648; return rngState / 2147483648; };
const between = (lo, hi) => Math.round(lo + (hi - lo) * rnd());

// ── 1. Zones: agronomy profile (stage, planting date, soil, irrigation, past harvests) ───────────────
const ZONES = {
  "zone-a-khu-bac": { short: "Khu Bắc", season: "season-2026-khu-bac", plan: "plan-2026-khu-bac", planted: "2020-03-15", varieties: ["Monthong", "Ri6", "Musang King"],
    harvestStart: "2026-12-14", harvestSecond: "2026-12-28", seasonEnd: "2026-12-31", fruits2025: 34, fruits2026: 38, kg2025: 5610, kg2024: 4720,
    soil: "Đất phù sa pha thịt, pH 5,6–6,0", water: "Kênh nội đồng và ao chứa 600 m³", note: "Khu chủ lực, cây 6 năm tuổi, đã bao trái từ cuối tháng 9." },
  "zone-b-khu-nam": { short: "Khu Nam", season: "season-2026-khu-nam", plan: "plan-2026-khu-nam", planted: "2019-01-15", varieties: ["Musang King", "Ri6", "Monthong", "Kanyao"],
    harvestStart: "2027-01-06", harvestSecond: "2027-01-18", seasonEnd: "2027-01-31", fruits2025: 30, fruits2026: 33, kg2025: 2520, kg2024: 2180,
    soil: "Đất thịt nhẹ, thoát nước tốt", water: "Giếng khoan và ao chứa", note: "Musang King ra hoa muộn hơn nên thu sau Khu Bắc khoảng 3 tuần." },
  "zone-c-khu-dong": { short: "Khu Đông", season: "season-2026-khu-dong", plan: "plan-2026-khu-dong", planted: "2018-01-15", varieties: ["Monthong", "Ri6", "Musang King"],
    harvestStart: "2026-12-20", harvestSecond: "2027-01-03", seasonEnd: "2027-01-15", fruits2025: 24, fruits2026: 29, kg2025: 1850, kg2024: 2050,
    soil: "Đất phù sa, tầng canh tác dày", water: "Kênh nội đồng", note: "Đã xử lý cháy lá và đốm lá đợt tháng 9–10; cây phục hồi tốt, đang nuôi trái." },
  "zone-d-khu-tay": { short: "Khu Tây", season: "season-2026-khu-tay", plan: "plan-2026-khu-tay", planted: "2019-04-15", varieties: ["Ri6", "Monthong", "Musang King", "Kanyao"],
    harvestStart: "2027-01-12", harvestSecond: "2027-01-25", seasonEnd: "2027-01-31", fruits2025: 28, fruits2026: 27, kg2025: 3050, kg2024: 2860,
    soil: "Đất thịt pha cát, giữ ẩm trung bình", water: "Giếng khoan", note: "Theo dõi sát sâu đục trái; đã luân phiên thuốc sinh học từ tháng 10." },
};

const trees = {};
for (const zoneId of Object.keys(ZONES)) {
  const z = ZONES[zoneId];
  const list = farmDb.durian_trees.find({ farmId: FARM, farmZoneId: zoneId, status: "ACTIVE" }).sort({ treeCode: 1 }).toArray();
  trees[zoneId] = list;
  // Trees seeded earlier without a variety or planting date get the zone's (rotating varieties).
  list.forEach((tree, index) => {
    const set = {};
    if (!tree.variety) set.variety = z.varieties[index % z.varieties.length];
    if (!tree.plantedDate) set.plantedDate = day(z.planted);
    if (Object.keys(set).length) farmDb.durian_trees.updateOne({ _id: tree._id }, { $set: set });
  });
  const removed = farmDb.durian_trees.countDocuments({ farmId: FARM, farmZoneId: zoneId, status: "REMOVED" });
  const agronomy = {
    cropType: "DURIAN",
    variety: z.varieties.join(", "),
    plantingDate: day(z.planted),
    initialTreeCount: list.length + removed + 1,
    currentTreeCount: list.length,
    growthStage: "FRUITING",
    seedSource: "Cây ghép giống chuẩn từ Viện Cây ăn quả miền Nam",
    plantingDistance: "8 m × 8 m",
    soilType: z.soil,
    waterSource: z.water,
    irrigationMethod: "DRIP",
    drainageStatus: "Mương thoát nước quanh líp, không ngập úng mùa mưa",
    locationDescription: `${z.short}, vườn Cai Lậy, Tiền Giang`,
    imageUrls: [],
    notes: `${z.note} Dự kiến thu hoạch từ ${z.harvestStart.split("-").reverse().join("/")}.`,
    harvestHistories: [
      { id: `demo26-hh-${zoneId}-2024`, seasonName: `Vụ 2024 – ${z.short}`, harvestYear: 2024, harvestedAt: day("2024-12-12"), yieldValue: NumberDecimal(String(z.kg2024)), yieldUnit: "kg", qualityNote: "Loại 1 đạt khoảng 70%", notes: null },
      { id: `demo26-hh-${zoneId}-2025`, seasonName: `Vụ 2025 – ${z.short}`, harvestYear: 2025, harvestedAt: day(zoneId === "zone-c-khu-dong" ? "2025-10-15" : "2025-12-10"), yieldValue: NumberDecimal(String(z.kg2025)), yieldUnit: "kg", qualityNote: "Loại 1 đạt khoảng 75%", notes: null },
    ],
  };
  const description = `${z.short}: ${list.length} cây ${z.varieties.join(", ")}, trồng năm ${z.planted.slice(0, 4)}. Đang nuôi trái, dự kiến thu từ ${z.harvestStart.split("-").reverse().join("/")}.`;
  farmDb.farms.updateOne({ _id: FARM }, { $set: { "zones.$[z].agronomy": agronomy, "zones.$[z].description": description, "zones.$[z].updatedAt": NOW } },
    { arrayFilters: [{ "z.id": zoneId }] });
}
farmDb.farms.updateOne({ _id: FARM }, { $set: { address: "Ấp Mỹ Hòa, xã Ngũ Hiệp", district: "Cai Lậy", province: "Tiền Giang", updatedAt: NOW } });

// ── 2. Seasons and plans: 2026 runs to harvest; 2025 seasons give the yield history ──────────────────
for (const zoneId of Object.keys(ZONES)) {
  const z = ZONES[zoneId];
  cult.cultivation_seasons.updateOne({ _id: z.season }, {
    $set: { farmId: FARM, plotId: zoneId, name: `Vụ sầu riêng 2026 – ${z.short}`, crop: "DURIAN", variety: z.varieties.join(", "),
      startDate: "2026-03-01", endDate: z.seasonEnd, productionStatus: "IN_PROGRESS", updatedAt: NOW },
    $setOnInsert: { createdBy: FARMER, createdAt: vn("2026-02-25", 14) },
  }, { upsert: true });
  cult.cultivation_plans.updateOne({ _id: z.plan }, {
    $set: { farmId: FARM, plotId: zoneId, cultivationSeasonId: z.season, templateId: null, name: `Kế hoạch canh tác 2026 – ${z.short}`,
      startDate: "2026-03-01", expectedHarvestDate: z.harvestStart, targetMarketCodes: ["VN", "CN"], status: "ACTIVE", updatedAt: NOW },
    $setOnInsert: { createdBy: FARMER, createdAt: vn("2026-02-25", 14) },
  }, { upsert: true });
  if (zoneId !== "zone-c-khu-dong") { // Khu Đông already has its 2025 season, plan and lot
    const s25 = `season-2025-${zoneId.replace("zone-", "").replace(/^[a-d]-/, "")}`;
    cult.cultivation_seasons.updateOne({ _id: s25 }, {
      $set: { farmId: FARM, plotId: zoneId, name: `Vụ sầu riêng 2025 – ${z.short}`, crop: "DURIAN", variety: z.varieties.join(", "),
        startDate: "2025-03-01", endDate: "2025-12-31", productionStatus: "COMPLETED", createdBy: FARMER, createdAt: vn("2025-02-25", 14), updatedAt: vn("2026-01-05", 9) } }, { upsert: true });
    cult.cultivation_plans.updateOne({ _id: `plan-2025-${s25.slice("season-2025-".length)}` }, {
      $set: { farmId: FARM, plotId: zoneId, cultivationSeasonId: s25, templateId: null, name: `Kế hoạch canh tác 2025 – ${z.short}`,
        startDate: "2025-03-01", expectedHarvestDate: "2025-12-10", targetMarketCodes: ["VN", "CN"], status: "COMPLETED", createdBy: FARMER,
        createdAt: vn("2025-02-25", 14), updatedAt: vn("2026-01-05", 9) } }, { upsert: true });
    cult.harvest_batches.updateOne({ _id: `harvest-2025-${s25.slice("season-2025-".length)}` }, {
      $set: { batchCode: `HB-2025-${s25.slice("season-2025-khu-".length).toUpperCase()}-001`, cultivationSeasonId: s25, farmId: FARM, plotId: zoneId,
        harvestedAt: vn("2025-12-10", 8), quantity: NumberDecimal(String(z.kg2025)), quantityUnit: "KG", expectedDestinationMarket: "CN",
        latestSafeHarvestDate: "2025-12-05", chemicalRiskLevel: "LOW", status: "HARVESTED", createdBy: FARMER, createdAt: vn("2025-12-10", 17) } }, { upsert: true });
    z.season2025 = s25;
  } else {
    z.season2025 = "season-2025-khu-dong";
  }
}
// The demo plan of an old fixture pointed at a zone that no longer exists; keep it out of the calendar.
cult.cultivation_plans.updateOne({ _id: "demo-plan-vu1-2026" }, { $set: { status: "COMPLETED", updatedAt: NOW } });

// ── 3. Yield: fruit counts per tree (2025 actual, 2026 Oct/Nov), forecast settings ───────────────────
cult.tree_yield_observations.deleteMany({ _id: DEMO });
const yieldDocs = [];
for (const zoneId of Object.keys(ZONES)) {
  const z = ZONES[zoneId];
  trees[zoneId].forEach((tree, i) => {
    const base25 = Math.max(8, z.fruits2025 + between(-9, 9));
    yieldDocs.push({ _id: `demo26-yo-${tree._id}-2025`, treeId: String(tree._id), farmId: FARM, zoneId, seasonId: z.season2025, fruitCount: base25,
      averageFruitWeightKgOverride: null, observedAt: vn("2025-11-20", 8, i % 50), recordedBy: FARMER, note: "Đếm trái trước thu hoạch",
      createdAt: vn("2025-11-20", 17), updatedAt: vn("2025-11-20", 17), _class: "com.duriancare.cultivation.domain.TreeYieldObservation" });
    const oct = Math.max(10, z.fruits2026 + between(-8, 10));
    const nov = Math.max(8, oct - between(0, 4)); // a few fruits drop or are thinned between counts
    yieldDocs.push({ _id: `demo26-yo-${tree._id}-2026-10`, treeId: String(tree._id), farmId: FARM, zoneId, seasonId: z.season, fruitCount: oct,
      averageFruitWeightKgOverride: null, observedAt: vn("2026-10-12", 8, i % 50), recordedBy: FARMER, note: "Đếm trái lần 1 sau bao trái",
      createdAt: vn("2026-10-12", 17), updatedAt: vn("2026-10-12", 17), _class: "com.duriancare.cultivation.domain.TreeYieldObservation" });
    yieldDocs.push({ _id: `demo26-yo-${tree._id}-2026-11`, treeId: String(tree._id), farmId: FARM, zoneId, seasonId: z.season, fruitCount: nov,
      averageFruitWeightKgOverride: tree.variety === "Musang King" ? NumberDecimal("2.4") : null, observedAt: vn("2026-11-18", 8, i % 50), recordedBy: FARMER,
      note: nov < oct ? "Tỉa bớt trái méo, rụng sinh lý" : "Trái phát triển đều", createdAt: vn("2026-11-18", 17), updatedAt: vn("2026-11-18", 17),
      _class: "com.duriancare.cultivation.domain.TreeYieldObservation" });
  });
  cult.yield_forecast_settings.updateOne({ _id: `${z.season}:${zoneId}` }, { $set: { seasonId: z.season, zoneId,
    defaultAverageFruitWeightKg: NumberDecimal("3.3"), expectedPricePerKg: NumberDecimal("82000"), currencyCode: "VND", updatedBy: FARMER,
    updatedAt: vn("2026-11-18", 18), _class: "com.duriancare.cultivation.domain.YieldForecastSetting" } }, { upsert: true });
}
cult.tree_yield_observations.insertMany(yieldDocs);

// ── 4. Care calendar: done work since the account started, planned work up to the harvest ───────────
const ACT_CLASS = "com.duriancare.cultivation.domain.CultivationActivity";
cult.activity_executions.deleteMany({ _id: DEMO });
cult.cultivation_activities.deleteMany({ _id: DEMO });
const activities = [];
const executions = [];
const weather = (ymd) => ({ temperature: 26 + between(0, 7), humidity: 72 + between(0, 18), note: rnd() > 0.7 ? "Chiều có mưa rào" : "Nắng nhẹ" });
function activity(zoneId, key, type, ymd, hour, title, description, priority = "MEDIUM", hours = 3) {
  const z = ZONES[zoneId];
  const start = vn(ymd, hour);
  const end = new Date(start.getTime() + hours * 3600000);
  const past = end.getTime() < NOW.getTime();
  const running = start.getTime() <= NOW.getTime() && !past;
  const id = `demo26-act-${zoneId.slice(7)}-${key}`;
  activities.push({ _id: id, cultivationPlanId: z.plan, cultivationSeasonId: z.season, farmId: FARM, plotId: zoneId, treeIds: [], activityType: type,
    title: `${title} – ${z.short}`, description, scheduledStartAt: start, scheduledEndAt: end, recurrenceRule: null, priority,
    status: past ? "COMPLETED" : running ? "IN_PROGRESS" : "SCHEDULED", assignedUserIds: [FARMER], approvalRequired: false, approvedBy: null,
    approvedAt: null, rejectionReason: null, version: past ? 1 : 0, createdAt: new Date(start.getTime() - 6 * 86400000), updatedAt: past ? end : NOW, _class: ACT_CLASS });
  if (past) {
    executions.push({ _id: `demo26-exe-${id.slice(11)}`, cultivationActivityId: id, startedAt: start, completedAt: end, executedBy: FARMER,
      actualTreeCount: trees[zoneId].length, actualArea: "10500", weatherSnapshot: weather(ymd), evidenceFiles: [], locked: true,
      createdAt: end, _class: "com.duriancare.cultivation.domain.ActivityExecution" });
  }
}
for (const zoneId of Object.keys(ZONES)) {
  const z = ZONES[zoneId];
  const offset = Object.keys(ZONES).indexOf(zoneId); // stagger zones by a day so the calendar is readable
  // Drip irrigation every 6 days, shorter and lighter when the harvest approaches (xiết nước nhẹ trước thu).
  for (let d = 0, n = 1; addDays("2026-07-24", d + offset) < z.harvestStart; d += 6, n += 1) {
    const ymd = addDays("2026-07-24", d + offset);
    const late = ymd >= addDays(z.harvestStart, -25);
    activity(zoneId, `irr-${String(n).padStart(2, "0")}`, "IRRIGATION", ymd, 6, late ? "Tưới giữ ẩm nhẹ trước thu" : "Tưới nhỏ giọt định kỳ",
      late ? "Giảm lượng tưới còn 20 L/cây để trái chín đều, cơm khô ráo." : "Tưới 40 L/cây qua hệ thống nhỏ giọt, theo dõi độ ẩm đất 65–80 %.", "MEDIUM", 2);
  }
  // Disease and pest scouting every 14 days.
  for (let d = 3, n = 1; addDays("2026-07-24", d + offset) < z.seasonEnd; d += 14, n += 1) {
    const ymd = addDays("2026-07-24", d + offset);
    activity(zoneId, `scout-${String(n).padStart(2, "0")}`, n % 2 ? "DISEASE_MONITORING" : "PEST_MONITORING", ymd, 8,
      n % 2 ? "Kiểm tra bệnh cháy lá, đốm lá" : "Kiểm tra rầy phấn, sâu đục trái",
      n % 2 ? "Chụp lá nghi bệnh bằng app để AI phân tích, đánh dấu cây cần xử lý." : "Soi mặt dưới lá và cuống trái, đặt bẫy pheromone.", "MEDIUM", 2);
  }
  const once = [
    ["fert-01", "FERTILIZATION", "2026-08-05", "Bón phân nuôi trái NPK 12-12-17+TE", "1,5 kg/cây, rải quanh tán, tưới đẫm sau bón.", "HIGH"],
    ["prune-01", "PRUNING", "2026-08-18", "Tỉa trái non, tỉa cành tăm", "Giữ 2–3 trái/chùm, cắt bỏ trái méo và cành vô hiệu.", "HIGH"],
    ["fert-02", "FERTILIZATION", "2026-09-05", "Bón phân nuôi trái lần 2", "NPK 12-12-17+TE 1,8 kg/cây kết hợp phân hữu cơ vi sinh 3 kg/cây.", "HIGH"],
    ["bag-01", "FRUIT_BAGGING", "2026-09-26", "Bao trái chống sâu đục trái", "Bao lưới cho trái từ 45 ngày tuổi, ghi ngày bao trên nhãn.", "HIGH"],
    ["bio-01", "BIOLOGICAL_TREATMENT", "2026-10-02", "Tưới Trichoderma phòng thối rễ", "Chế phẩm Trichoderma 1 kg pha 200 L nước, tưới gốc.", "MEDIUM"],
    ["fert-03", "FERTILIZATION", "2026-10-08", "Bón Kali tăng độ ngọt", "Kali trắng (K2SO4) 1 kg/cây, chia 2 lần cách 10 ngày.", "HIGH"],
    ["sanit-01", "ORCHARD_SANITATION", "2026-10-22", "Vệ sinh vườn, dọn lá bệnh", "Gom lá bệnh tiêu hủy xa vườn, phát cỏ quanh gốc.", "MEDIUM"],
    ["fert-04", "FERTILIZATION", addDays(z.harvestStart, -30), "Bón Kali lần cuối trước thu", "K2SO4 0,8 kg/cây; sau lần này ngưng phân đạm đến khi thu.", "HIGH"],
    ["sample-01", "FRUIT_SAMPLING", addDays(z.harvestStart, -21), "Lấy mẫu trái kiểm dư lượng MRL", "Lấy 3 kg mẫu gửi phòng thí nghiệm theo yêu cầu thị trường Trung Quốc.", "HIGH"],
    ["phi-01", "OTHER", addDays(z.harvestStart, -14), "Ngưng phun thuốc – thời gian cách ly", "Không phun bất kỳ thuốc BVTV nào trong 14 ngày trước thu hoạch.", "CRITICAL"],
    ["harvest-01", "HARVEST", z.harvestStart, "Thu hoạch đợt 1", "Cắt trái già 100–110 ngày sau đậu trái, phân loại và cân tại vườn.", "CRITICAL"],
    ["harvest-02", "HARVEST", z.harvestSecond, "Thu hoạch đợt 2", "Thu phần trái còn lại, ghi số trái và khối lượng thực tế vào hệ thống.", "CRITICAL"],
    ["post-01", "PRUNING", addDays(z.harvestSecond, 7), "Tỉa cành phục hồi sau thu hoạch", "Cắt cành sâu bệnh, cành mang trái; quét vôi vết cắt lớn.", "MEDIUM"],
    ["post-02", "FERTILIZATION", addDays(z.harvestSecond, 10), "Bón phân hữu cơ phục hồi cây", "Phân hữu cơ hoai 10 kg/cây + NPK 20-20-15 1 kg/cây.", "MEDIUM"],
  ];
  for (const [key, type, ymd, title, description, priority] of once) activity(zoneId, key, type, ymd, 7, title, description, priority, 4);
}
cult.cultivation_activities.insertMany(activities);
if (executions.length) cult.activity_executions.insertMany(executions);
// Older seeded Khu Đông items that were left overdue or open are now settled.
cult.cultivation_activities.updateMany({ _id: { $in: ["act-2026-dong-pest-02", "act-2026-dong-bio-01", "act-2026-dong-soil-01", "act-2026-dong-check-01"] } },
  { $set: { status: "COMPLETED", updatedAt: NOW } });
cult.cultivation_activities.updateOne({ _id: "act-2026-dong-harvest-01" }, { $set: { status: "CANCELLED", rejectionReason: "Dời lịch: thay bằng 2 đợt thu tháng 12", updatedAt: NOW } });

// ── 5. Chat with the connected engineers ────────────────────────────────────────────────────────────
const ENGINEERS = [
  { id: "d3a00000-0000-4000-8000-000000000001", name: "TS. Nguyễn Văn Hậu", phone: "+84900000101" },
  { id: "d3a00000-0000-4000-8000-000000000002", name: "ThS. Trần Thị Mỹ Linh", phone: "+84900000102" },
  { id: "d3a00000-0000-4000-8000-000000000003", name: "KS. Lê Quốc Bảo", phone: "+84900000103" },
  { id: "d3a00000-0000-4000-8000-000000000004", name: "KS. Phạm Minh Tuấn", phone: "+84900000104" },
  { id: "d3a00000-0000-4000-8000-000000000005", name: "ThS. Võ Thị Thanh Trúc", phone: "+84900000105" },
];
const F = "F", E = "E";
const THREADS = [
  { engineer: 0, zone: "Khu Đông", status: "RESOLVED", crop: "Monthong, Ri6 · nuôi trái", sensor: "Ẩm độ không khí 88–92 % sau mưa", messages: [
    [F, "2026-09-18", 7, 40, "Chào anh Hậu, Khu Đông có 6 cây lá bị cháy từ mép vào, vết màu nâu có viền vàng. App AI báo cháy lá 87 %."],
    [E, "2026-09-18", 8, 15, "Chào anh Duy, anh chụp giúp mặt dưới lá và gốc cây DC-T059 đến DC-T065 nhé. Mưa liên tục mấy ngày nay rất dễ bùng cháy lá."],
    [F, "2026-09-18", 9, 2, "Em gửi ảnh rồi anh. Mấy cây này ở chỗ trũng, sáng sớm còn đọng nước."],
    [E, "2026-09-18", 10, 30, "Đúng cháy lá do nấm, chưa vào thân. Tôi gửi phác đồ 10 ngày, ưu tiên sinh học vì cây đang mang trái.", "REGIMEN",
      { title: "Phác đồ xử lý cháy lá – Khu Đông", diagnosis: "Cháy lá (Rhizoctonia) giai đoạn đầu trên 6 cây",
        expectedOutcome: "Vết bệnh ngừng lan sau 7–10 ngày, lá non mới ra xanh", followUpDate: "2026-09-29",
        steps: [{ day: 1, task: "Cắt bỏ lá bệnh, gom tiêu hủy xa vườn", completed: true }, { day: 1, task: "Khơi mương thoát nước chỗ trũng", completed: true },
          { day: 2, task: "Phun Bacillus subtilis 2 lần cách 5 ngày", completed: true }, { day: 7, task: "Tưới Trichoderma vào gốc", completed: true },
          { day: 10, task: "Chụp lại lá bằng app để so sánh", completed: true }] }],
    [F, "2026-09-29", 17, 5, "Sau 10 ngày lá mới ra xanh, vết cũ khô lại không lan nữa anh ơi. Cảm ơn anh nhiều."],
    [E, "2026-09-29", 19, 20, "Tốt quá. Anh tiếp tục theo dõi định kỳ 2 tuần/lần, mùa mưa nên phun phòng Bacillus 1 lần/tháng."],
  ] },
  { engineer: 1, zone: "Khu Bắc", status: "IN_PROGRESS", crop: "Monthong, Ri6 · nuôi trái", sensor: "Độ ẩm đất 68–76 %", messages: [
    [F, "2026-08-02", 9, 10, "Chị Linh ơi, Khu Bắc trái được khoảng 40 ngày, em nên bón gì để trái lớn đều và ngọt ạ?"],
    [E, "2026-08-02", 10, 0, "Giai đoạn này anh dùng NPK 12-12-17+TE 1,5 kg/cây, 20 ngày/lần. Đừng bón nhiều đạm kẻo cây ra đọt non tranh dinh dưỡng với trái."],
    [F, "2026-09-05", 8, 25, "Em đã bón lần 2 rồi chị. Có cần thêm phân hữu cơ không?"],
    [E, "2026-09-05", 9, 40, "Thêm phân hữu cơ vi sinh 3 kg/cây là đẹp, giúp rễ khỏe. Khoảng 45 ngày trước thu chuyển sang Kali trắng để tăng độ ngọt."],
    [F, "2026-11-12", 18, 30, "Dự kiến giữa tháng 12 em thu Khu Bắc. Em định bón Kali lần cuối khoảng 14/11 có kịp không chị?"],
    [E, "2026-11-12", 20, 5, "Kịp anh, bón 0,8 kg/cây rồi ngưng hẳn đạm. Nhớ giảm tưới 2 tuần cuối để cơm khô, vỏ không bị nứt."],
    [F, "2026-11-27", 7, 50, "Dạ em giảm tưới còn 20 L/cây rồi. Cảm biến độ ẩm đất đang khoảng 66 %."],
  ] },
  { engineer: 2, zone: "Khu Nam", status: "IN_PROGRESS", crop: "Musang King · nuôi trái", sensor: "Nhiệt độ 24–33 °C", messages: [
    [F, "2026-08-16", 7, 30, "Anh Bảo ơi, Musang King Khu Nam đậu trái dày quá, có nên tỉa bớt không?"],
    [E, "2026-08-16", 8, 10, "Nên tỉa anh, mỗi chùm giữ 2–3 trái cân đối, cành nhỏ chỉ để 1 trái. Musang King nặng tầm 2–2,5 kg/trái, để nhiều trái sẽ nhỏ và méo."],
    [F, "2026-09-24", 16, 45, "Tuần sau em bao trái, nên dùng bao lưới hay bao giấy anh?"],
    [E, "2026-09-24", 17, 30, "Bao lưới thoáng hơn, hợp mùa mưa. Bao lúc trái khoảng 45 ngày và ghi ngày bao để tính ngày thu."],
    [F, "2026-11-19", 19, 0, "Em vừa đếm trái lần 2 trên app: Khu Nam còn khoảng 760 trái. Theo anh tháng 1 thu được bao nhiêu kg?"],
    [E, "2026-11-19", 20, 15, "Với Musang King tầm 2,4 kg/trái thì khoảng 1,8 tấn. Anh nhập khối lượng TB vào phần dự kiến sản lượng để hệ thống tính doanh thu nhé."],
  ] },
  { engineer: 3, zone: "Khu Tây", status: "RESOLVED", crop: "Ri6, Monthong · nuôi trái", sensor: "Độ ẩm đất 60–72 %", messages: [
    [F, "2026-09-04", 6, 50, "Anh Tuấn, Khu Tây dùng giếng khoan, mùa khô em sợ nhiễm mặn. Có cách nào theo dõi không anh?"],
    [E, "2026-09-04", 8, 0, "Anh mua bút đo EC, nước tưới dưới 0,5 g/L là an toàn cho sầu riêng. Dữ liệu độ ẩm đất trên app giúp anh chỉnh lượng tưới hợp lý."],
    [F, "2026-10-28", 17, 20, "Em thấy độ ẩm đất Khu Tây tụt còn 58 % vào buổi chiều, có cần tưới thêm không?"],
    [E, "2026-10-28", 18, 5, "Có anh, đặt thêm 1 lần tưới 15 phút lúc 15h. Giai đoạn nuôi trái giữ 65–80 % là đẹp."],
    [F, "2026-10-31", 7, 30, "Em đã thêm lịch tưới chiều, độ ẩm đất ổn định quanh 68 % rồi anh. Cảm ơn anh!"],
  ] },
  { engineer: 4, zone: "Khu Đông", status: "WAITING", crop: "Monthong · nuôi trái", sensor: "Ẩm độ không khí 85 %", messages: [
    [F, "2026-11-24", 20, 10, "Chị Trúc ơi, em muốn chuyển hẳn sang thuốc sinh học cho vụ sau để xuất khẩu dễ hơn. Chị tư vấn giúp em lịch phun phòng được không?"],
    [E, "2026-11-25", 7, 30, "Được anh. Sau thu hoạch mình bắt đầu bằng Trichoderma tưới gốc, rồi Bacillus phun lá định kỳ. Tôi soạn lịch cụ thể rồi gửi anh trong tuần này."],
  ] },
];
const convIds = [];
THREADS.forEach((thread, index) => {
  const engineer = ENGINEERS[thread.engineer];
  const id = ObjectId(`d3a0${String(index + 1).padStart(20, "0")}`);
  convIds.push(id.toString());
  const msgs = thread.messages;
  const last = msgs[msgs.length - 1];
  const lastAt = vn(last[1], last[2], last[3]);
  const pair = [FARMER, engineer.id].sort().join(":");
  const existing = chat.conversations.findOne({ pairKey: pair }, { _id: 1 });
  if (existing) convIds[convIds.length - 1] = existing._id.toString();
  chat.conversations.updateOne({ pairKey: pair }, { $setOnInsert: { _id: id }, $set: {
    farmerId: FARMER, engineerId: engineer.id,
    farmer: { name: FARMER_NAME, phoneNumber: FARMER_PHONE, role: "FARMER", userId: FARMER },
    engineer: { name: engineer.name, phoneNumber: engineer.phone, role: "ENGINEER", userId: engineer.id },
    status: thread.status, farm: "Vườn sầu riêng Cai Lậy", zone: thread.zone, location: `${thread.zone}, Cai Lậy, Tiền Giang`,
    cropContext: thread.crop, sensorContext: thread.sensor,
    lastMessage: last[5] === "REGIMEN" ? `Phác đồ: ${last[6].title}` : last[4], lastMessageAt: lastAt,
    farmerReadAt: last[0] === F || index > 0 ? lastAt : null, engineerReadAt: lastAt,
    createdAt: vn(msgs[0][1], msgs[0][2], msgs[0][3]), updatedAt: lastAt } }, { upsert: true });
});
chat.messages.deleteMany({ roomId: { $in: convIds } });
const messageDocs = [];
THREADS.forEach((thread, index) => {
  const engineer = ENGINEERS[thread.engineer];
  thread.messages.forEach(([who, ymd, hh, mm, content, kind, payload]) => {
    const at = vn(ymd, hh, mm);
    messageDocs.push({ roomId: convIds[index], senderId: who === F ? FARMER : engineer.id, senderRole: who === F ? "FARMER" : "ENGINEER",
      content: kind === "REGIMEN" ? payload.title : content, messageType: kind === "REGIMEN" ? "TREATMENT_REGIMEN" : "TEXT",
      payload: kind === "REGIMEN" ? payload : null, sentAt: at, createdAt: at, updatedAt: at });
  });
});
chat.messages.insertMany(messageDocs);

// ── 6. Notifications across the season ──────────────────────────────────────────────────────────────
notif.notifications.deleteMany({ _id: DEMO });
const N = (id, type, ymd, hh, title, body, data, isRead = true) =>
  ({ _id: `demo26-notif-${id}`, recipientId: FARMER, type, title, body, data, isRead, createdAt: vn(ymd, hh) });
const notifications = [
  N("welcome", "GENERAL", "2026-07-22", 6, "Chào mừng đến DurianCare", "Tài khoản đã sẵn sàng. Hãy thêm vườn, khu canh tác và kết nối thiết bị IoT.", {}),
  N("device-online", "DEVICE", "2026-08-12", 11, "Trạm cảm biến esp32-01 đã kết nối", "Trạm bắt đầu gửi nhiệt độ, độ ẩm không khí và độ ẩm đất mỗi 10 giây.", { deviceId: "esp32-01" }),
  N("camera-online", "DEVICE", "2026-08-15", 12, "Camera ESP32-CAM-001 đã kết nối", "Lịch chụp tự động 07:00 · 12:00 · 17:00 đã được bật.", { deviceId: "ESP32-CAM-001" }),
  N("fert-2", "CARE", "2026-09-04", 18, "Nhắc việc: bón phân nuôi trái lần 2", "Ngày mai 05/09 bón NPK 12-12-17+TE cho cả 4 khu.", { activityType: "FERTILIZATION" }),
  N("storm", "WEATHER", "2026-09-16", 17, "Cảnh báo mưa lớn 3 ngày", "Độ ẩm không khí trên 90 %, nguy cơ cháy lá tăng. Kiểm tra thoát nước Khu Đông.", { zone: "Khu Đông" }),
  N("expert-regimen", "EXPERT", "2026-09-18", 10, "TS. Nguyễn Văn Hậu đã gửi phác đồ", "Phác đồ xử lý cháy lá – Khu Đông (10 ngày).", { engineer: "TS. Nguyễn Văn Hậu" }),
  N("bagging", "CARE", "2026-09-25", 18, "Nhắc việc: bao trái", "Bao lưới cho trái từ 45 ngày tuổi ở cả 4 khu, bắt đầu từ 26/09.", { activityType: "FRUIT_BAGGING" }),
  N("soil-dry", "DEVICE", "2026-10-28", 15, "Độ ẩm đất Khu Tây xuống 58 %", "Thấp hơn ngưỡng tối ưu 60 %. Cân nhắc thêm một lần tưới buổi chiều.", { deviceId: "esp32-01", zone: "Khu Tây" }),
  N("probe-unstable", "DEVICE", "2026-10-31", 9, "Đầu dò độ ẩm đất đo không ổn định", "Giá trị nhảy liên tục giữa các lần đo. Kiểm tra dây và đầu dò cảm biến đất của trạm esp32-01.", { deviceId: "esp32-01" }, false),
  N("count-2", "CARE", "2026-11-17", 18, "Nhắc việc: đếm trái lần 2", "Cập nhật số trái từng cây để hệ thống dự kiến sản lượng vụ 2026.", { activityType: "OTHER" }),
  N("potash", "CARE", "2026-11-13", 18, "Nhắc việc: bón Kali lần cuối – Khu Bắc", "Bón K2SO4 0,8 kg/cây, sau đó ngưng phân đạm đến khi thu.", { zone: "Khu Bắc" }),
  N("expert-linh", "EXPERT", "2026-11-12", 20, "ThS. Trần Thị Mỹ Linh đã trả lời", "Bón Kali lần cuối rồi giảm tưới 2 tuần cuối để cơm khô, vỏ không nứt.", { engineer: "ThS. Trần Thị Mỹ Linh" }, false),
  N("phi", "CARE", "2026-11-28", 18, "Sắp đến thời gian cách ly – Khu Bắc", "Từ 30/11 ngưng phun thuốc BVTV để kịp thu hoạch đợt 1 ngày 14/12.", { zone: "Khu Bắc" }, false),
  N("harvest-soon", "CARE", "2026-11-29", 7, "Còn 15 ngày đến thu hoạch Khu Bắc", "Dự kiến khoảng 1.800 trái. Chuẩn bị nhân công, dao cắt, rổ và cân.", { zone: "Khu Bắc" }, false),
  N("expert-truc", "EXPERT", "2026-11-25", 7, "ThS. Võ Thị Thanh Trúc đã trả lời", "Sẽ gửi lịch phun phòng sinh học cho vụ sau trong tuần này.", { engineer: "ThS. Võ Thị Thanh Trúc" }, false),
];
notif.notifications.insertMany(notifications);

print(JSON.stringify({
  trees: Object.fromEntries(Object.entries(trees).map(([k, v]) => [k, v.length])),
  yieldObservations: yieldDocs.length, activities: activities.length, executions: executions.length,
  conversations: convIds.length, messages: messageDocs.length, notifications: notifications.length,
}));
