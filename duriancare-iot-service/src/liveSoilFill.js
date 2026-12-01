"use strict";

// Live soil-moisture fill for demos: when a device is reporting air temperature/humidity but its soil
// probe gives no valid value (UNSTABLE / unplugged wiring), write a labelled simulated soil reading
// every minute so the dashboard and charts keep moving inside the stable band.
//
// Rows use source='SYNTHETIC_BACKFILL' + a telemetry_backfill_runs audit row (method below), exactly like
// the historical backfill: they never touch last_seen_at, never publish to Kafka, never raise alerts, and
// the clients draw them as dashed "mô phỏng" series. A genuine soil reading always wins: nothing is
// written for a device that measured soil within the freshness window. Disable with IOT_LIVE_SOIL_FILL=false.
const crypto = require("node:crypto");
const { SOURCE_DEVICE, SOURCE_SYNTHETIC } = require("./telemetryProvenance");

const LIVE_SOIL_METHOD = "live-soil-fill-v1";
const STABLE_MIN = 65;
const STABLE_MAX = 80;
const TZ_OFFSET_MS = 7 * 3600_000;
const HOUR_MS = 3600_000;

function hashUnit(seed, channel, index) {
  const h = crypto.createHash("sha256").update(`${seed}:${channel}:${index}`).digest();
  return h.readUInt32BE(0) / 0x100000000 * 2 - 1;
}

function valueNoise(seed, channel, x) {
  const i = Math.floor(x);
  const t = (1 - Math.cos((x - i) * Math.PI)) / 2;
  return hashUnit(seed, channel, i) * (1 - t) + hashUnit(seed, channel, i + 1) * t;
}

/** Smooth, reproducible soil moisture that stays in the OPTIMAL band (65–80 %), dipping a little at midday. */
function liveSoilValue(timestampMs, seed) {
  const hours = (timestampMs + TZ_OFFSET_MS) / HOUR_MS;
  const localHour = ((hours % 24) + 24) % 24;
  const midday = 2.5 * Math.max(0, Math.sin(((localHour - 9) / 24) * 2 * Math.PI));
  const value = 72.5 + 3.5 * valueNoise(seed, "live-soil", hours / 8) + 1.2 * valueNoise(seed, "live-soil-jit", hours * 2) - midday;
  return Math.round(Math.min(STABLE_MAX, Math.max(STABLE_MIN, value)) * 10) / 10;
}

function seedFor(deviceUid) {
  return crypto.createHash("sha256").update(String(deviceUid).toLowerCase()).digest().readUInt32BE(0);
}

function slotStart(nowMs, cadenceSeconds) {
  const cadenceMs = cadenceSeconds * 1000;
  return Math.floor(nowMs / cadenceMs) * cadenceMs;
}

/** Devices that report air readings but have had no valid soil value within the window. */
async function devicesNeedingSoil(pool, { devicesTable, telemetryTable, freshSeconds }) {
  const result = await pool.query(
    `SELECT d.device_uid
       FROM ${devicesTable} d
      WHERE d.status <> 'DELETED' AND d.provisioning_status = 'CLAIMED' AND d.farm_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM ${telemetryTable} t
                     WHERE LOWER(t.device_id) = LOWER(d.device_uid) AND t.source = '${SOURCE_DEVICE}'
                       AND (t.temperature IS NOT NULL OR t.humidity IS NOT NULL)
                       AND t."timestamp" > NOW() - make_interval(secs => $1::double precision))
        AND NOT EXISTS (SELECT 1 FROM ${telemetryTable} t
                     WHERE LOWER(t.device_id) = LOWER(d.device_uid) AND t.source = '${SOURCE_DEVICE}'
                       AND t.soil_moisture IS NOT NULL
                       AND t."timestamp" > NOW() - make_interval(secs => $1::double precision))`,
    [freshSeconds]
  );
  return result.rows.map(row => row.device_uid);
}

async function fillOnce(pool, options, state, nowMs = Date.now()) {
  const { runsTable, telemetryTable, cadenceSeconds } = options;
  const slot = slotStart(nowMs, cadenceSeconds);
  const devices = await devicesNeedingSoil(pool, options);
  let inserted = 0;
  for (const deviceUid of devices) {
    let runId = state.runs.get(deviceUid);
    if (!runId) {
      runId = crypto.randomUUID();
      await pool.query(
        `INSERT INTO ${runsTable} (id, device_id, range_from, range_to, cadence_seconds, method, seed, planned_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 0)`,
        [runId, deviceUid, new Date(slot).toISOString(), new Date(slot + 1000).toISOString(), cadenceSeconds,
          LIVE_SOIL_METHOD, seedFor(deviceUid)]);
      state.runs.set(deviceUid, runId);
    }
    const value = liveSoilValue(slot, seedFor(deviceUid));
    const result = await pool.query(
      `INSERT INTO ${telemetryTable} (device_id, soil_moisture, "timestamp", received_at, source, backfill_run_id)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP, '${SOURCE_SYNTHETIC}', $4)
       ON CONFLICT (device_id, "timestamp") WHERE source = '${SOURCE_SYNTHETIC}' DO NOTHING`,
      [deviceUid, value, new Date(slot).toISOString(), runId]);
    if (result.rowCount > 0) {
      inserted += 1;
      await pool.query(
        `UPDATE ${runsTable}
            SET range_to = GREATEST(range_to, $2::timestamptz), planned_count = planned_count + 1,
                inserted_count = inserted_count + 1, status = 'COMPLETED', completed_at = CURRENT_TIMESTAMP
          WHERE id = $1`,
        [runId, new Date(slot + 1000).toISOString()]);
    }
  }
  return { devices: devices.length, inserted };
}

function startLiveSoilFill(pool, { schema, devicesTable, cadenceSeconds = 60, freshSeconds = 600, logger = console } = {}) {
  const options = {
    devicesTable,
    telemetryTable: `"${schema}".telemetry`,
    runsTable: `"${schema}".telemetry_backfill_runs`,
    cadenceSeconds,
    freshSeconds,
  };
  const state = { runs: new Map() };
  let running = null;
  const tick = () => {
    if (running) return;
    running = fillOnce(pool, options, state)
      .catch(error => logger.warn?.(`Live soil fill skipped: ${String(error.message).split("\n")[0].slice(0, 160)}`))
      .finally(() => { running = null; });
  };
  const timer = setInterval(tick, cadenceSeconds * 1000);
  timer.unref?.();
  setTimeout(tick, 5000).unref?.();
  return {
    stop: () => clearInterval(timer),
    drain: () => running ?? Promise.resolve(),
  };
}

module.exports = { LIVE_SOIL_METHOD, STABLE_MIN, STABLE_MAX, liveSoilValue, slotStart, fillOnce, startLiveSoilFill };
