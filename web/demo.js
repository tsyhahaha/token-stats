const summaryGrid = document.querySelector("#summary-grid");
const timelineHost = document.querySelector("#timeline");
const timelineTotal = document.querySelector("#timeline-total");
const modelsHost = document.querySelector("#models");
const clientsHost = document.querySelector("#clients");
const upstreamsHost = document.querySelector("#upstreams");
const eventsHost = document.querySelector("#events");
const fromInput = document.querySelector("#from");
const toInput = document.querySelector("#to");
const bucketInput = document.querySelector("#bucket");
const refreshButton = document.querySelector("#refresh");

function formatNumber(value) {
  return new Intl.NumberFormat().format(Number(value || 0));
}

function formatDate(value) {
  return new Date(value * 1000).toLocaleString();
}

function isoDate(offsetDays = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function renderSummary(summary) {
  const cards = [
    ["Requests", summary.request_count],
    ["Prompt Tokens", summary.prompt_tokens],
    ["Completion Tokens", summary.completion_tokens],
    ["Total Tokens", summary.total_tokens],
    ["Actual Tokens", summary.actual_total_tokens],
    ["Estimated Tokens", summary.estimated_total_tokens],
    ["Avg Latency (ms)", Math.round(summary.avg_latency_ms || 0)],
  ];

  summaryGrid.innerHTML = cards
    .map(
      ([label, value]) => `
        <article class="card metric">
          <span>${label}</span>
          <strong>${formatNumber(value)}</strong>
        </article>
      `,
    )
    .join("");
}

function renderTimeline(items) {
  const maxValue = Math.max(...items.map((item) => Number(item.total_tokens || 0)), 1);
  timelineTotal.textContent = `${formatNumber(
    items.reduce((acc, item) => acc + Number(item.total_tokens || 0), 0),
  )} total`;
  timelineHost.innerHTML = items
    .map(
      (item) => `
        <div class="bar-row">
          <span>${item.bucket}</span>
          <div class="bar-track">
            <div class="bar-fill" style="width: ${(Number(item.total_tokens || 0) / maxValue) * 100}%"></div>
          </div>
          <strong>${formatNumber(item.total_tokens)}</strong>
        </div>
      `,
    )
    .join("");
}

function renderTable(host, columns, rows) {
  const header = columns.map((column) => `<th>${column.label}</th>`).join("");
  const body = rows
    .map(
      (row) => `
      <tr>
        ${columns
          .map((column) => `<td>${column.render ? column.render(row) : row[column.key] ?? ""}</td>`)
          .join("")}
      </tr>
    `,
    )
    .join("");

  host.innerHTML = `
    <table>
      <thead><tr>${header}</tr></thead>
      <tbody>${body || `<tr><td colspan="${columns.length}">No data</td></tr>`}</tbody>
    </table>
  `;
}

function buildMockPayload() {
  const now = Math.floor(Date.now() / 1000);
  const timeline = [
    { bucket: "2026-03-24", total_tokens: 48120, actual_total_tokens: 46200, estimated_total_tokens: 1920, request_count: 84 },
    { bucket: "2026-03-25", total_tokens: 67240, actual_total_tokens: 65010, estimated_total_tokens: 2230, request_count: 121 },
    { bucket: "2026-03-26", total_tokens: 91520, actual_total_tokens: 89310, estimated_total_tokens: 2210, request_count: 168 },
    { bucket: "2026-03-27", total_tokens: 82410, actual_total_tokens: 80900, estimated_total_tokens: 1510, request_count: 142 },
    { bucket: "2026-03-28", total_tokens: 110540, actual_total_tokens: 108830, estimated_total_tokens: 1710, request_count: 191 },
    { bucket: "2026-03-29", total_tokens: 124890, actual_total_tokens: 121760, estimated_total_tokens: 3130, request_count: 223 },
    { bucket: "2026-03-30", total_tokens: 103420, actual_total_tokens: 100990, estimated_total_tokens: 2430, request_count: 176 },
  ];

  return {
    summary: {
      request_count: 1105,
      prompt_tokens: 321480,
      completion_tokens: 306660,
      total_tokens: 628140,
      actual_total_tokens: 612000,
      estimated_total_tokens: 16140,
      avg_latency_ms: 1420,
    },
    timeline,
    models: [
      { model: "claude-sonnet-4-20250514", request_count: 422, total_tokens: 233100 },
      { model: "MiniMax-M2.5", request_count: 286, total_tokens: 174440 },
      { model: "gpt-5-codex", request_count: 177, total_tokens: 108530 },
      { model: "claude-opus-4-20250514", request_count: 95, total_tokens: 71320 },
      { model: "gpt-4.1", request_count: 67, total_tokens: 40750 },
    ],
    clients: [
      { client_name: "opencode", request_count: 471, total_tokens: 278320 },
      { client_name: "claude-code", request_count: 289, total_tokens: 182110 },
      { client_name: "scripts", request_count: 203, total_tokens: 101590 },
      { client_name: "web", request_count: 142, total_tokens: 66120 },
    ],
    upstreams: [
      { upstream_name: "MiniMax Official", request_count: 333, total_tokens: 192440 },
      { upstream_name: "Relay Claude Pool", request_count: 517, total_tokens: 304420 },
      { upstream_name: "OpenAI Official", request_count: 255, total_tokens: 131280 },
    ],
    events: [
      {
        created_at: now - 90,
        client_name: "opencode",
        upstream_name: "Relay Claude Pool",
        requested_model: "claude-sonnet-4-20250514",
        response_model: "claude-sonnet-4-20250514",
        upstream_model: "claude-sonnet-4-20250514",
        status_code: 200,
        total_tokens: 1842,
        usage_source: "upstream",
      },
      {
        created_at: now - 320,
        client_name: "scripts",
        upstream_name: "MiniMax Official",
        requested_model: "MiniMax-M2.5",
        response_model: "MiniMax-M2.5",
        upstream_model: "MiniMax-M2.5",
        status_code: 200,
        total_tokens: 926,
        usage_source: "upstream",
      },
      {
        created_at: now - 600,
        client_name: "claude-code",
        upstream_name: "Relay Claude Pool",
        requested_model: "claude-opus-4-20250514",
        response_model: "claude-opus-4-20250514",
        upstream_model: "claude-opus-4-20250514",
        status_code: 200,
        total_tokens: 2318,
        usage_source: "upstream",
      },
      {
        created_at: now - 1120,
        client_name: "web",
        upstream_name: "OpenAI Official",
        requested_model: "gpt-5-codex",
        response_model: "gpt-5-codex",
        upstream_model: "gpt-5-codex",
        status_code: 200,
        total_tokens: 714,
        usage_source: "estimated",
      },
      {
        created_at: now - 1670,
        client_name: "opencode",
        upstream_name: "MiniMax Official",
        requested_model: "MiniMax-M2.5",
        response_model: "MiniMax-M2.5",
        upstream_model: "MiniMax-M2.5",
        status_code: 200,
        total_tokens: 1308,
        usage_source: "upstream",
      },
    ],
  };
}

function renderMockDashboard() {
  const payload = buildMockPayload();
  renderSummary(payload.summary);
  renderTimeline(payload.timeline);
  renderTable(
    modelsHost,
    [
      { key: "model", label: "Model" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    payload.models,
  );
  renderTable(
    clientsHost,
    [
      { key: "client_name", label: "Client" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    payload.clients,
  );
  renderTable(
    upstreamsHost,
    [
      { key: "upstream_name", label: "Upstream" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    payload.upstreams,
  );
  renderTable(
    eventsHost,
    [
      { key: "created_at", label: "Time", render: (row) => formatDate(row.created_at) },
      { key: "client_name", label: "Client" },
      { key: "upstream_name", label: "Upstream" },
      { key: "response_model", label: "Model", render: (row) => row.response_model || row.upstream_model || row.requested_model || "" },
      { key: "status_code", label: "Status" },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
      { key: "usage_source", label: "Source" },
    ],
    payload.events,
  );
}

fromInput.value = isoDate(-30);
toInput.value = isoDate(0);
bucketInput.value = "day";
refreshButton.addEventListener("click", renderMockDashboard);
renderMockDashboard();
