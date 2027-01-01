import { handleCryptoDealerRequest } from '../../deriv-replica/server/cryptoRoute.js';

export default async function handler(req, res) {
  await handleCryptoDealerRequest(req, res);
}
