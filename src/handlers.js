import { Readable } from "node:stream";
import { requireAdmin, extractClientToken } from "./auth.js";
import { detectProtocol, listAdvertisedModels, resolveUpstream } from "./routing.js";
import { deriveUsage } from "./usage.js";
import {
  getRequestOrigin,
  joinUrl,
  maskSecret,
  nowSeconds,
  readJsonBody,
  safeJsonParse,
  sendJson,
  sendText,
  serveWebAsset,
} from "./utils.js";

function withCors(res) {
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader(
    "access-control-allow-headers",
    "authorization, content-type, x-api-key, x-admin-token, anthropic-version, anthropic-beta",
  );
  res.setHeader(
    "access-control-allow-methods",
    "GET, POST, PATCH, OPTIONS",
  );
}

function getStatsFilters(url) {
  const now = nowSeconds();
  return {
    from: Number(url.searchParams.get("from") || now - 30 * 24 * 3600),
    to: Number(url.searchParams.get("to") || now),
    client_key_id: url.searchParams.get("client_key_id") || null,
    upstream_id: url.searchParams.get("upstream_id") || null,
    protocol: url.searchParams.get("protocol") || null,
    model: url.searchParams.get("model") || null,
    bucket: url.searchParams.get("bucket") || "day",
    limit: Number(url.searchParams.get("limit") || 50),
  };
}

function normalizeModels(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function normalizeHeaders(value) {
  if (!value) {
    return {};
  }
  if (typeof value === "string") {
    return safeJsonParse(value, {});
  }
  return value;
}

function sanitizeUpstream(upstream) {
  if (!upstream) {
    return upstream;
  }
  const { api_key, ...rest } = upstream;
  return {
    ...rest,
    api_key_masked: maskSecret(api_key),
  };
}

async function handleAdminApi(req, res, app, url) {
  if (!requireAdmin(req, app.config)) {
    sendJson(res, 401, { error: "admin_auth_required" });
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/admin/state") {
    sendJson(res, 200, {
      app_name: app.config.appName,
      upstreams: app.store.listUpstreams().map(sanitizeUpstream),
      client_keys: app.store.listClientKeys(),
      routing_rules: app.store.listRoutingRules(),
    });
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/admin/upstreams") {
    const body = await readJsonBody(req);
    const upstream = app.store.createUpstream({
      name: body.name,
      protocol: body.protocol,
      base_url: body.base_url,
      api_key: body.api_key,
      models: normalizeModels(body.models),
      extra_headers: normalizeHeaders(body.extra_headers),
      enabled: body.enabled !== false,
    });
    sendJson(res, 201, sanitizeUpstream(upstream));
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/admin/client-keys") {
    const body = await readJsonBody(req);
    const created = app.store.createClientKey({
      name: body.name,
      default_upstream_id: body.default_upstream_id,
      enabled: body.enabled !== false,
      secret: body.secret || undefined,
    });
    sendJson(res, 201, created);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/admin/routes") {
    const body = await readJsonBody(req);
    const route = app.store.createRoutingRule(body);
    sendJson(res, 201, route);
    return;
  }

  const upstreamMatch = url.pathname.match(/^\/api\/admin\/upstreams\/(\d+)$/);
  if (req.method === "PATCH" && upstreamMatch) {
    const body = await readJsonBody(req);
    const upstream = app.store.updateUpstream(upstreamMatch[1], {
      ...body,
      models: body.models == null ? undefined : normalizeModels(body.models),
      extra_headers:
        body.extra_headers == null
          ? undefined
          : normalizeHeaders(body.extra_headers),
    });
    if (!upstream) {
      sendJson(res, 404, { error: "upstream_not_found" });
      return;
    }
    sendJson(res, 200, sanitizeUpstream(upstream));
    return;
  }

  const clientKeyMatch = url.pathname.match(/^\/api\/admin\/client-keys\/(\d+)$/);
  if (req.method === "PATCH" && clientKeyMatch) {
    const body = await readJsonBody(req);
    const clientKey = app.store.updateClientKey(clientKeyMatch[1], body);
    if (!clientKey) {
      sendJson(res, 404, { error: "client_key_not_found" });
      return;
    }
    sendJson(res, 200, clientKey);
    return;
  }

  sendJson(res, 404, { error: "admin_route_not_found" });
}

async function handleStatsApi(req, res, app, url) {
  if (!app.config.publicStats && !requireAdmin(req, app.config)) {
    sendJson(res, 401, { error: "admin_auth_required" });
    return;
  }

  const filters = getStatsFilters(url);

  if (url.pathname === "/api/stats/summary") {
    sendJson(res, 200, app.store.getStatsSummary(filters));
    return;
  }

  if (url.pathname === "/api/stats/by-model") {
    sendJson(res, 200, app.store.getStatsByModel(filters));
    return;
  }

  if (url.pathname === "/api/stats/by-client") {
    sendJson(res, 200, app.store.getStatsByClient(filters));
    return;
  }

  if (url.pathname === "/api/stats/by-upstream") {
    sendJson(res, 200, app.store.getStatsByUpstream(filters));
    return;
  }

  if (url.pathname === "/api/stats/timeline") {
    sendJson(res, 200, app.store.getStatsTimeline(filters));
    return;
  }

  if (url.pathname === "/api/stats/events") {
    sendJson(res, 200, app.store.getRecentUsageEvents(filters));
    return;
  }

  sendJson(res, 404, { error: "stats_route_not_found" });
}

function buildModelResponse(protocol, models, origin) {
  if (protocol === "anthropic_compat") {
    return {
      data: models.map((model) => ({
        id: model.id,
        type: "model",
        display_name: model.id,
        created_at: "2025-01-01T00:00:00Z",
      })),
      first_id: models[0]?.id || null,
      last_id: models.at(-1)?.id || null,
      has_more: false,
    };
  }

  return {
    object: "list",
    data: models.map((model) => ({
      id: model.id,
      object: "model",
      created: 1704067200,
      owned_by: origin,
    })),
  };
}

function buildUpstreamHeaders(req, upstream, protocol, config) {
  const headers = new Headers();
  const skip = new Set([
    "host",
    "content-length",
    "authorization",
    "x-api-key",
    "x-admin-token",
    "connection",
  ]);

  for (const [name, value] of Object.entries(req.headers)) {
    if (!value || skip.has(name)) {
      continue;
    }
    headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }

  for (const [name, value] of Object.entries(upstream.extra_headers || {})) {
    headers.set(name, String(value));
  }

  if (protocol === "anthropic_compat") {
    headers.set("x-api-key", upstream.api_key);
    headers.set(
      "anthropic-version",
      headers.get("anthropic-version") || config.defaultAnthropicVersion,
    );
  } else {
    headers.set("authorization", `Bearer ${upstream.api_key}`);
  }

  headers.set("content-type", "application/json");
  return headers;
}

function writeProxyHeaders(res, upstreamResponse) {
  const hopByHop = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-length",
  ]);

  for (const [name, value] of upstreamResponse.headers.entries()) {
    if (!hopByHop.has(name.toLowerCase())) {
      res.setHeader(name, value);
    }
  }
}

