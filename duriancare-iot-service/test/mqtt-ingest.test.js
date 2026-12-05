"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const path = require("node:path");
const {
  configTopic, decideAccess, decideConnect, deviceUidFromTelemetryTopic, telemetryTopic,
} = require("../src/mqtt/brokerAuth");
const { hashDeviceSecret } = require("../src/devices/deviceAuth");

const SECRET = "device-secret-for-tests-0123456789abcdef";
const devices = {
  "esp32-01": { device_uid: "esp32-01", provisioning_status: "CLAIMED", device_token_hash: hashDeviceSecret(SECRET) },
  "legacy-02": { device_uid: "legacy-02", provisioning_status: "CLAIMED", device_token_hash: null },
  "new-03": { device_uid: "new-03", provisioning_status: "PROVISIONED", device_token_hash: null },
};
const options = (authMode = "OPTIONAL") => ({
  findDevice: async (uid) => devices[uid] ?? null, authMode,
  serviceUsername: "duriancare-iot-service", servicePassword: "service-pass-123",
});

test("broker connect: device token, legacy LOCAL devices, service superuser; everything else denied", async () => {
  const allow = { result: "allow", is_superuser: false };
  const deny = { result: "deny", is_superuser: false };
  assert.deepEqual(await decideConnect({ username: "esp32-01", password: SECRET, clientid: "esp32-01" }, options()), allow);
  assert.deepEqual(await decideConnect({ username: "esp32-01", password: "wrong-secret-0123456789", clientid: "esp32-01" }, options()), deny);
  assert.deepEqual(await decideConnect({ username: "esp32-01", password: "" }, options()), deny, "a device with a token must send it");
  assert.deepEqual(await decideConnect({ username: "esp32-01", password: SECRET, clientid: "someone-else" }, options()), deny);
  assert.deepEqual(await decideConnect({ username: "legacy-02", password: "" }, options("OPTIONAL")), allow);
  assert.deepEqual(await decideConnect({ username: "legacy-02", password: "" }, options("REQUIRED")), deny, "cloud mode needs a token");
  assert.deepEqual(await decideConnect({ username: "new-03", password: "" }, options()), deny, "unclaimed device");
  assert.deepEqual(await decideConnect({ username: "ghost", password: "x" }, options()), deny);
  assert.deepEqual(await decideConnect({ username: "", password: "" }, options()), deny, "no anonymous clients");
  assert.deepEqual(await decideConnect({ username: "duriancare-iot-service", password: "service-pass-123" }, options()),
    { result: "allow", is_superuser: true });
  assert.deepEqual(await decideConnect({ username: "duriancare-iot-service", password: "nope" }, options()), deny);
});

test("broker ACL: a device publishes only its telemetry and subscribes only to its config", () => {
  assert.equal(decideAccess({ username: "esp32-01", action: "publish", topic: telemetryTopic("esp32-01") }).result, "allow");
  assert.equal(decideAccess({ username: "esp32-01", action: "subscribe", topic: configTopic("esp32-01") }).result, "allow");
  assert.equal(decideAccess({ username: "esp32-01", action: "publish", topic: telemetryTopic("esp32-99") }).result, "deny");
  assert.equal(decideAccess({ username: "esp32-01", action: "subscribe", topic: "duriancare/devices/+/telemetry" }).result, "deny");
  assert.equal(decideAccess({ username: "esp32-01", action: "publish", topic: configTopic("esp32-01") }).result, "deny");
  assert.equal(deviceUidFromTelemetryTopic("duriancare/devices/esp32-01/telemetry"), "esp32-01");
  assert.equal(deviceUidFromTelemetryTopic("duriancare/devices/esp32-01/config"), null);
  assert.equal(deviceUidFromTelemetryTopic("duriancare/devices/+/telemetry"), null);
});

async function withService(run) {
  const child = fork(path.join(__dirname, "../src/main.js"), [], { silent: true,
    execArgv: ["-r", path.join(__dirname, "../test-support/sensor-ingest.cjs")] });
  const ask = (request, key) => new Promise(resolve => {
    const onMessage = m => { if (m?.[key]) { child.off("message", onMessage); resolve(m[key]); } };
    child.on("message", onMessage);
    child.send(request);
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("fixture timed out")), 8000);
      child.on("message", m => { if (m?.port) { clearTimeout(timer); resolve(); } });
    });
    const publish = async (topic, payload) => {
      child.send({ mqtt: { topic, payload: typeof payload === "string" ? payload : JSON.stringify(payload) } });
      await new Promise(resolve => setTimeout(resolve, 150));
    };
    await run({ publish, inserts: () => ask("inserts", "inserts"), publishes: () => ask("publishes", "publishes") });
  } finally { child.kill(); }
}

test("MQTT telemetry is stored like HTTP (quality fields, light) and pending config goes back on the config topic", async () => {
  await withService(async ({ publish, inserts, publishes }) => {
    await publish("duriancare/devices/esp32-01/telemetry",
      { temperature: 30.5, humidity: 80, soil_raw: 700, soil_status: "UNSTABLE", light: 1200, wifi_rssi: -70 });
    await publish("duriancare/devices/esp32-01/telemetry", "not json");
    await publish("duriancare/devices/esp32-01/telemetry", { device_id: "esp32-99", temperature: 30 });
    await publish("duriancare/devices/unknown-5/telemetry", { temperature: 30 });
    await publish("duriancare/devices/esp32-01/telemetry", { humidity: 150 });

    const rows = await inserts();
    assert.equal(rows.length, 1, "only the valid reading from a registered device is stored");
    const [uid, temperature, humidity, soil, , , farm, area, soilRaw, soilStatus, , light] = rows[0];
    assert.deepEqual([uid, temperature, humidity, soil, farm, area], ["esp32-01", 30.5, 80, null, "farm-1", "area-1"]);
    assert.deepEqual([soilRaw, soilStatus, light], [700, "UNSTABLE", 1200]);

    const sent = await publishes();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].topic, "duriancare/devices/esp32-01/config");
    assert.deepEqual(JSON.parse(sent[0].payload), { version: 3, publish_interval_seconds: 30 });
  });
});
