import { loadConfig } from "./config.ts";
import { createApp } from "./server.ts";
import { Store } from "./store.ts";

const config = loadConfig(process.env);
const store = new Store(config.databasePath, config.uaepass.env);
const server = createApp(config, store).listen(config.port, () => {
  console.log(`Listening on port ${config.port} for ${config.baseUrl} (UAE PASS ${config.uaepass.env})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => store.close());
    server.closeIdleConnections();
  });
}
