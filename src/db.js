import { DatabaseSync } from "node:sqlite";
import { createToken, hashSecret, nowSeconds, safeJsonParse } from "./utils.js";

const schema = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS upstreams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai_compat', 'anthropic_compat')),
  base_url TEXT NOT NULL,
  api_key TEXT NOT NULL,
  model_catalog_json TEXT NOT NULL DEFAULT '[]',
  extra_headers_json TEXT NOT NULL DEFAULT '{}',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS client_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  default_upstream_id INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (default_upstream_id) REFERENCES upstreams(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS routing_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_key_id INTEGER NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('openai_compat', 'anthropic_compat')),
  model_pattern TEXT NOT NULL,
  upstream_id INTEGER NOT NULL,
  upstream_model TEXT,
  priority INTEGER NOT NULL DEFAULT 100,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (client_key_id) REFERENCES client_keys(id) ON DELETE CASCADE,
  FOREIGN KEY (upstream_id) REFERENCES upstreams(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  client_key_id INTEGER,
  upstream_id INTEGER,
  protocol TEXT NOT NULL,
  method TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  requested_model TEXT,
  upstream_model TEXT,
  response_model TEXT,
  status_code INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  is_stream INTEGER NOT NULL DEFAULT 0,
  usage_source TEXT NOT NULL DEFAULT 'none',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  request_id TEXT,
  upstream_request_id TEXT,
  error_message TEXT,
  raw_usage_json TEXT,
  FOREIGN KEY (client_key_id) REFERENCES client_keys(id) ON DELETE SET NULL,
  FOREIGN KEY (upstream_id) REFERENCES upstreams(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_usage_events_created_at ON usage_events(created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_model ON usage_events(requested_model, response_model);
CREATE INDEX IF NOT EXISTS idx_usage_events_client ON usage_events(client_key_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_events_upstream ON usage_events(upstream_id, created_at);
CREATE INDEX IF NOT EXISTS idx_routing_rules_client_protocol ON routing_rules(client_key_id, protocol, priority);
`;

function parseJsonField(value, fallback) {
  return safeJsonParse(value, fallback);
}

function serializeJson(value, fallback) {
  return JSON.stringify(value ?? fallback);
}

export class Store {
  constructor(dbPath) {
    this.db = new DatabaseSync(dbPath);
    this.db.exec(schema);
  }

  getUpstreamById(id) {
    const row = this.db
      .prepare("SELECT * FROM upstreams WHERE id = ?")
      .get(Number(id));
    return row ? this.#hydrateUpstream(row) : null;
  }

  listUpstreams() {
    return this.db
      .prepare("SELECT * FROM upstreams ORDER BY id DESC")
      .all()
      .map((row) => this.#hydrateUpstream(row));
  }

  createUpstream(data) {
    const ts = nowSeconds();
    const result = this.db
      .prepare(
        `INSERT INTO upstreams
         (name, protocol, base_url, api_key, model_catalog_json, extra_headers_json, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        data.name,
        data.protocol,
        data.base_url,
        data.api_key,
        serializeJson(data.models, []),
        serializeJson(data.extra_headers, {}),
        data.enabled ? 1 : 0,
        ts,
        ts,
      );
    return this.getUpstreamById(result.lastInsertRowid);
  }

  updateUpstream(id, data) {
    const current = this.getUpstreamById(id);
    if (!current) {
      return null;
    }
    const next = {
      ...current,
      ...data,
      models: data.models ?? current.models,
      extra_headers: data.extra_headers ?? current.extra_headers,
      updated_at: nowSeconds(),
    };
    this.db
      .prepare(
        `UPDATE upstreams
         SET name = ?, protocol = ?, base_url = ?, api_key = ?, model_catalog_json = ?, extra_headers_json = ?, enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name,
        next.protocol,
        next.base_url,
        next.api_key,
        serializeJson(next.models, []),
        serializeJson(next.extra_headers, {}),
        next.enabled ? 1 : 0,
        next.updated_at,
        Number(id),
      );
    return this.getUpstreamById(id);
  }

  getClientKeyByToken(secret) {
    const hash = hashSecret(secret);
    const row = this.db
      .prepare("SELECT * FROM client_keys WHERE key_hash = ?")
      .get(hash);
    return row ? this.#hydrateClientKey(row) : null;
  }

  getClientKeyById(id) {
    const row = this.db
      .prepare("SELECT * FROM client_keys WHERE id = ?")
      .get(Number(id));
    return row ? this.#hydrateClientKey(row) : null;
  }

  listClientKeys() {
    return this.db
      .prepare("SELECT * FROM client_keys ORDER BY id DESC")
      .all()
      .map((row) => this.#hydrateClientKey(row));
  }

  createClientKey(data) {
    const secret = data.secret || createToken();
    const ts = nowSeconds();
    const result = this.db
      .prepare(
        `INSERT INTO client_keys
         (name, key_hash, key_prefix, default_upstream_id, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        data.name,
        hashSecret(secret),
        `${secret.slice(0, 10)}...`,
        data.default_upstream_id ? Number(data.default_upstream_id) : null,
        data.enabled === false ? 0 : 1,
        ts,
        ts,
      );

    return {
      clientKey: this.getClientKeyById(result.lastInsertRowid),
      secret,
    };
  }

  updateClientKey(id, data) {
    const current = this.getClientKeyById(id);
    if (!current) {
      return null;
    }
    const next = {
      ...current,
      ...data,
      updated_at: nowSeconds(),
    };
    this.db
      .prepare(
        `UPDATE client_keys
         SET name = ?, default_upstream_id = ?, enabled = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name,
        next.default_upstream_id ? Number(next.default_upstream_id) : null,
        next.enabled ? 1 : 0,
        next.updated_at,
        Number(id),
      );
    return this.getClientKeyById(id);
  }

  listRoutingRules() {
    return this.db
      .prepare("SELECT * FROM routing_rules ORDER BY priority ASC, id DESC")
      .all();
  }

  listRoutingRulesForClientKey(clientKeyId, protocol) {
    return this.db
      .prepare(
        `SELECT * FROM routing_rules
         WHERE client_key_id = ? AND protocol = ?
         ORDER BY priority ASC, LENGTH(model_pattern) DESC, id DESC`,
      )
      .all(Number(clientKeyId), protocol);
  }

  createRoutingRule(data) {
    const ts = nowSeconds();
    const result = this.db
      .prepare(
        `INSERT INTO routing_rules
         (client_key_id, protocol, model_pattern, upstream_id, upstream_model, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        Number(data.client_key_id),
        data.protocol,
        data.model_pattern,
        Number(data.upstream_id),
        data.upstream_model || null,
        data.priority == null ? 100 : Number(data.priority),
        ts,
        ts,
      );

    return this.db
      .prepare("SELECT * FROM routing_rules WHERE id = ?")
      .get(result.lastInsertRowid);
  }

  recordUsageEvent(event) {
    this.db
      .prepare(
        `INSERT INTO usage_events
         (
           created_at, client_key_id, upstream_id, protocol, method, endpoint,
           requested_model, upstream_model, response_model, status_code,
           latency_ms, is_stream, usage_source, prompt_tokens, completion_tokens,
           total_tokens, cache_creation_tokens, cache_read_tokens, reasoning_tokens,
           request_id, upstream_request_id, error_message, raw_usage_json
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        event.created_at ?? nowSeconds(),
        event.client_key_id ?? null,
        event.upstream_id ?? null,
        event.protocol,
        event.method,
        event.endpoint,
        event.requested_model ?? null,
        event.upstream_model ?? null,
        event.response_model ?? null,
        event.status_code ?? 0,
        event.latency_ms ?? 0,
        event.is_stream ? 1 : 0,
        event.usage_source || "none",
        event.prompt_tokens ?? 0,
        event.completion_tokens ?? 0,
        event.total_tokens ?? 0,
        event.cache_creation_tokens ?? 0,
        event.cache_read_tokens ?? 0,
        event.reasoning_tokens ?? 0,
        event.request_id ?? null,
        event.upstream_request_id ?? null,
        event.error_message ?? null,
        event.raw_usage_json ? JSON.stringify(event.raw_usage_json) : null,
      );
  }

  getStatsSummary(filters = {}) {
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          COUNT(*) AS request_count,
          COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
          COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(CASE WHEN usage_source = 'upstream' THEN total_tokens ELSE 0 END), 0) AS actual_total_tokens,
          COALESCE(SUM(CASE WHEN usage_source != 'upstream' THEN total_tokens ELSE 0 END), 0) AS estimated_total_tokens,
          COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
        FROM usage_events
        ${whereSql}
        `,
      )
      .get(...params);
  }

  getStatsByModel(filters = {}) {
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          COALESCE(NULLIF(response_model, ''), NULLIF(upstream_model, ''), requested_model, '(unknown)') AS model,
          COUNT(*) AS request_count,
          COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
          COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(CASE WHEN usage_source = 'upstream' THEN total_tokens ELSE 0 END), 0) AS actual_total_tokens
        FROM usage_events
        ${whereSql}
        GROUP BY model
        ORDER BY total_tokens DESC, request_count DESC
        LIMIT ?
        `,
      )
      .all(...params, Number(filters.limit || 20));
  }

  getStatsByClient(filters = {}) {
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          COALESCE(client_keys.name, '(unknown)') AS client_name,
          usage_events.client_key_id,
          COUNT(*) AS request_count,
          COALESCE(SUM(total_tokens), 0) AS total_tokens
        FROM usage_events
        LEFT JOIN client_keys ON client_keys.id = usage_events.client_key_id
        ${whereSql}
        GROUP BY usage_events.client_key_id, client_name
        ORDER BY total_tokens DESC, request_count DESC
        LIMIT ?
        `,
      )
      .all(...params, Number(filters.limit || 20));
  }

  getStatsByUpstream(filters = {}) {
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          COALESCE(upstreams.name, '(unknown)') AS upstream_name,
          usage_events.upstream_id,
          COUNT(*) AS request_count,
          COALESCE(SUM(total_tokens), 0) AS total_tokens
        FROM usage_events
        LEFT JOIN upstreams ON upstreams.id = usage_events.upstream_id
        ${whereSql}
        GROUP BY usage_events.upstream_id, upstream_name
        ORDER BY total_tokens DESC, request_count DESC
        LIMIT ?
        `,
      )
      .all(...params, Number(filters.limit || 20));
  }

  getStatsTimeline(filters = {}) {
    const bucket = filters.bucket === "hour" ? "%Y-%m-%d %H:00:00" : "%Y-%m-%d";
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          strftime('${bucket}', created_at, 'unixepoch') AS bucket,
          COUNT(*) AS request_count,
          COALESCE(SUM(total_tokens), 0) AS total_tokens,
          COALESCE(SUM(CASE WHEN usage_source = 'upstream' THEN total_tokens ELSE 0 END), 0) AS actual_total_tokens,
          COALESCE(SUM(CASE WHEN usage_source != 'upstream' THEN total_tokens ELSE 0 END), 0) AS estimated_total_tokens
        FROM usage_events
        ${whereSql}
        GROUP BY bucket
        ORDER BY bucket ASC
        `,
      )
      .all(...params);
  }

  getRecentUsageEvents(filters = {}) {
    const { whereSql, params } = this.#buildUsageFilters(filters);
    return this.db
      .prepare(
        `
        SELECT
          usage_events.*,
          client_keys.name AS client_name,
          upstreams.name AS upstream_name
        FROM usage_events
        LEFT JOIN client_keys ON client_keys.id = usage_events.client_key_id
        LEFT JOIN upstreams ON upstreams.id = usage_events.upstream_id
        ${whereSql}
        ORDER BY usage_events.created_at DESC, usage_events.id DESC
        LIMIT ?
        `,
      )
      .all(...params, Number(filters.limit || 50));
  }

  #buildUsageFilters(filters = {}) {
    const clauses = [];
    const params = [];

    if (filters.from) {
      clauses.push("usage_events.created_at >= ?");
      params.push(Number(filters.from));
    }

    if (filters.to) {
      clauses.push("usage_events.created_at <= ?");
      params.push(Number(filters.to));
    }

    if (filters.client_key_id) {
      clauses.push("usage_events.client_key_id = ?");
      params.push(Number(filters.client_key_id));
    }

    if (filters.upstream_id) {
      clauses.push("usage_events.upstream_id = ?");
      params.push(Number(filters.upstream_id));
    }

    if (filters.model) {
      clauses.push(
        "COALESCE(NULLIF(usage_events.response_model, ''), NULLIF(usage_events.upstream_model, ''), usage_events.requested_model, '') LIKE ?",
      );
      params.push(String(filters.model).replace(/\*/g, "%"));
    }

    if (filters.protocol) {
      clauses.push("usage_events.protocol = ?");
      params.push(filters.protocol);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return { whereSql, params };
  }

  #hydrateUpstream(row) {
    return {
      ...row,
      enabled: Boolean(row.enabled),
      models: parseJsonField(row.model_catalog_json, []),
      extra_headers: parseJsonField(row.extra_headers_json, {}),
    };
  }

  #hydrateClientKey(row) {
    return {
      ...row,
      enabled: Boolean(row.enabled),
    };
  }
}