async function proxyJsonRequest(req, res, app, protocol, endpoint, requestBody) {
  const clientSecret = extractClientToken(req);
  if (!clientSecret) {
    sendJson(res, 401, { error: "client_key_required" });
    return;
  }

  const clientKey = app.store.getClientKeyByToken(clientSecret);
  if (!clientKey) {
    sendJson(res, 401, { error: "invalid_client_key" });
    return;
  }

  const requestedModel = requestBody.model || null;
  let target;
  try {
    target = resolveUpstream(app.store, clientKey, protocol, requestedModel);
  } catch (error) {
    sendJson(res, 404, { error: error.message, model: requestedModel });
    return;
  }

  const outgoingBody = structuredClone(requestBody);
  if (target.routedModel) {
    outgoingBody.model = target.routedModel;
  }

  if (
    protocol === "openai_compat" &&
    endpoint === "/v1/chat/completions" &&
    outgoingBody.stream === true
  ) {
    outgoingBody.stream_options = {
      ...(outgoingBody.stream_options || {}),
      include_usage: true,
    };
  }

  const targetUrl = joinUrl(target.upstream.base_url, endpoint);
  const headers = buildUpstreamHeaders(req, target.upstream, protocol, app.config);
  const startedAt = Date.now();

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: JSON.stringify(outgoingBody),
    });
  } catch (error) {
    app.store.recordUsageEvent({
      protocol,
      method: req.method,
      endpoint,
      client_key_id: clientKey.id,
      upstream_id: target.upstream.id,
      requested_model: requestedModel,
      upstream_model: target.routedModel,
      status_code: 502,
      latency_ms: Date.now() - startedAt,
      is_stream: Boolean(outgoingBody.stream),
      usage_source: "none",
      error_message: error.message,
    });
    sendJson(res, 502, { error: "upstream_fetch_failed", detail: error.message });
    return;
  }

  withCors(res);
  writeProxyHeaders(res, upstreamResponse);
  res.statusCode = upstreamResponse.status;

  let rawResponse = "";
  if (upstreamResponse.body) {
    const reader = Readable.fromWeb(upstreamResponse.body);
    for await (const chunk of reader) {
      const chunkString = chunk.toString("utf8");
      rawResponse += chunkString;
      res.write(chunk);
    }
  }
  res.end();

  const usageResult = deriveUsage({
    protocol,
    endpoint,
    requestBody: outgoingBody,
    responseStatus: upstreamResponse.status,
    rawResponse,
    isStream: Boolean(outgoingBody.stream),
  });

  app.store.recordUsageEvent({
    created_at: nowSeconds(),
    client_key_id: clientKey.id,
    upstream_id: target.upstream.id,
    protocol,
    method: req.method,
    endpoint,
    requested_model: requestedModel,
    upstream_model: target.routedModel,
    response_model: usageResult.responseModel,
    status_code: upstreamResponse.status,
    latency_ms: Date.now() - startedAt,
    is_stream: Boolean(outgoingBody.stream),
    usage_source: usageResult.usageSource,
    prompt_tokens: usageResult.usage?.prompt_tokens || 0,
    completion_tokens: usageResult.usage?.completion_tokens || 0,
    total_tokens: usageResult.usage?.total_tokens || 0,
    cache_creation_tokens: usageResult.usage?.cache_creation_tokens || 0,
    cache_read_tokens: usageResult.usage?.cache_read_tokens || 0,
    reasoning_tokens: usageResult.usage?.reasoning_tokens || 0,
    request_id: req.headers["x-request-id"] || null,
    upstream_request_id: usageResult.responseId,
    error_message: usageResult.errorMessage,
    raw_usage_json: usageResult.usage,
  });
}

