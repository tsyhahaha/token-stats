import crypto from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(__dirname, "../web");

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function hashSecret(secret) {
  return crypto.createHash("sha256").update(secret).digest("hex");
}

export function createToken(prefix = "tsk") {
  return `${prefix}_${crypto.randomBytes(24).toString("hex")}`;
}

export async function readJsonBody(req, maxBytes = 5 * 1024 * 1024) {
  const raw = await readRequestBody(req, maxBytes);
  if (!raw) {
    return {};
  }
  return JSON.parse(raw);
}

export function safeJsonParse(value, fallback = null) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

export async function readRequestBody(req, maxBytes = 5 * 1024 * 1024) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error("request_body_too_large");
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
}

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

export function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    "content-type": "text/html; charset=utf-8",
    "content-length": Buffer.byteLength(html),
  });
  res.end(html);
}

export function sendText(res, statusCode, body, contentType = "text/plain") {
  res.writeHead(statusCode, {
    "content-type": `${contentType}; charset=utf-8`,
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

export async function serveWebAsset(res, assetPath, contentType) {
  const fullPath = resolve(webRoot, assetPath);
  const body = await readFile(fullPath);
  res.writeHead(200, {
    "content-type": contentType,
    "content-length": body.length,
  });
  res.end(body);
}

export function maskSecret(secret) {
  if (!secret) {
    return "";
  }
  if (secret.length <= 10) {
    return `${secret.slice(0, 2)}...${secret.slice(-2)}`;
  }
  return `${secret.slice(0, 6)}...${secret.slice(-4)}`;
}

export function joinUrl(baseUrl, path) {
  const cleanBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${cleanBase}${cleanPath}`;
}

export function wildcardMatch(pattern, value) {
  if (!pattern || pattern === "*") {
    return true;
  }
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`^${escaped.replace(/\*/g, ".*")}$`);
  return regex.test(value);
}

export function getRequestOrigin(req) {
  const host = req.headers.host || "localhost";
  return `http://${host}`;
}

export function pickFirst(values) {
  for (const value of values) {
    if (value != null && value !== "") {
      return value;
    }
  }
  return null;
}
