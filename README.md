# Token Stats

`Token Stats` is a private LLM gateway that sits in front of your official APIs and relay platforms, proxies requests, and stores unified token usage data in SQLite.

This first implementation is designed for:

- Official `OpenAI / Codex` style APIs
- Official `MiniMax` via OpenAI-compatible or Anthropic-compatible endpoints
- Relay providers that expose a single key plus a custom base URL
- A private dashboard plus structured stats APIs for your own profile and automation

## What It Supports Today

- `OpenAI-compatible`
  - `GET /v1/models`
  - `POST /v1/chat/completions`
  - `POST /v1/responses`
- `Anthropic-compatible`
  - `GET /v1/models` when `anthropic-version` is present
  - `POST /v1/messages`
- Token usage tracking
  - Prefer upstream `usage`
  - Fall back to local estimation when upstream usage is missing
- Admin APIs
  - Create/list upstreams
  - Create/list client keys
  - Create/list routing rules
- Stats APIs
  - Summary
  - By model
  - By client key
  - By upstream
  - Timeline
  - Recent events
- Embedded dashboard at `/`

## Project Layout

- [`src/server.js`](/Users/siyuantao/repos/token-stats/src/server.js): HTTP entrypoint
- [`src/handlers.js`](/Users/siyuantao/repos/token-stats/src/handlers.js): route handlers and proxy logic
- [`src/db.js`](/Users/siyuantao/repos/token-stats/src/db.js): SQLite schema and queries
- [`src/usage.js`](/Users/siyuantao/repos/token-stats/src/usage.js): usage extraction and estimation
- [`web/index.html`](/Users/siyuantao/repos/token-stats/web/index.html): dashboard UI

## Quick Start

1. Copy env config:

```bash
cp .env.example .env
```

2. Edit `.env` and set at least:

```bash
TS_ADMIN_TOKEN=replace-with-a-long-random-string
```

3. Start the server:

```bash
npm run dev
```

4. Open `http://localhost:3000`, paste the same admin token into the dashboard login box.

If you just want to preview the UI first, open:

```text
http://localhost:3000/demo.html
```

That page is fully backed by mock data and does not require any upstream config.

## Admin API

All admin endpoints require:

```http
x-admin-token: <TS_ADMIN_TOKEN>
```

### 1. Create an upstream

OpenAI-compatible upstream example:

```bash
curl -X POST http://localhost:3000/api/admin/upstreams \
  -H "content-type: application/json" \
  -H "x-admin-token: $TS_ADMIN_TOKEN" \
  -d '{
    "name": "MiniMax OpenAI",
    "protocol": "openai_compat",
    "base_url": "https://api.minimaxi.com",
    "api_key": "'"$MINIMAX_API_KEY"'",
    "models": ["MiniMax-M2.5", "MiniMax-M1-80k", "MiniMax-Text-01"]
  }'
```

Anthropic-compatible upstream example:

```bash
curl -X POST http://localhost:3000/api/admin/upstreams \
  -H "content-type: application/json" \
  -H "x-admin-token: $TS_ADMIN_TOKEN" \
  -d '{
    "name": "MiniMax Anthropic",
    "protocol": "anthropic_compat",
    "base_url": "https://api.minimaxi.com/anthropic",
    "api_key": "'"$MINIMAX_API_KEY"'",
    "models": ["MiniMax-Text-01"]
  }'
```

Relay platform example:

```bash
curl -X POST http://localhost:3000/api/admin/upstreams \
  -H "content-type: application/json" \
  -H "x-admin-token: $TS_ADMIN_TOKEN" \
  -d '{
    "name": "My Relay",
    "protocol": "openai_compat",
    "base_url": "https://relay.example.com",
    "api_key": "'"$RELAY_API_KEY"'",
    "models": ["claude-sonnet-4-20250514", "claude-opus-4-20250514"]
  }'
```

Notes:

- `base_url` should be the upstream root prefix used before the request path.
- For OpenAI-compatible services, prefer roots like `https://api.openai.com` or `https://api.minimaxi.com`.
- For Anthropic-compatible MiniMax, use `https://api.minimaxi.com/anthropic`.
- The gateway serves `/v1/models` from its own configured model catalog, which is useful for providers that do not expose a stable models-list endpoint.

### 2. Create a client key

```bash
curl -X POST http://localhost:3000/api/admin/client-keys \
  -H "content-type: application/json" \
  -H "x-admin-token: $TS_ADMIN_TOKEN" \
  -d '{
    "name": "opencode",
    "default_upstream_id": 1
  }'
```

The response returns the generated secret once. Save it in your agent config.

### 3. Add a routing rule

Use routing rules when one local client key should fan out to different upstreams based on model name.

```bash
curl -X POST http://localhost:3000/api/admin/routes \
  -H "content-type: application/json" \
  -H "x-admin-token: $TS_ADMIN_TOKEN" \
  -d '{
    "client_key_id": 1,
    "protocol": "openai_compat",
    "model_pattern": "claude-*",
    "upstream_id": 2,
    "priority": 10
  }'
```

## Gateway Usage

### OpenAI-compatible request

```bash
curl http://localhost:3000/v1/chat/completions \
  -H "authorization: Bearer $LOCAL_CLIENT_KEY" \
  -H "content-type: application/json" \
  -d '{
    "model": "MiniMax-M2.5",
    "messages": [
      {"role": "user", "content": "Write a one-paragraph hello world in Rust."}
    ]
  }'
```

### Anthropic-compatible request

```bash
curl http://localhost:3000/v1/messages \
  -H "x-api-key: $LOCAL_CLIENT_KEY" \
  -H "anthropic-version: 2023-06-01" \
  -H "content-type: application/json" \
  -d '{
    "model": "claude-sonnet-4-20250514",
    "max_tokens": 256,
    "messages": [
      {"role": "user", "content": "Summarize quicksort in 5 bullet points."}
    ]
  }'
```

## Stats API

These endpoints also require `x-admin-token` unless `TS_PUBLIC_STATS=true`.

```bash
curl "http://localhost:3000/api/stats/summary?from=1719782400&to=1722384399" \
  -H "x-admin-token: $TS_ADMIN_TOKEN"
```

Available endpoints:

- `GET /api/stats/summary`
- `GET /api/stats/by-model`
- `GET /api/stats/by-client`
- `GET /api/stats/by-upstream`
- `GET /api/stats/timeline?bucket=day|hour`
- `GET /api/stats/events?limit=50`

Common filters:

- `from`
- `to`
- `client_key_id`
- `upstream_id`
- `protocol`
- `model`

## Notes on Accuracy

The system tracks usage in two modes:

- `upstream`: exact numbers returned by the provider
- `estimated`: fallback when the provider or stream does not return usage

Your profile and downstream analytics can distinguish them via `usage_source`.

## Validation

Run the built-in tests:

```bash
npm test
```

## Current Gaps

This first version intentionally does not yet include:

- Cross-protocol request conversion between OpenAI and Anthropic
- A full CRUD dashboard for upstream and key management
- Postgres/MySQL support
- Quota billing, recharge, or multi-tenant accounts
- Full endpoint coverage for every SDK or agent

Those can be layered on top of the current schema and proxy core.
