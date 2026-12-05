const fs = require("node:fs");
const path = require("node:path");
const { ensureCameraHealthSchema } = require("../src/camera/deviceService");
const { ensureCameraPushSchema } = require("../src/camera/commandService");
const { ensureDeviceLifecycleSchema } = require("../src/devices/deviceLifecycle");
const { ensureDeviceAuthSchema } = require("../src/devices/deviceAuth");

async function createCameraFixtureSchema(client, schema) {
  if (!/^(camera|udp)_fixture_[a-f0-9]{32}$/.test(schema)) throw new Error("Invalid fixture namespace");
  const target = await client.query("SELECT current_database() AS name");
  if (target.rows[0]?.name !== "camera_registry_fixture") throw new Error("Disposable camera fixture database required");
  const migration = fs.readFileSync(path.join(__dirname, "../db/migration/V9__add_camera_devices.sql"), "utf8");
  const marker = "SET search_path TO duriancare_iot;";
  const parts = migration.split(marker);
  if (parts.length !== 2) throw new Error("Camera fixture migration contract changed");
  const sql = parts.join(`SET LOCAL search_path TO "${schema}";`);
  if (sql.includes("duriancare_iot")) throw new Error("Business schema reference forbidden in fixture DDL");
  await client.query(`CREATE SCHEMA "${schema}"`);
  // telemetry (V1, V2), iot_alerts (V3) and iot_devices (V2, camera keys of DB-activated cameras) and camera_captures / camera_schedules (V3, V4, V7) come
  // from earlier migrations and are used by the same code.
  for (const file of ["V1__init_iot_schema.sql", "V2__add_soil_moisture.sql", "V2__add_iot_device_registry.sql", "V3__add_iot_alerts.sql", "V3__add_camera_tables.sql", "V4__add_ai_diagnosis_columns.sql", "V7__add_severity_and_ensure_ai_columns.sql"]) {
    const earlier = fs.readFileSync(path.join(__dirname, "../db/migration", file), "utf8")
      .replace(/CREATE SCHEMA IF NOT EXISTS duriancare_iot;/g, "")
      // gen_random_uuid() is built in since PostgreSQL 13; parallel fixtures racing on CREATE EXTENSION collide.
      .replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g, "")
      .replace(/SET search_path TO duriancare_iot;/g, `SET LOCAL search_path TO "${schema}";`)
      .replace(/duriancare_iot\./g, `"${schema}".`);
    if (earlier.includes("duriancare_iot")) throw new Error(`Business schema reference forbidden in fixture DDL (${file})`);
    await client.query(earlier);
  }
  await client.query(sql);
  // Columns and tables the service adds at startup (main.js start()), so fixtures match a running database.
  await ensureDeviceLifecycleSchema(client, schema);
  await ensureDeviceAuthSchema(client, schema);
  await ensureCameraHealthSchema(client, schema);
  await ensureCameraPushSchema(client, schema);
}
module.exports = { createCameraFixtureSchema };
