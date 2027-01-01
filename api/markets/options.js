import { handleMarketOptionsRequest } from '../../deriv-replica/server/marketOptionsRoute.js';

export default async function handler(req, res) {
  await handleMarketOptionsRequest(req, res);
}
