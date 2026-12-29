import { attachUpgradeRelay, infoMiddleware } from './server/relay.js';

function lectureRelayPlugin() {
  return {
    name: 'pinch-paint-lecture-relay',
    configureServer(server) {
      server.middlewares.use(infoMiddleware);
      attachUpgradeRelay(server.httpServer);
    },
    configurePreviewServer(server) {
      server.middlewares.use(infoMiddleware);
      attachUpgradeRelay(server.httpServer);
    },
  };
}

export default {
  base: process.env.VITE_BASE || '/',
  plugins: [lectureRelayPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
};
