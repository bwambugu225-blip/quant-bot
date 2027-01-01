import { handleCryptoCandlesRequest } from '../../deriv-replica/server/cryptoCandlesRoute.js';

export default async function handler(req, res) {
  await handleCryptoCandlesRequest(req, res);
}
