"use strict";

// EMQX HTTP authentication and authorization for the MQTT telemetry path.
//
// The broker asks this service before it accepts a connection (POST /internal/mqtt/auth) and before a
// publish or subscribe (POST /internal/mqtt/acl). Both calls carry X-Internal-Token, so only the broker in
// the compose network can use them.
//
//   username = device_uid, password = the device token issued at activation (same secret as the HTTP
//   X-Device-Token). A device without an issued token is accepted only in LOCAL (OPTIONAL) mode, exactly
//   as on the HTTP path. The IoT service itself connects as MQTT_SERVICE_USERNAME (superuser).
//
//   A device may publish only duriancare/devices/<its uid>/telemetry and subscribe only
//   duriancare/devices/<its uid>/config. Everything else is denied (no anonymous clients, no wildcards).
const crypto = require("node:crypto");
const { authenticateSensor } = require("../devices/deviceAuth");

const TOPIC_PREFIX = "duriancare/devices";
const DEVICE_UID_PATTERN = /^[A-Za-z0-9._:-]{1,150}$/;

function telemetryTopic(deviceUid) { return `${TOPIC_PREFIX}/${deviceUid}/telemetry`; }
function configTopic(deviceUid) { return `${TOPIC_PREFIX}/${deviceUid}/config`; }

/** Device uid from a telemetry topic, or null for any other topic. */
function deviceUidFromTelemetryTopic(topic) {
  const parts = String(topic || "").split("/");
  if (parts.length !== 4 || `${parts[0]}/${parts[1]}` !== TOPIC_PREFIX || parts[3] !== "telemetry") return null;
  return DEVICE_UID_PATTERN.test(parts[2]) ? parts[2] : null;
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(String(left ?? ""), "utf8");
  const b = Buffer.from(String(right ?? ""), "utf8");
  return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

/**
 * Decides a CONNECT. Returns { result: "allow" | "deny", is_superuser }.
 * findDevice(uid) resolves the iot_devices row (with device_token_hash, provisioning_status) or null.
 */
async function decideConnect({ username, password, clientid }, { findDevice, authMode, serviceUsername, servicePassword }) {
  const deny = { result: "deny", is_superuser: false };
  if (serviceUsername && username === serviceUsername) {
    return constantTimeEqual(password, servicePassword) ? { result: "allow", is_superuser: true } : deny;
  }
  if (typeof username !== "string" || !DEVICE_UID_PATTERN.test(username)) return deny;
  // One session per device: the client id must be the device uid, so a second connection replaces the first.
  if (clientid !== undefined && clientid !== null && clientid !== "" && clientid !== username) return deny;
  const device = await findDevice(username);
  if (!device || device.provisioning_status !== "CLAIMED") return deny;
  const auth = authenticateSensor(device, typeof password === "string" ? password : "", authMode);
  return auth.ok ? { result: "allow", is_superuser: false } : deny;
}

/** Decides a PUBLISH / SUBSCRIBE for a device (superusers never reach the HTTP authorizer). */
function decideAccess({ username, topic, action }) {
  if (typeof username !== "string" || !DEVICE_UID_PATTERN.test(username)) return { result: "deny" };
  const verb = String(action || "").toLowerCase();
  if (verb === "publish" && topic === telemetryTopic(username)) return { result: "allow" };
  if (verb === "subscribe" && topic === configTopic(username)) return { result: "allow" };
  return { result: "deny" };
}

/** Express handlers for POST /internal/mqtt/auth and /internal/mqtt/acl (mounted in main.js). */
function createBrokerAuthHandlers({ internalToken, findDevice, getAuthMode, serviceUsername, servicePassword, logger = console }) {
  return {
    requireBroker(request, response, next) {
      if (!internalToken || !constantTimeEqual(request.get("X-Internal-Token"), internalToken)) {
        return response.status(401).json({ result: "deny" });
      }
      return next();
    },
    async authenticate(request, response) {
      try {
        const decision = await decideConnect(request.body || {}, {
          findDevice, authMode: getAuthMode(), serviceUsername, servicePassword,
        });
        if (decision.result !== "allow") {
          logger.warn?.(`[mqtt-auth] Connection refused for ${String(request.body?.username || "(none)").slice(0, 60)}`);
        }
        return response.json(decision);
      } catch (error) {
        logger.error?.("[mqtt-auth] Lookup failed:", error.message);
        return response.json({ result: "deny", is_superuser: false });
      }
    },
    authorize(request, response) {
      return response.json(decideAccess(request.body || {}));
    },
  };
}

module.exports = {
  TOPIC_PREFIX,
  configTopic,
  createBrokerAuthHandlers,
  decideAccess,
  decideConnect,
  deviceUidFromTelemetryTopic,
  telemetryTopic,
};
