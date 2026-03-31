function stripBearer(value) {
  if (!value) {
    return "";
  }
  if (value.toLowerCase().startsWith("bearer ")) {
    return value.slice(7).trim();
  }
  return value.trim();
}

export function extractAdminToken(req) {
  return stripBearer(
    req.headers["x-admin-token"] || req.headers.authorization || "",
  );
}

export function extractClientToken(req) {
  const xApiKey = req.headers["x-api-key"];
  if (xApiKey) {
    return stripBearer(xApiKey);
  }
  return stripBearer(req.headers.authorization || "");
}

export function requireAdmin(req, config) {
  const token = extractAdminToken(req);
  return token && token === config.adminToken;
}
