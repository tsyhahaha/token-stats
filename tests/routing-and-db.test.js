import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { Store } from "../src/db.js";
import { listAdvertisedModels, resolveUpstream } from "../src/routing.js";

function freshStore(name) {
  const dbPath = resolve(process.cwd(), "data", `${name}.sqlite`);
  rmSync(dbPath, { force: true });
  return new Store(dbPath);
}

test("routing resolves wildcard model rules", () => {
  const store = freshStore("routing-test");
  const upstream = store.createUpstream({
    name: "Relay",
    protocol: "openai_compat",
    base_url: "https://relay.example.com",
    api_key: "secret",
    models: ["claude-sonnet-4-20250514", "claude-opus-4-20250514"],
    extra_headers: {},
    enabled: true,
  });
  const { clientKey } = store.createClientKey({
    name: "opencode",
    default_upstream_id: null,
  });
  store.createRoutingRule({
    client_key_id: clientKey.id,
    protocol: "openai_compat",
    model_pattern: "claude-*",
    upstream_id: upstream.id,
    priority: 10,
  });

  const resolved = resolveUpstream(
    store,
    clientKey,
    "openai_compat",
    "claude-sonnet-4-20250514",
  );
  assert.equal(resolved.upstream.id, upstream.id);

  const models = listAdvertisedModels(store, clientKey, "openai_compat");
  assert.equal(models.length, 2);
});

test("stats summary aggregates usage events", () => {
  const store = freshStore("stats-test");
  const upstream = store.createUpstream({
    name: "MiniMax",
    protocol: "openai_compat",
    base_url: "https://api.minimaxi.com",
    api_key: "secret",
    models: ["MiniMax-M2.5"],
    extra_headers: {},
    enabled: true,
  });
  const { clientKey } = store.createClientKey({
    name: "scripts",
    default_upstream_id: upstream.id,
  });

  store.recordUsageEvent({
    protocol: "openai_compat",
    method: "POST",
    endpoint: "/v1/chat/completions",
    client_key_id: clientKey.id,
    upstream_id: upstream.id,
    requested_model: "MiniMax-M2.5",
    response_model: "MiniMax-M2.5",
    status_code: 200,
    usage_source: "upstream",
    prompt_tokens: 100,
    completion_tokens: 60,
    total_tokens: 160,
  });

  const summary = store.getStatsSummary({});
  assert.equal(summary.request_count, 1);
  assert.equal(summary.total_tokens, 160);
  assert.equal(summary.actual_total_tokens, 160);
});
