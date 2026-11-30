const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseOptions, planBackfill, summarize, syntheticSoil, SOIL_METHOD } = require("../scripts/backfill-telemetry-history");

const ms = iso => Date.parse(iso);
const soilOptions = parseOptions({ BACKFILL_FROM: "2026-10-01T00:00:00Z", BACKFILL_TO: "2026-11-01T00:00:00Z", BACKFILL_SOIL: "true" });

test("soil mode is opt-in: the default plan keeps soil moisture empty", () => {
  const plain = parseOptions({ BACKFILL_FROM: "2026-10-01T00:00:00Z", BACKFILL_TO: "2026-10-02T00:00:00Z" });
  const plan = planBackfill({ options: plain, realTimestamps: [], syntheticTimestamps: [] });
  assert.ok(plan.rows.length > 0);
  assert.ok(plan.rows.every(row => row.soilMoisture === null));
});

test("synthetic soil stays plausible and mostly in the optimal 60-85 % band", () => {
  const plan = planBackfill({ options: soilOptions, realTimestamps: [], syntheticTimestamps: [] });
  const soils = plan.rows.map(row => row.soilMoisture);
  assert.ok(soils.every(v => v >= 45 && v <= 96));
  const optimal = soils.filter(v => v >= 60 && v <= 85).length / soils.length;
  assert.ok(optimal > 0.7, `optimal share ${optimal}`);
  assert.equal(syntheticSoil(ms("2026-10-05T03:00:00Z"), 7), syntheticSoil(ms("2026-10-05T03:00:00Z"), 7));
  assert.equal(summarize(soilOptions, plan).method, SOIL_METHOD);
});

test("a genuine reading without soil keeps its air values and gets only a soil-only synthetic row", () => {
  const slot = ms("2026-10-10T00:00:00Z");
  const plan = planBackfill({
    options: soilOptions,
    realTimestamps: [slot + 30_000, ms("2026-10-10T01:00:00Z")],
    realWithSoilTimestamps: [ms("2026-10-10T01:00:00Z")],
    syntheticTimestamps: [],
  });
  const atSlot = plan.rows.find(row => row.timestamp === slot);
  assert.equal(atSlot.temperature, null);
  assert.equal(atSlot.humidity, null);
  assert.ok(Number.isFinite(atSlot.soilMoisture));
  // Where the device did measure soil, nothing synthetic is planned at all.
  assert.equal(plan.rows.find(row => row.timestamp === ms("2026-10-10T01:00:00Z")), undefined);
  assert.equal(plan.soilOnly, 1);
});
