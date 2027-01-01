import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { handleQuantRequest } from './server/quantRoute.js';
import { handleCryptoDealerRequest } from './server/cryptoRoute.js';
import { handleCryptoOptionsRequest } from './server/cryptoOptionsRoute.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function createApp() {
  const app = express();

  app.post('/api/quant', express.json({ limit: '512kb' }), handleQuantRequest);
  app.get('/api/crypto/dealer', handleCryptoDealerRequest);
  app.get('/api/crypto/options', handleCryptoOptionsRequest);

  if (isProd) {
    const dist = path.join(__dirname, 'dist');
    app.use(express.static(dist));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      return res.sendFile(path.join(dist, 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      root: __dirname,
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      const indexHtml = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
      return vite.transformIndexHtml(req.originalUrl, indexHtml)
        .then(html => res.status(200).set({ 'Content-Type': 'text/html' }).end(html))
        .catch(next);
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`SYNTH DESK listening on http://${HOST}:${PORT}`);
  });
}

createApp();
