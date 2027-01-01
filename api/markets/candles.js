import { handleMarketCandlesRequest } from '../../deriv-replica/server/marketCandlesRoute.js';

export default async function handler(req, res) {
  await handleMarketCandlesRequest(req, res);
}
