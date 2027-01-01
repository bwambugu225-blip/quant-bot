import { handleCryptoOptionsRequest } from '../../deriv-replica/server/cryptoOptionsRoute.js';

export default async function handler(req, res) {
  await handleCryptoOptionsRequest(req, res);
}
