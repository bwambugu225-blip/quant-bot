import { handleCryptoOrderflowRequest } from '../../deriv-replica/server/cryptoOrderflowRoute.js';

export default async function handler(req, res) {
  await handleCryptoOrderflowRequest(req, res);
}
