"use strict";

const fs      = require("fs");
const path    = require("path");
const http    = require("http");
const https   = require("https");
const cron    = require("node-cron");
const express = require("express");

const { cameraDownloadLimits, captureAndStore, captureFilePath, latestCapture, listCaptures, listSchedules,
  replaceSchedules } = require("./cameraService");
const { reschedule } = require("./cameraScheduler");
const { getCameraConfig, getCameraDeliveryConfig } = require("../config");
const { resolveCameraUrl, getCamera, listCameras, assignTree, updateCameraUrl } = require("./deviceService");
const { cameraAccess, clientCameraView, cameraOrigin } = require("./registryRuntime");
const commands = require("./commandService");
const livePreview = require("./livePreview");

/**
 * How frames reach the backend for this camera:
 *   PUSH             camera uploads frames / polls commands (firmware reports the "push" capability)
 *   PULL             legacy: backend downloads GET <LAN origin>/capture (CAMERA_DELIVERY_MODE=PULL, or the
 *                    LOCAL-only CAMERA_PULL_FALLBACK=true for firmware without "push")
 *   PUSH_UNSUPPORTED push mode but the firmware is too old: nothing can deliver a frame
 */
function deliveryFor(device) {
  const delivery = getCameraDeliveryConfig();
  if (delivery.mode === "PULL") return "PULL";
  if ((device?.capabilities ?? []).includes("push")) return "PUSH";
  return delivery.pullFallback ? "PULL" : "PUSH_UNSUPPORTED";
}

async function resolveCaptureUrl(camUrl, capPath) {
  if (!camUrl) return null;
  if (typeof capPath !== "string" || (capPath !== "" && !new RegExp("^/[A-Za-z0-9/_-]*$").test(capPath))) throw new Error("Invalid capture path");
  return `${camUrl}${capPath}`;
}


