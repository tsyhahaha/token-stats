import http from "node:http";
import { loadConfig } from "./config.js";
import { Store } from "./db.js";
import { handleRequest } from "./handlers.js";

const config = loadConfig();
const store = new Store(config.dbPath);

const app = { config, store };

const server = http.createServer(async (req, res) => {
  try {
    await handleRequest(req, res, app);
  } catch (error) {
    console.error("[server] unhandled error:", error);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
    }
    res.end(
      JSON.stringify({
        error: "internal_server_error",
        detail: error.message,
      }),
    );
  }
});

server.listen(config.port, config.host, () => {
  console.log(
    `[token-stats] listening on http://${config.host}:${config.port} using ${config.dbPath}`,
  );
  if (config.generatedAdminToken) {
    console.log(
      `[token-stats] TS_ADMIN_TOKEN was not set, generated one-time token: ${config.adminToken}`,
    );
  }
});
