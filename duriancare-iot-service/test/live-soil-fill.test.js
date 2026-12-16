"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { STABLE_MAX, STABLE_MIN, fillOnce, liveSoilValue, slotStart } = require("../src/liveSoilFill");

test("live soil stays inside the stable band and moves smoothly", () => {
  const start = Date.UTC(2026, 11, 1);
  let previous = null;
  for (let minute = 0; minute < 3 * 24 * 60; minute += 1) {
    const value = liveSoilValue(start + minute * 60_000, 42);
    assert.ok(value >= STABLE_MIN && value <= STABLE_MAX, `out of band: ${value}`);
    if (previous !== null) assert.ok(Math.abs(value - previous) < 1, "jumps between minutes");
    previous = value;
  }
});

test("fills only devices returned as missing soil, labelled synthetic with one audit run", async () => {
  const calls = [];
  const pool = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes("SELECT d.device_uid")) return { rows: [{ device_uid: "esp32-01" }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const options = { devicesTable: "d", telemetryTable: "t", runsTable: "r", cadenceSeconds: 60, freshSeconds: 600 };
  const state = { runs: new Map() };
  const now = Date.UTC(2026, 11, 1, 3, 30, 42);
  assert.deepEqual(await fillOnce(pool, options, state, now), { devices: 1, inserted: 1 });
  await fillOnce(pool, options, state, now + 60_000);
  const runInserts = calls.filter(call => call.sql.includes("INSERT INTO r"));
  const rowInserts = calls.filter(call => call.sql.includes("INSERT INTO t"));
  assert.equal(runInserts.length, 1, "one audit run per device per process");
  assert.equal(rowInserts.length, 2);
  assert.match(rowInserts[0].sql, /SYNTHETIC_BACKFILL/);
  assert.equal(rowInserts[0].params[2], new Date(slotStart(now, 60)).toISOString());
});

test("does nothing when every device has a real soil value", async () => {
  const pool = { query: async () => ({ rows: [], rowCount: 0 }) };
  const result = await fillOnce(pool, { devicesTable: "d", telemetryTable: "t", runsTable: "r", cadenceSeconds: 60, freshSeconds: 600 },
    { runs: new Map() });
  assert.deepEqual(result, { devices: 0, inserted: 0 });
});

test("simulated soil is off by default and hidden from history reads", () => {
  const { simulatedSoilEnabled } = require("../src/config");
  const { soilVisibility } = require("../src/telemetryProvenance");
  assert.equal(simulatedSoilEnabled, false);
  assert.match(soilVisibility(false).soil, /CASE WHEN source = 'DEVICE'/);
  assert.deepEqual(soilVisibility(true), { soil: "soil_moisture", rows: "TRUE" });
});
