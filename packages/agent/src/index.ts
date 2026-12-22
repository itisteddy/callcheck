import { startServer } from "./server.js";

const running = await startServer();
console.log(
  `CallCheck Line listening on http://${running.config.host}:${running.port} (mode=${running.config.mode}, mockLlm=${running.config.mockLlm})`,
);
