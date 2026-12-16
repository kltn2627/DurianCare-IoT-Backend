const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { createAssessmentRouter } = require("../src/export/assessmentRoutes");

const devices = [
  { device_id: "esp32-a", farm_id: "farm-a", zone_id: null },
  { device_id: "esp32-b", farm_id: "farm-b", zone_id: null },
];
const batches = { "batch-a": "esp32-a", "batch-b": "esp32-b" };
let writes = [];
let farmServiceDown = false;

const pool = {
  async query(sql, params = []) {
    if (sql.includes("iot_devices")) {
      const rows = /LOWER\(\$1\)/.test(sql)
        ? devices.filter((d) => d.device_id === params[0].toLowerCase()) : devices;
      return { rows, rowCount: rows.length };
    }
    if (/UPDATE|INSERT/.test(sql)) {
      writes.push(sql);
      return { rows: [{ id: "x", batch_code: "B", status: "GROWING", assessed_at: new Date() }], rowCount: 1 };
    }
    if (/SELECT device_id(, target_market, harvest_date)? FROM "s"\.farming_batches/.test(sql)) {
      const rows = batches[params[0]] ? [{ device_id: batches[params[0]], target_market: "CHINA", harvest_date: null }] : [];
      return { rows, rowCount: rows.length };
    }
    if (sql.includes("GROUP BY fb.id")) {
      return { rows: Object.entries(batches).map(([id, device_id]) => ({ id, device_id })).filter((b) => params[0].includes(b.device_id)) };
    }
    if (sql.includes("ORDER BY assessed_at DESC")) {
      return { rows: devices.map((d) => ({ device_id: d.device_id, target_market: "CHINA" }))
        .filter((r) => params[3].includes(r.device_id) && (!params[0] || r.device_id === params[0])) };
    }
    return { rows: [], rowCount: 0 };
  },
};
// owner-a manages farm A; viewer-a can only read it.
const farmAccessClient = {
  async canReadIot(actor, farmId) {
    if (farmServiceDown) throw Object.assign(new Error("down"), { status: 503 });
    return farmId === "farm-a" && ["owner-a", "viewer-a"].includes(actor.userId);
  },
  async canManageIot(actor, farmId) { return farmId === "farm-a" && actor.userId === "owner-a"; },
};

let server, base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/x", createAssessmentRouter({ pool, schema: "s", farmAccessClient }));
  await new Promise((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
  base = `http://127.0.0.1:${server.address().port}/x`;
});
after(() => server.close());

async function call(path, { user = "owner-a", method = "GET", body } = {}) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(user ? { "X-Auth-User-Id": user, "X-Auth-Role": "FARMER" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

test("every export route needs an identity", async () => {
  for (const path of ["/chemicals", "/markets", "/batches", "/history"]) {
    assert.equal((await call(path, { user: null })).status, 401, path);
  }
  assert.equal((await call("/evaluate", { user: null, method: "POST", body: { device_id: "esp32-a", target_market: "CHINA" } })).status, 401);
});

test("batches and history contain only the actor's farms", async () => {
  assert.deepEqual((await call("/batches")).body.batches.map((b) => b.id), ["batch-a"]);
  assert.deepEqual((await call("/history")).body.data.map((r) => r.device_id), ["esp32-a"]);
  assert.deepEqual((await call("/history?device_id=esp32-b")).body.data, []);
  assert.deepEqual((await call("/history", { user: "stranger" })).body.data, []);
});

test("an assessment needs a device of the actor's farm", async () => {
  writes = [];
  const evaluate = (body) => call("/evaluate", { method: "POST", body });
  assert.equal((await evaluate({ device_id: "esp32-b", target_market: "CHINA" })).status, 403);
  assert.equal((await evaluate({ device_id: "unknown", target_market: "CHINA" })).status, 403);
  assert.equal((await evaluate({ batch_id: "batch-b" })).status, 404);
  // Own device together with another farm's batch must not read that batch.
  assert.equal((await evaluate({ batch_id: "batch-b", device_id: "esp32-a" })).status, 404);
  assert.equal(writes.length, 0);
  assert.equal((await evaluate({ device_id: "ESP32-A", target_market: "CHINA" })).status, 201);
});

test("batch changes need management rights; another farm's batch looks unknown", async () => {
  writes = [];
  const status = (id, user) => call(`/batches/${id}/status`, { user, method: "PATCH", body: { status: "GROWING" } });
  assert.equal((await status("batch-b")).status, 404);
  assert.equal((await status("batch-a", "viewer-a")).status, 403);
  assert.equal((await call("/batches/batch-b/finalize", { method: "POST" })).status, 404);
  assert.equal((await call("/batches/batch-a/finalize", { user: "viewer-a", method: "POST" })).status, 403);
  assert.equal(writes.length, 0);
  assert.equal((await status("batch-a")).status, 200);
});

test("data stays closed while the farm service is down", async () => {
  farmServiceDown = true;
  try {
    assert.equal((await call("/history")).status, 503);
    assert.equal((await call("/evaluate", { method: "POST", body: { device_id: "esp32-a", target_market: "CHINA" } })).status, 503);
  } finally { farmServiceDown = false; }
});
