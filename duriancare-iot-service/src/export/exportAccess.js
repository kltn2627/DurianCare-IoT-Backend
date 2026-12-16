"use strict";

const { requireActor } = require("../read-api");

/**
 * Farm scope of export data. Batches and assessments only store a device id, so their farm is the farm of
 * that device (sensor registry or camera registry). A device without a farm is visible to nobody.
 *
 *   read   (history, batches, evaluate)  -> READ_IOT on the device's farm/zone
 *   manage (batch status, finalize)      -> CONFIGURE_DEVICE on the device's farm/zone
 */
function createExportAccess({ pool, schema, farmAccessClient }) {
  const registry = `(
    SELECT device_uid AS device_id, farm_id, cultivation_area_id AS zone_id FROM "${schema}".iot_devices
    UNION ALL
    SELECT device_id, farm_id, zone_id FROM "${schema}".camera_devices
  ) scope`;

  function allowed(actor, row, permission) {
    return permission === "manage"
      ? farmAccessClient.canManageIot(actor, row.farm_id, row.zone_id)
      : farmAccessClient.canReadIot(actor, row.farm_id, row.zone_id);
  }

  return {
    /** Lower-case ids of every device the actor may read. */
    async readableDeviceIds(actor) {
      const { rows } = await pool.query(
        `SELECT LOWER(device_id) AS device_id, farm_id, zone_id FROM ${registry} WHERE farm_id IS NOT NULL`
      );
      const decisions = new Map();
      const readable = [];
      for (const row of rows) {
        const key = JSON.stringify([row.farm_id, row.zone_id]);
        if (!decisions.has(key)) decisions.set(key, await allowed(actor, row, "read"));
        if (decisions.get(key)) readable.push(row.device_id);
      }
      return readable;
    },

    async canAccessDevice(actor, deviceId, permission = "read") {
      const { rows } = await pool.query(
        `SELECT farm_id, zone_id FROM ${registry} WHERE LOWER(device_id) = LOWER($1) AND farm_id IS NOT NULL`,
        [deviceId]
      );
      if (rows.length === 0) return false;
      // The same id in both registries must be permitted in both, so neither farm can reach the other's data.
      for (const row of rows) if (!(await allowed(actor, row, permission))) return false;
      return true;
    },
  };
}

/** Every export route needs the identity set by the Gateway. */
function requireIdentity(req, res, next) {
  try {
    req.actor = requireActor(req);
    return next();
  } catch (error) {
    return res.status(error.status || 401).json({ error: "Authentication required" });
  }
}

module.exports = { createExportAccess, requireIdentity };
