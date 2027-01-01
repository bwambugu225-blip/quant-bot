import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { handleCryptoOptionsRequest } from './server/cryptoOptionsRoute.js';
import { handleCryptoCandlesRequest } from './server/cryptoCandlesRoute.js';
import { handleCryptoOrderflowRequest } from './server/cryptoOrderflowRoute.js';
import { handleMarketOptionsRequest } from './server/marketOptionsRoute.js';
import { handleMarketCandlesRequest } from './server/marketCandlesRoute.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const isProd = process.env.NODE_ENV === 'production';

async function createApp() {
  const app = express();

  app.get('/api/crypto/options', handleCryptoOptionsRequest);
  app.get('/api/crypto/candles', handleCryptoCandlesRequest);
  app.get('/api/crypto/orderflow', handleCryptoOrderflowRequest);
  app.get('/api/markets/options', handleMarketOptionsRequest);
  app.get('/api/markets/candles', handleMarketCandlesRequest);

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
    console.log(`APEX OPTIONS listening on http://${HOST}:${PORT}`);
  });
}

createApp();
