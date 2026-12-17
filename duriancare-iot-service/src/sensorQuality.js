"use strict";

// Per-reading sensor quality reported by the sensor firmware (>= 1.4.0). A value the firmware marks as
// not valid is never stored as a measurement, so it can neither be displayed as real nor raise an alert.
//   soil_raw     ADC reading 0..4095, always stored when sent (diagnosis / later calibration)
//   soil_status  OK            calibrated and in range: soil_moisture is a real percentage
//                UNCALIBRATED  in range but the probe has not been calibrated: no percentage
//                NO_SIGNAL     ~0 V: AO/VCC not connected or shorted
//                SATURATED     ~3.3 V: probe open / not in soil
//                UNSTABLE      samples spread widely: floating ADC input
//   dht_status   OK | SENSOR_ERROR
// Older firmware sends none of these; its readings are stored exactly as before (status NULL).
const SOIL_STATUSES = ["OK", "UNCALIBRATED", "NO_SIGNAL", "SATURATED", "UNSTABLE"];
const DHT_STATUSES = ["OK", "SENSOR_ERROR"];

function sensorQualityStatements(schema) {
  const telemetry = `"${schema}".telemetry`;
  const inList = (values) => values.map((v) => `'${v}'`).join(", ");
  return [
    `ALTER TABLE ${telemetry} ADD COLUMN IF NOT EXISTS soil_raw INTEGER`,
    `ALTER TABLE ${telemetry} ADD COLUMN IF NOT EXISTS soil_status VARCHAR(20)`,
    `ALTER TABLE ${telemetry} ADD COLUMN IF NOT EXISTS dht_status VARCHAR(20)`,
    `DO $$ BEGIN
       ALTER TABLE ${telemetry} ADD CONSTRAINT ck_telemetry_sensor_quality CHECK (
         (soil_raw IS NULL OR soil_raw BETWEEN 0 AND 4095) AND
         (soil_status IS NULL OR soil_status IN (${inList(SOIL_STATUSES)})) AND
         (dht_status IS NULL OR dht_status IN (${inList(DHT_STATUSES)})) AND
         (soil_status IS NULL OR soil_status = 'OK' OR soil_moisture IS NULL));
     EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
    // Both sensors failing at once leaves only the diagnosis. V2 rejected that row, so a connected station
    // was reported OFFLINE. Replaced only while the old definition is in place.
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conrelid = '${telemetry}'::regclass AND conname = 'ck_telemetry_has_measurement'
                         AND pg_get_constraintdef(oid) LIKE '%dht_status%') THEN
         ALTER TABLE ${telemetry} DROP CONSTRAINT IF EXISTS ck_telemetry_has_measurement;
         ALTER TABLE ${telemetry} ADD CONSTRAINT ck_telemetry_has_measurement CHECK (
           temperature IS NOT NULL OR humidity IS NOT NULL OR light IS NOT NULL OR soil_moisture IS NOT NULL
           OR soil_status IS NOT NULL OR dht_status IS NOT NULL);
       END IF;
     END $$`,
  ];
}

async function ensureSensorQualitySchema(pool, schema) {
  for (const sql of sensorQualityStatements(schema)) await pool.query(sql);
}

function validationError(message) {
  return Object.assign(new Error(message), { status: 400 });
}

/** Reads the optional quality fields; throws a 400-style error when present but malformed. */
function parseSensorQuality(body = {}) {
  const { soil_raw: soilRaw = null, soil_status: soilStatus = null, dht_status: dhtStatus = null } = body;
  if (soilRaw !== null && !(Number.isInteger(soilRaw) && soilRaw >= 0 && soilRaw <= 4095)) {
    throw validationError("soil_raw must be an integer between 0 and 4095");
  }
  if (soilStatus !== null && !SOIL_STATUSES.includes(soilStatus)) {
    throw validationError(`soil_status must be one of ${SOIL_STATUSES.join(", ")}`);
  }
  if (dhtStatus !== null && !DHT_STATUSES.includes(dhtStatus)) {
    throw validationError(`dht_status must be one of ${DHT_STATUSES.join(", ")}`);
  }
  return { soilRaw, soilStatus, dhtStatus };
}

/** Drops measurements the device itself declared invalid. */
// Same scale as approximateSoilPercent in the Web and Mobile apps (lib/iot/soil.ts), so an alert quotes the
// percentage the user sees. Dry: measured on the station's probe in open air. Wet: typical for this probe type.
const SOIL_RAW_DRY = 3390;
const SOIL_RAW_WET = 1200;

/** Approximate percentage of an uncalibrated probe, for alerts only (never stored as a measurement). */
function approximateSoilPercent({ soilStatus, soilRaw }) {
  if (soilStatus !== "UNCALIBRATED" || !Number.isInteger(soilRaw)) return null;
  const percent = ((SOIL_RAW_DRY - soilRaw) / (SOIL_RAW_DRY - SOIL_RAW_WET)) * 100;
  return Math.round(Math.min(100, Math.max(0, percent)));
}

function applySensorQuality({ temperature, humidity, soilMoisture }, quality) {
  const soilValid = quality.soilStatus === null || quality.soilStatus === "OK";
  const dhtValid = quality.dhtStatus !== "SENSOR_ERROR";
  return {
    temperature: dhtValid ? temperature : null,
    humidity: dhtValid ? humidity : null,
    soilMoisture: soilValid ? soilMoisture : null,
  };
}

/** A reading that carries no measurement but a diagnosis is still evidence the device is alive. */
function hasDiagnosis(quality) {
  return quality.soilStatus !== null || quality.dhtStatus !== null;
}

module.exports = {
  DHT_STATUSES,
  SOIL_STATUSES,
  applySensorQuality,
  approximateSoilPercent,
  ensureSensorQualitySchema,
  hasDiagnosis,
  parseSensorQuality,
  sensorQualityStatements,
};
