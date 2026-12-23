import { defineConfig } from 'vite';
import { inkFiles } from './plugins/ink-files';

// host: true — serve on the cluster interface so SSH port-forward / OOD can reach it.
// INK_FILE_ROOTS — colon-separated roots the /ink-api file bridge may read:
//   INK_FILE_ROOTS=/nfs/roberts/project/pi_das75/wh523 npm run dev
export default defineConfig({
  plugins: [inkFiles()],
  server: { host: true },
  preview: { host: true },
});
