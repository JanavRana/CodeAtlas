import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});

try {
  await server.ssrLoadModule('/scripts/contract.ts');
} finally {
  await server.close();
}