export async function handleRequest(req, res, app) {
  withCors(res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, getRequestOrigin(req));

  if (
    req.method === "GET" &&
    (url.pathname === "/" || url.pathname === "/index.html")
  ) {
    await serveWebAsset(res, "index.html", "text/html; charset=utf-8");
    return;
  }

  if (req.method === "GET" && url.pathname === "/app.js") {
    await serveWebAsset(res, "app.js", "application/javascript; charset=utf-8");
    return;
  }

  if (req.method === "GET" && url.pathname === "/demo.html") {
    await serveWebAsset(res, "demo.html", "text/html; charset=utf-8");
    return;
  }

  if (req.method === "GET" && url.pathname === "/demo.js") {
    await serveWebAsset(res, "demo.js", "application/javascript; charset=utf-8");
    return;
  }

  if (req.method === "GET" && url.pathname === "/styles.css") {
    await serveWebAsset(res, "styles.css", "text/css; charset=utf-8");
    return;
  }

  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      app_name: app.config.appName,
      generated_admin_token: app.config.generatedAdminToken,
    });
    return;
  }

  if (url.pathname.startsWith("/api/admin/")) {
    await handleAdminApi(req, res, app, url);
    return;
  }

  if (url.pathname.startsWith("/api/stats/")) {
    await handleStatsApi(req, res, app, url);
    return;
  }

  if (req.method === "GET" && url.pathname === "/v1/models") {
    const clientSecret = extractClientToken(req);
    if (!clientSecret) {
      sendJson(res, 401, { error: "client_key_required" });
      return;
    }
    const clientKey = app.store.getClientKeyByToken(clientSecret);
    if (!clientKey) {
      sendJson(res, 401, { error: "invalid_client_key" });
      return;
    }
    const protocol = detectProtocol(req, url);
    const models = listAdvertisedModels(app.store, clientKey, protocol);
    sendJson(res, 200, buildModelResponse(protocol, models, app.config.appName));
    return;
  }

  if (
    req.method === "POST" &&
    ["/v1/chat/completions", "/v1/responses", "/v1/messages"].includes(
      url.pathname,
    )
  ) {
    const protocol =
      url.pathname === "/v1/messages" ? "anthropic_compat" : "openai_compat";
    let requestBody;
    try {
      requestBody = await readJsonBody(req);
    } catch (error) {
      sendJson(res, 400, { error: "invalid_json_body", detail: error.message });
      return;
    }
    await proxyJsonRequest(req, res, app, protocol, url.pathname, requestBody);
    return;
  }

  sendText(res, 404, "Not Found");
}