function createCameraRouter({ pool, schema, esp32CameraUrl, esp32CapturePath, serverBaseUrl, uploadsDir, aiServiceUrl, farmAccessClient }) {
  const router = express.Router();
  router.use(cameraAccess({ pool, schema, farmAccessClient }));

  // ── POST /capture-now ──────────────────────────────────────────────────────
  router.post("/capture-now", async (req, res) => {
    const deviceId = ((req.query.device_id ?? req.body?.device_id) || "ESP32-CAM-001").trim();
    const delivery = deliveryFor(req.cameraDevice);
    if (delivery === "PUSH_UNSUPPORTED") {
      return res.status(409).json({ error: "Camera firmware does not support frame upload; update the firmware",
        code: "CAMERA_PUSH_UNSUPPORTED" });
    }
    if (delivery === "PUSH") {
      // The backend never connects to the camera: queue a command; the camera polls it within ~5 s and uploads.
      if (!["ONLINE", "DEGRADED"].includes(req.cameraDevice.status)) {
        return res.status(503).json({ error: "Camera heartbeat is stale", code: "CAMERA_OFFLINE" });
      }
      if (req.cameraDevice.cameraReady === false) {
        return res.status(503).json({ error: "Camera reports it cannot capture", code: "CAMERA_NOT_READY",
          reason: req.cameraDevice.lastError });
      }
      try {
        const cfg = getCameraDeliveryConfig();
        const { command, created } = await commands.enqueueCapture(pool, schema, { deviceId: req.cameraDevice.device_id,
          // A preview frame is never stored or analysed. The flag is also read from the query string: a body
          // sent without a JSON content type is dropped by the parser, which turned every 6 s preview into a stored
          // MANUAL capture plus an AI run.
          reason: "ON_DEMAND", preview: req.body?.preview === true || ["1", "true"].includes(String(req.query.preview)),
          requestedBy: req.get("X-Auth-User-Id") ?? null,
          ttlSeconds: cfg.onDemandTtlSeconds });
        if (!command) return res.status(503).json({ error: "Camera command queue unavailable" });
        return res.status(202).json({ ...commands.commandView(command), commandId: command.id, created,
          pollUrl: `/api/v1/camera/commands/${command.id}?device_id=${encodeURIComponent(req.cameraDevice.device_id)}` });
      } catch (err) {
        console.error("[camera] Capture command failed:", err.message);
        return res.status(503).json({ error: "Camera command queue unavailable" });
      }
    }
    const { esp32CameraUrl: fallbackUrl, esp32CapturePath: capPath } = getCameraConfig();
    const { url: camUrl, found } = await resolveCameraUrl(pool, schema, deviceId, fallbackUrl);


    try {
      if (req.cameraDevice.status !== "ONLINE") return res.status(503).json({ error: "Camera heartbeat is stale", code: "CAMERA_OFFLINE" });
      // The registry origin is authoritative, including for mDNS names.
      const resolvedBase = (await resolveCaptureUrl(camUrl, ""))?.replace(/\/$/, "");
      const capture = await captureAndStore({ pool, schema, deviceId, captureType: "MANUAL", esp32CameraUrl: resolvedBase, esp32CapturePath: capPath, serverBaseUrl, uploadsDir, aiServiceUrl });
      return res.status(201).json(capture);
    } catch (err) {
      console.error("[camera] Capture failed:", err.message);
      return res.status(502).json({ error: "Camera capture unavailable", code: "CAMERA_CAPTURE_FAILED" });
    }
  });

  // ── POST /live/start — open or renew the live view (viewer calls it every ~15 s) ──
  // Returns the path of an MJPEG stream (relative to the gateway) plus a short-lived token for it.
  router.post("/live/start", async (req, res) => {
    const device = req.cameraDevice;
    if (deliveryFor(device) !== "PUSH" || !(device?.capabilities ?? []).includes("live")) {
      return res.status(409).json({ error: "Camera firmware does not support live streaming", code: "CAMERA_LIVE_UNSUPPORTED" });
    }
    if (!["ONLINE", "DEGRADED"].includes(device.status)) {
      return res.status(503).json({ error: "Camera heartbeat is stale", code: "CAMERA_OFFLINE" });
    }
    const until = livePreview.startSession(device.device_id);
    const { token, expiresAt } = livePreview.issueToken(device.device_id);
    return res.json({
      cameraId: device.device_id,
      streamPath: `/api/v1/public/cameras/${encodeURIComponent(device.device_id)}/live.mjpeg?token=${encodeURIComponent(token)}`,
      tokenExpiresAt: new Date(expiresAt).toISOString(),
      liveUntil: new Date(until).toISOString(),
      renewAfterMs: 15_000,
    });
  });

  // ── GET /snapshot — single JPEG frame proxy (for live preview polling) ─────
  //
  // Design goals:
  //  1. Collect the full JPEG into a buffer before responding — never stream a
  //     partial frame to the client (broken stream → black <img>).
  //  2. One in-flight download per router instance.  If another snapshot is
  //     already in progress, serve the last good cached frame immediately so the
  //     browser never waits and ESP32-CAM is never hit concurrently.
  //  3. Keep the cached frame for up to CACHE_TTL ms so rapid-fire browser
  //     polling doesn't re-download from ESP32-CAM every time.

  // Per-device snapshot state: deviceId → { inFlight, lastBuf, lastAt }
  const deviceSnaps = new Map();
  function getSnapState(deviceId, sourceUrl) {
    if (!deviceSnaps.has(deviceId) || deviceSnaps.get(deviceId).sourceUrl !== sourceUrl) {
      deviceSnaps.set(deviceId, { sourceUrl, inFlight: false, lastBuf: null, lastAt: 0 });
    }
    return deviceSnaps.get(deviceId);
  }

  const CACHE_TTL    =  4_000;  // serve cached frame for up to 4 s

  function serveLastFrame(res, buf) {
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "no-cache, no-store");
    res.setHeader("X-Frame-Cached", "1");
    return res.end(buf);
  }

  // ── GET /commands/:commandId?device_id= — progress of a "capture now" request ──
  router.get("/commands/:commandId", async (req, res) => {
    try {
      const command = await commands.getCommand(pool, schema, req.params.commandId);
      if (!command || command.device_id !== req.cameraDevice.device_id) {
        return res.status(404).json({ error: "Command not found" });
      }
      let capture = null;
      if (command.capture_id) {
        const { rows } = await pool.query(
          `SELECT id, device_id, image_url, capture_type, captured_at, ai_status, disease_detected, confidence_score,
                  diagnosis_result, notes
           FROM "${schema}".camera_captures WHERE id = $1`, [command.capture_id]);
        capture = rows[0] ?? null;
      }
      res.setHeader("Cache-Control", "no-store");
      return res.json(commands.commandView(command, capture));
    } catch (err) {
      console.error("[camera] Command read failed:", err.message);
      return res.status(503).json({ error: "Camera command queue unavailable" });
    }
  });

  router.get("/snapshot", async (req, res) => {
    const deviceId = (req.query.device_id || "ESP32-CAM-001").trim();
    if (deliveryFor(req.cameraDevice) !== "PULL") {
      // PUSH: "live" view = the newest frame the camera uploaded (refreshed by the client); never the camera's IP.
      try {
        const latest = await latestCapture(pool, schema, req.cameraDevice.device_id);
        const file = latest && captureFilePath(uploadsDir, latest);
        const stored = file && fs.existsSync(file) ? new Date(latest.captured_at) : null;
        // Live view: a fresh in-memory preview frame wins over an older stored capture.
        const live = livePreview.getFrame(req.cameraDevice.device_id);
        if (live && (!stored || live.capturedAt > stored)) {
          res.setHeader("Content-Type", "image/jpeg");
          res.setHeader("Cache-Control", "no-cache, no-store");
          res.setHeader("X-Frame-Captured-At", live.capturedAt.toISOString());
          res.setHeader("X-Frame-Age-Ms", String(Math.max(0, Date.now() - live.capturedAt.getTime())));
          res.setHeader("X-Frame-Live", "1");
          res.setHeader("Access-Control-Expose-Headers", "X-Frame-Captured-At, X-Frame-Age-Ms, X-Frame-Live");
          return res.end(live.buffer);
        }
        if (!stored) {
          return res.status(404).json({ error: "No frame received from this camera yet", code: "NO_FRAME_YET" });
        }
        const capturedAt = stored;
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cache-Control", "no-cache, no-store");
        res.setHeader("X-Frame-Captured-At", capturedAt.toISOString());
        res.setHeader("X-Frame-Age-Ms", String(Math.max(0, Date.now() - capturedAt.getTime())));
        res.setHeader("Access-Control-Expose-Headers", "X-Frame-Captured-At, X-Frame-Age-Ms");
        return res.sendFile(file);
      } catch (err) {
        console.error("[camera] Latest frame failed:", err.message);
        return res.status(503).json({ error: "Camera frame storage unavailable" });
      }
    }
    const { esp32CameraUrl: fallbackUrl, esp32CapturePath: capPath } = getCameraConfig();
    const { url: camUrl, online, found } = await resolveCameraUrl(pool, schema, deviceId, fallbackUrl);
    const snap = getSnapState(deviceId, camUrl);
    const now = Date.now();
    if (req.cameraDevice.status !== "ONLINE") return res.status(503).json({ error: "Camera heartbeat is stale", code: "CAMERA_OFFLINE" });

    // Serve cache if fresh and not mid-download
    if (snap.lastBuf && !snap.inFlight && (now - snap.lastAt) < CACHE_TTL) {
      return serveLastFrame(res, snap.lastBuf);
    }

    // Another download is already running — return cached frame (or 503)
    if (snap.inFlight) {
      if (snap.lastBuf && now - snap.lastAt < CACHE_TTL) return serveLastFrame(res, snap.lastBuf);
      return res.status(503).json({ error: "Camera snapshot in progress — retry shortly" });
    }

    const captureUrl = await resolveCaptureUrl(camUrl, capPath);
    if (!captureUrl) {
      return res.status(503).json({ error: "Camera endpoint unavailable", code: "CAMERA_UNAVAILABLE" });
    }

    snap.inFlight = true;
    let done = false;
    const { idleMs, totalMs } = cameraDownloadLimits();  // same idle vs total rule as capture

    const client = captureUrl.startsWith("https") ? https : http;

    const proxyReq = client.get(captureUrl, {
      timeout: idleMs,
      headers: { Connection: "close", Accept: "image/jpeg" },
    }, (proxyRes) => {
      if (proxyRes.statusCode !== 200) {
        proxyRes.resume();
        if (!done) { done = true; snap.inFlight = false; }
        if (!res.headersSent) return res.status(502).json({ error: `ESP32-CAM HTTP ${proxyRes.statusCode}` });
        return;
      }

      // Collect full JPEG into memory — never pipe a partial stream to the client
      const chunks = [];
      let bytes = 0;
      proxyRes.on("data", (chunk) => {
        bytes += chunk.length;
        if (bytes > 4 * 1024 * 1024) return proxyRes.destroy(new Error("Camera frame too large"));
        chunks.push(chunk);
      });
      proxyRes.on("end", async () => {
        if (done) return;
        done = true;
        snap.inFlight = false;
        const buf = Buffer.concat(chunks);
        if (res.headersSent) return;
        if (buf.length === 0) {
          return res.status(502).json({ error: "Empty frame from ESP32-CAM" });
        }
        const isJpeg = buf.length >= 4 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF &&
          buf[buf.length - 2] === 0xFF && buf[buf.length - 1] === 0xD9 &&
          (proxyRes.headers["content-type"] || "").split(";", 1)[0].trim().toLowerCase() === "image/jpeg";
        if (!isJpeg) {
          console.warn(`[camera] non-JPEG body from ESP32-CAM — device=${deviceId} first=[${buf.slice(0,4).toString("hex")}]`);
          return res.status(502).json({ error: "Non-JPEG response from ESP32-CAM" });
        }
        try {
          const current = await resolveCameraUrl(pool, schema, deviceId);
          if (current.url !== camUrl || !current.online) return res.status(503).json({ error: "Camera endpoint changed", code: "CAMERA_ENDPOINT_CHANGED" });
        } catch { return res.status(503).json({ error: "Camera registry unavailable" }); }
        snap.lastBuf = buf;
        snap.lastAt = Date.now();
        console.log(`[camera] snapshot OK — device=${deviceId} bytes=${buf.length}`);
        res.setHeader("Content-Type", proxyRes.headers["content-type"] || "image/jpeg");
        res.setHeader("Cache-Control", "no-cache, no-store");
        return res.end(buf);
      });
      proxyRes.on("error", (err) => {
        if (done) return;
        done = true;
        snap.inFlight = false;
        if (!res.headersSent) res.status(502).json({ error: "Camera response interrupted", code: "CAMERA_RESPONSE_FAILED" });
      });
    });

    proxyReq.on("error", (err) => {
      if (done) return;
      done = true;
      snap.inFlight = false;
      if (!res.headersSent) res.status(502).json({ error: "Camera snapshot unavailable", code: "CAMERA_UNREACHABLE" });
    });

    proxyReq.on("timeout", () => {
      if (done) return;
      done = true;
      snap.inFlight = false;
      proxyReq.destroy();
      if (!res.headersSent) res.status(504).json({ error: "Camera snapshot timed out", code: "CAMERA_TIMEOUT" });
    });

    const deadline = setTimeout(() => proxyReq.destroy(new Error("Camera snapshot deadline exceeded")), totalMs);
    proxyReq.once("close", () => clearTimeout(deadline));
    req.on("close", () => { if (!done) proxyReq.destroy(); });
  });

  // ── GET /image/:filename — stored images; identity + farm scope enforced in cameraAccess ──
  router.get("/image/:filename", (req, res) => {
    const filename = path.basename(req.params.filename);
    if (!/^cam_\d+\.jpg$/.test(filename)) {
      return res.status(400).json({ error: "Invalid filename" });
    }
    const filepath = path.resolve(uploadsDir, "cameras", filename);
    if (!fs.existsSync(filepath)) {
      return res.status(404).json({ error: "Image not found" });
    }
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=86400");
    return res.sendFile(filepath);
  });

  // ── GET /history ───────────────────────────────────────────────────────────
  router.get("/history", async (req, res) => {
    const { device_id, from, to } = req.query;
    const limit  = Math.min(parseInt(req.query.limit,  10) || 20, 100);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0,  0);

    if (from && isNaN(new Date(from).getTime())) {
      return res.status(400).json({ error: "from must be a valid ISO-8601 date" });
    }
    if (to && isNaN(new Date(to).getTime())) {
      return res.status(400).json({ error: "to must be a valid ISO-8601 date" });
    }

    try {
      const result = await listCaptures({ pool, schema, deviceId: device_id, from, to, limit, offset });
      return res.json(result);
    } catch (err) {
      console.error("[camera] History failed:", err.message);
      return res.status(500).json({ error: "Failed to retrieve camera history" });
    }
  });

  // ── GET /devices — list all registered cameras ────────────────────────────
  router.get("/devices", async (req, res) => {
    try {
      const devices = await listCameras(pool, schema);
      return res.json({ devices });
    } catch (err) {
      console.error("[camera] List devices failed:", err.message);
      return res.status(500).json({ error: "Failed to list camera devices" });
    }
  });

  // ── GET /devices/:deviceId — single camera ────────────────────────────────
  router.get("/devices/:deviceId", async (req, res) => {
    try {
      const device = await getCamera(pool, schema, req.params.deviceId);
      if (!device) return res.status(404).json({ error: "Camera not found" });
      return res.json({ device: clientCameraView(device, req.cameraActor) });
    } catch (err) {
      console.error("[camera] Get device failed:", err.message);
      return res.status(500).json({ error: "Failed to get camera device" });
    }
  });

  // ── PATCH /devices/:deviceId/tree — assign tree to camera ─────────────────
  router.patch("/devices/:deviceId/tree", async (req, res) => {
    const { treeId, zoneId, farmId } = req.body ?? {};
    try {
      const device = await assignTree(pool, schema, req.params.deviceId, {
        treeId:  treeId  ?? null,
        zoneId:  zoneId  ?? null,
        farmId:  farmId  ?? null,
      });
      if (!device) return res.status(404).json({ error: "Camera not found" });
      return res.json({ device });
    } catch (err) {
      console.error("[camera] Assign tree failed:", err.message);
      return res.status(500).json({ error: "Failed to assign tree" });
    }
  });

  // ── POST /config — update camera IP/URL at runtime (no container restart) ──
  router.post("/config", async (req, res) => {
    const { device_id, camera_url } = req.body ?? {};

    if (!device_id || typeof device_id !== "string" || !device_id.trim()) {
      return res.status(400).json({ error: "device_id is required" });
    }
    if (!camera_url || typeof camera_url !== "string" || !camera_url.trim()) {
      return res.status(400).json({ error: "camera_url is required (e.g. http://192.168.1.137)" });
    }

    let parsed;
    try {
      cameraOrigin(camera_url.trim());
      parsed = new URL(camera_url.trim());
    } catch {
      return res.status(400).json({ error: "camera_url must be a valid URL (e.g. http://192.168.1.137 or http://192.168.1.137:81)" });
    }

    const ipAddress = parsed.hostname;
    const port = parsed.port
      ? parseInt(parsed.port, 10)
      : (parsed.protocol === "https:" ? 443 : 80);

    if (!ipAddress) {
      return res.status(400).json({ error: "Cannot extract IP/hostname from camera_url" });
    }

    try {
      const device = await updateCameraUrl(pool, schema, device_id.trim(), { ipAddress, port, protocol: parsed.protocol.slice(0, -1),
        expectedFarmId: req.cameraDevice.farm_id, expectedOrigin: { ipAddress: req.cameraDevice.ip_address,
          port: Number(req.cameraDevice.port), protocol: req.cameraDevice.protocol } });
      if (!device) return res.status(409).json({ error: "Camera endpoint changed; reload registry" });
      const resolvedUrl = `${parsed.protocol}//${device.ip_address}:${device.port}`;
      console.log(`[camera] config updated — device=${device.device_id} ip=${device.ip_address} port=${device.port}`);
      return res.json({ device, camera_url: resolvedUrl });
    } catch (err) {
      console.error("[camera] Config update failed:", err.message);
      return res.status(500).json({ error: "Failed to update camera config" });
    }
  });

  // ── GET /schedule ──────────────────────────────────────────────────────────
  router.get("/schedule", async (req, res) => {
    const deviceId = (req.query.device_id || "ESP32-CAM-001").trim();
    try {
      const schedules = await listSchedules({ pool, schema, deviceId });
      return res.json({ device_id: deviceId, schedules });
    } catch (err) {
      console.error("[camera] Get schedule failed:", err.message);
      return res.status(500).json({ error: "Failed to retrieve schedules" });
    }
  });

  // ── PUT /schedule ──────────────────────────────────────────────────────────
  router.put("/schedule", async (req, res) => {
    const { device_id, schedules } = req.body ?? {};

    if (!device_id || typeof device_id !== "string" || !device_id.trim()) {
      return res.status(400).json({ error: "device_id is required" });
    }
    if (!Array.isArray(schedules)) {
      return res.status(400).json({ error: "schedules must be an array" });
    }
    for (const s of schedules) {
      if (!s.cron_expression || !cron.validate(s.cron_expression)) {
        return res.status(400).json({ error: `Invalid cron expression: ${s.cron_expression}` });
      }
    }

    try {
      const updated = await replaceSchedules({ pool, schema, deviceId: device_id.trim(), schedules });
      reschedule({ deviceId: device_id.trim(), schedules: updated, pool, schema, serverBaseUrl, uploadsDir, aiServiceUrl });
      return res.json({ device_id: device_id.trim(), schedules: updated });
    } catch (err) {
      console.error("[camera] Update schedule failed:", err.message);
      return res.status(500).json({ error: "Failed to update schedules" });
    }
  });

  return router;
}

module.exports = { createCameraRouter };
