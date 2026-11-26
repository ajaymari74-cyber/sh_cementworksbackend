import { env } from './config/env.js';
import { createApp } from './app.js';
import { initDatabaseStore } from './db/store.js';

async function startServer() {
  await initDatabaseStore();
  const app = createApp();
  app.listen(env.port, () => {
    console.log(`Sri Hrish Cement Works CRM API running on http://localhost:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
