import { defineConfig } from 'vite';
import { inkFiles } from './plugins/ink-files.ts';

// host: true — serve on the cluster interface so SSH port-forward / OOD can reach it.
// INK_FILE_ROOTS — colon-separated roots the /ink-api file bridge may read:
//   INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523 npm run dev
// INK_BASE — public path prefix when served through a subpath proxy, e.g.
// JupyterLab server-proxy:  INK_BASE=/note/proxy/5173/ npm run dev
// (prefix = everything before the app path in the browser URL).
export default defineConfig({
  base: process.env.INK_BASE ?? '/',
  // Tab-title build stamp: tells a stale browser cache apart from a real bug.
  define: { __BUILD__: JSON.stringify(new Date().toISOString().slice(5, 16).replace('T', ' ')) },
  plugins: [inkFiles()],
  // allowedHosts: the Host header is the proxy's (ood-bouchet…), not ours.
  server: { host: true, allowedHosts: true },
  preview: { host: true, allowedHosts: true },
});
