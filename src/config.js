import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import crypto from "node:crypto";

function toBool(value, defaultValue = false) {
  if (value == null || value === "") {
    return defaultValue;
  }
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

export function loadConfig() {
  const dbPath = resolve(
    process.cwd(),
    process.env.TS_DB_PATH || "./data/token-stats.sqlite",
  );
  mkdirSync(dirname(dbPath), { recursive: true });

  const adminToken =
    process.env.TS_ADMIN_TOKEN || crypto.randomBytes(24).toString("hex");

  return {
    host: process.env.TS_HOST || "0.0.0.0",
    port: Number(process.env.TS_PORT || "3000"),
    dbPath,
    appName: process.env.TS_APP_NAME || "Token Stats",
    adminToken,
    generatedAdminToken: !process.env.TS_ADMIN_TOKEN,
    defaultAnthropicVersion:
      process.env.TS_DEFAULT_ANTHROPIC_VERSION || "2023-06-01",
    publicStats: toBool(process.env.TS_PUBLIC_STATS, false),
  };
}
