import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// Vistas previas de Cloudflare Pages (cualquier rama que no sea main): base de DESARROLLO, nunca la real.
// Tienen prioridad sobre .env.production. La clave publishable es pública (los permisos los aplica RLS).
const branch = process.env.CF_PAGES_BRANCH;
if (branch && branch !== 'main') {
  process.env.VITE_SUPABASE_URL = 'https://vwqwplzfjhtxypbtnerw.supabase.co';
  process.env.VITE_SUPABASE_ANON_KEY = 'sb_publishable_AZzAFd30-qcpaaDSckkkig_00fq0_GM';
  process.env.VITE_APP_ENV = 'desarrollo';
}

export default defineConfig({
  plugins: [react()],
  base: './',
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { port: 5173, strictPort: true },
  build: { chunkSizeWarningLimit: 4000 },
});
