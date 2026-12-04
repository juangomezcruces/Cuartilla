import { createApp } from './app.js';
import { config } from './config.js';
import { reportTex } from './tex.js';

const app = await createApp();
const server = app.listen(config.port, config.host, () => {
  const where = `http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}`;
  console.log(`Cuartilla is running at ${where}`);
  console.log(`Data directory: ${config.dataDir}`);
  reportTex();
  if (!config.password) console.log('No APP_PASSWORD set: anyone who can reach this port can use the editor.');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
