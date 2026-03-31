const adminTokenInput = document.querySelector("#admin-token");
const authForm = document.querySelector("#auth-form");
const fromInput = document.querySelector("#from");
const toInput = document.querySelector("#to");
const bucketInput = document.querySelector("#bucket");
const refreshButton = document.querySelector("#refresh");

const summaryGrid = document.querySelector("#summary-grid");
const timelineHost = document.querySelector("#timeline");
const timelineTotal = document.querySelector("#timeline-total");
const modelsHost = document.querySelector("#models");
const clientsHost = document.querySelector("#clients");
const upstreamsHost = document.querySelector("#upstreams");
const eventsHost = document.querySelector("#events");

const tokenStorageKey = "token-stats.admin-token";

function getToken() {
  return localStorage.getItem(tokenStorageKey) || "";
}

function setToken(value) {
  localStorage.setItem(tokenStorageKey, value);
  adminTokenInput.value = value;
}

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

async function fetchJson(path) {
  const response = await fetch(path, {
    headers: {
      "x-admin-token": getToken(),
    },
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(detail || response.statusText);
  }
  return response.json();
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

async function refreshDashboard() {
  const params = new URLSearchParams({
    from: String(Math.floor(new Date(`${fromInput.value}T00:00:00Z`).getTime() / 1000)),
    to: String(Math.floor(new Date(`${toInput.value}T23:59:59Z`).getTime() / 1000)),
    bucket: bucketInput.value,
    limit: "20",
  });

  const [summary, timeline, models, clients, upstreams, events] = await Promise.all([
    fetchJson(`/api/stats/summary?${params}`),
    fetchJson(`/api/stats/timeline?${params}`),
    fetchJson(`/api/stats/by-model?${params}`),
    fetchJson(`/api/stats/by-client?${params}`),
    fetchJson(`/api/stats/by-upstream?${params}`),
    fetchJson(`/api/stats/events?${params}`),
  ]);

  renderSummary(summary);
  renderTimeline(timeline);
  renderTable(
    modelsHost,
    [
      { key: "model", label: "Model" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    models,
  );
  renderTable(
    clientsHost,
    [
      { key: "client_name", label: "Client" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    clients,
  );
  renderTable(
    upstreamsHost,
    [
      { key: "upstream_name", label: "Upstream" },
      { key: "request_count", label: "Requests", render: (row) => formatNumber(row.request_count) },
      { key: "total_tokens", label: "Tokens", render: (row) => formatNumber(row.total_tokens) },
    ],
    upstreams,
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
    events,
  );
}

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setToken(adminTokenInput.value.trim());
  try {
    await refreshDashboard();
  } catch (error) {
    window.alert(`Auth failed: ${error.message}`);
  }
});

refreshButton.addEventListener("click", async () => {
  try {
    await refreshDashboard();
  } catch (error) {
    window.alert(error.message);
  }
});

fromInput.value = isoDate(-30);
toInput.value = isoDate(0);
adminTokenInput.value = getToken();

if (getToken()) {
  refreshDashboard().catch(() => {});
}
