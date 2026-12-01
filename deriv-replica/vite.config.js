import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Absolute asset URLs so deep client routes resolve from the origin root.
  base: '/',
  build: { outDir: 'dist', emptyOutDir: true },
  // The dev/preview server is reached through an external host in the sandbox.
  preview: { host: '0.0.0.0', port: 3000, allowedHosts: true },
  server: { host: '0.0.0.0', port: 3000, allowedHosts: true },
});
