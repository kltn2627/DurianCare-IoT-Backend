const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Pool } = require("pg");
const { sensorQualityStatements } = require("../src/sensorQuality");

// Real PostgreSQL, zero lasting effect: a scratch schema inside one transaction that is always rolled back.
const uri = process.env.IOT_BACKFILL_FIXTURE_PG_URI;

test("a reading with only a sensor diagnosis is stored, an empty one is still rejected", {
  skip: !uri && "set IOT_BACKFILL_FIXTURE_PG_URI to run (transaction is always rolled back)",
}, async () => {
  const pool = new Pool({ connectionString: uri, max: 1 });
  const client = await pool.connect();
  const schema = "iot_quality_fixture";
  const table = `${schema}.telemetry`;
  try {
    await client.query("BEGIN");
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`CREATE TABLE ${table} (device_id TEXT, temperature NUMERIC, humidity NUMERIC, light NUMERIC,
      soil_moisture NUMERIC, CONSTRAINT ck_telemetry_has_measurement CHECK (temperature IS NOT NULL
        OR humidity IS NOT NULL OR light IS NOT NULL OR soil_moisture IS NOT NULL))`);
    // Twice: the service runs these statements at every start.
    for (let run = 0; run < 2; run += 1) {
      for (const sql of sensorQualityStatements(schema)) await client.query(sql);
    }
    await client.query(`INSERT INTO ${table} (device_id, soil_raw, soil_status, dht_status)
      VALUES ('esp32-01', 0, 'NO_SIGNAL', 'SENSOR_ERROR')`);
    await client.query("SAVEPOINT empty");
    await assert.rejects(client.query(`INSERT INTO ${table} (device_id) VALUES ('esp32-01')`),
      { code: "23514", constraint: "ck_telemetry_has_measurement" });
    await client.query("ROLLBACK TO SAVEPOINT empty");
    const stored = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
    assert.equal(stored.rows[0].n, 1);
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
  }
});
