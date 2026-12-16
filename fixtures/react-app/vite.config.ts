import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fixtureApi } from './server/api.ts';

export default defineConfig({
  plugins: [react(), fixtureApi()],
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
