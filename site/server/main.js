import { loadConfig } from './config.js';
import { createApp } from './app.js';

const config = loadConfig();
const { server, db } = createApp(config);

server.listen(config.port, config.host, () => {
  console.log(`[约战创意工坊] 已启动 -> ${config.publicOrigin} (监听 ${config.host}:${config.port})`);
});

const shutdown = () => {
  server.close(() => {
    try {
      db.close();
    } catch {}
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
