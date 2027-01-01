// The 30 crypto majors tracked by Crypto Oracle.
//
// `instId` is the OKX spot pair used for price and candles. `swap` is the
// perpetual used for funding, open interest and positioning. `coinbase` is the
// fallback product on Coinbase Exchange when OKX is unreachable.

export const CRYPTO_ASSETS = Object.freeze([
  { id: 'btc', sym: 'BTC', name: 'Bitcoin', instId: 'BTC-USDT', swap: 'BTC-USDT-SWAP', ccy: 'BTC', coinbase: 'BTC-USD', sector: 'Store of value', color: '#f7931a' },
  { id: 'eth', sym: 'ETH', name: 'Ethereum', instId: 'ETH-USDT', swap: 'ETH-USDT-SWAP', ccy: 'ETH', coinbase: 'ETH-USD', sector: 'Smart contract', color: '#627eea' },
  { id: 'bnb', sym: 'BNB', name: 'BNB', instId: 'BNB-USDT', swap: 'BNB-USDT-SWAP', ccy: 'BNB', coinbase: 'BNB-USD', sector: 'Exchange', color: '#f0b90e' },
  { id: 'sol', sym: 'SOL', name: 'Solana', instId: 'SOL-USDT', swap: 'SOL-USDT-SWAP', ccy: 'SOL', coinbase: 'SOL-USD', sector: 'L1', color: '#9945ff' },
  { id: 'xrp', sym: 'XRP', name: 'XRP', instId: 'XRP-USDT', swap: 'XRP-USDT-SWAP', ccy: 'XRP', coinbase: 'XRP-USD', sector: 'Payments', color: '#23b9e6' },
  { id: 'ada', sym: 'ADA', name: 'Cardano', instId: 'ADA-USDT', swap: 'ADA-USDT-SWAP', ccy: 'ADA', coinbase: 'ADA-USD', sector: 'L1', color: '#2a7bd8' },
  { id: 'doge', sym: 'DOGE', name: 'Dogecoin', instId: 'DOGE-USDT', swap: 'DOGE-USDT-SWAP', ccy: 'DOGE', coinbase: 'DOGE-USD', sector: 'Meme', color: '#c2a633' },
  { id: 'trx', sym: 'TRX', name: 'TRON', instId: 'TRX-USDT', swap: 'TRX-USDT-SWAP', ccy: 'TRX', coinbase: 'TRX-USD', sector: 'L1', color: '#e5392c' },
  { id: 'avax', sym: 'AVAX', name: 'Avalanche', instId: 'AVAX-USDT', swap: 'AVAX-USDT-SWAP', ccy: 'AVAX', coinbase: 'AVAX-USD', sector: 'L1', color: '#e84141' },
  { id: 'link', sym: 'LINK', name: 'Chainlink', instId: 'LINK-USDT', swap: 'LINK-USDT-SWAP', ccy: 'LINK', coinbase: 'LINK-USD', sector: 'Oracle', color: '#2a5cf6' },
  { id: 'dot', sym: 'DOT', name: 'Polkadot', instId: 'DOT-USDT', swap: 'DOT-USDT-SWAP', ccy: 'DOT', coinbase: 'DOT-USD', sector: 'Interoperability', color: '#e6007a' },
  { id: 'pol', sym: 'POL', name: 'Polygon', instId: 'POL-USDT', swap: 'POL-USDT-SWAP', ccy: 'POL', coinbase: 'POL-USD', sector: 'L2', color: '#8247ec' },
  { id: 'ltc', sym: 'LTC', name: 'Litecoin', instId: 'LTC-USDT', swap: 'LTC-USDT-SWAP', ccy: 'LTC', coinbase: 'LTC-USD', sector: 'Payments', color: '#b8b8b8' },
  { id: 'bch', sym: 'BCH', name: 'Bitcoin Cash', instId: 'BCH-USDT', swap: 'BCH-USDT-SWAP', ccy: 'BCH', coinbase: 'BCH-USD', sector: 'Payments', color: '#8dc351' },
  { id: 'xlm', sym: 'XLM', name: 'Stellar', instId: 'XLM-USDT', swap: 'XLM-USDT-SWAP', ccy: 'XLM', coinbase: 'XLM-USD', sector: 'Payments', color: '#7d7d7d' },
  { id: 'atom', sym: 'ATOM', name: 'Cosmos', instId: 'ATOM-USDT', swap: 'ATOM-USDT-SWAP', ccy: 'ATOM', coinbase: 'ATOM-USD', sector: 'Interoperability', color: '#2e3149' },
  { id: 'uni', sym: 'UNI', name: 'Uniswap', instId: 'UNI-USDT', swap: 'UNI-USDT-SWAP', ccy: 'UNI', coinbase: 'UNI-USD', sector: 'DeFi', color: '#ff007a' },
  { id: 'icp', sym: 'ICP', name: 'Internet Computer', instId: 'ICP-USDT', swap: 'ICP-USDT-SWAP', ccy: 'ICP', coinbase: 'ICP-USD', sector: 'Compute', color: '#29abe4' },
  { id: 'fil', sym: 'FIL', name: 'Filecoin', instId: 'FIL-USDT', swap: 'FIL-USDT-SWAP', ccy: 'FIL', coinbase: 'FIL-USD', sector: 'Storage', color: '#0090b3' },
  { id: 'apt', sym: 'APT', name: 'Aptos', instId: 'APT-USDT', swap: 'APT-USDT-SWAP', ccy: 'APT', coinbase: 'APT-USD', sector: 'L1', color: '#2dd8a8' },
  { id: 'arb', sym: 'ARB', name: 'Arbitrum', instId: 'ARB-USDT', swap: 'ARB-USDT-SWAP', ccy: 'ARB', coinbase: 'ARB-USD', sector: 'L2', color: '#28a0f9' },
  { id: 'op', sym: 'OP', name: 'Optimism', instId: 'OP-USDT', swap: 'OP-USDT-SWAP', ccy: 'OP', coinbase: 'OP-USD', sector: 'L2', color: '#f01a7b' },
  { id: 'sui', sym: 'SUI', name: 'Sui', instId: 'SUI-USDT', swap: 'SUI-USDT-SWAP', ccy: 'SUI', coinbase: 'SUI-USD', sector: 'L1', color: '#4da6f9' },
  { id: 'near', sym: 'NEAR', name: 'NEAR Protocol', instId: 'NEAR-USDT', swap: 'NEAR-USDT-SWAP', ccy: 'NEAR', coinbase: 'NEAR-USD', sector: 'L1', color: '#00ec97' },
  { id: 'inj', sym: 'INJ', name: 'Injective', instId: 'INJ-USDT', swap: 'INJ-USDT-SWAP', ccy: 'INJ', coinbase: 'INJ-USD', sector: 'DeFi', color: '#00a3ff' },
  { id: 'tia', sym: 'TIA', name: 'Celestia', instId: 'TIA-USDT', swap: 'TIA-USDT-SWAP', ccy: 'TIA', coinbase: 'TIA-USD', sector: 'Modular', color: '#7b2ce6' },
  { id: 'sei', sym: 'SEI', name: 'Sei', instId: 'SEI-USDT', swap: 'SEI-USDT-SWAP', ccy: 'SEI', coinbase: 'SEI-USD', sector: 'L1', color: '#9e1c1c' },
  { id: 'pepe', sym: 'PEPE', name: 'Pepe', instId: 'PEPE-USDT', swap: 'PEPE-USDT-SWAP', ccy: 'PEPE', coinbase: 'PEPE-USD', sector: 'Meme', color: '#3dae3d' },
  { id: 'shib', sym: 'SHIB', name: 'Shiba Inu', instId: 'SHIB-USDT', swap: 'SHIB-USDT-SWAP', ccy: 'SHIB', coinbase: 'SHIB-USD', sector: 'Meme', color: '#e63b2f' },
  { id: 'aave', sym: 'AAVE', name: 'Aave', instId: 'AAVE-USDT', swap: 'AAVE-USDT-SWAP', ccy: 'AAVE', coinbase: 'AAVE-USD', sector: 'DeFi', color: '#b650a8' },
]);

export const CRYPTO_BY_ID = new Map(CRYPTO_ASSETS.map(a => [a.id, a]));

export function cryptoAsset(id) {
  return CRYPTO_BY_ID.get(String(id || '').toLowerCase()) || CRYPTO_ASSETS[0];
}

export function cryptoAssetByInst(instId) {
  return CRYPTO_ASSETS.find(a => a.instId === instId) || null;
}
