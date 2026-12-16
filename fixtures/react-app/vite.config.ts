import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fixtureApi } from './server/api.ts';

export default defineConfig({
  plugins: [react(), fixtureApi()],
  server: { port: 47173, strictPort: true },
  preview: { port: 47174, strictPort: true },
});
