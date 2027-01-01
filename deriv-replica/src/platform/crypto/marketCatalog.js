// Option-market catalogue. Crypto chains come from Deribit; the listed
// non-crypto chains come from CBOE's delayed quote files and Yahoo candles.

export const MARKETS = [
  { id: 'BTC', label: 'BTC', name: 'Bitcoin', group: 'CRYPTO', source: 'deribit', chartSymbol: 'BTC-USD' },
  { id: 'ETH', label: 'ETH', name: 'Ethereum', group: 'CRYPTO', source: 'deribit', chartSymbol: 'ETH-USD' },

  { id: 'SPX', label: 'SPX', name: 'S&P 500 Index', group: 'INDEX', source: 'cboe', cboeSymbol: '_SPX', chartSymbol: '^SPX' },
  { id: 'NDX', label: 'NDX', name: 'Nasdaq 100 Index', group: 'INDEX', source: 'cboe', cboeSymbol: '_NDX', chartSymbol: '^NDX' },
  { id: 'RUT', label: 'RUT', name: 'Russell 2000 Index', group: 'INDEX', source: 'cboe', cboeSymbol: '_RUT', chartSymbol: '^RUT' },
  { id: 'VIX', label: 'VIX', name: 'CBOE Volatility Index', group: 'INDEX', source: 'cboe', cboeSymbol: '_VIX', chartSymbol: '^VIX' },

  { id: 'SPY', label: 'SPY', name: 'SPDR S&P 500 ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'SPY', chartSymbol: 'SPY' },
  { id: 'QQQ', label: 'QQQ', name: 'Invesco Nasdaq 100 ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'QQQ', chartSymbol: 'QQQ' },
  { id: 'IWM', label: 'IWM', name: 'iShares Russell 2000 ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'IWM', chartSymbol: 'IWM' },
  { id: 'DIA', label: 'DIA', name: 'SPDR Dow Jones ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'DIA', chartSymbol: 'DIA' },
  { id: 'SMH', label: 'SMH', name: 'VanEck Semiconductor ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'SMH', chartSymbol: 'SMH' },
  { id: 'ARKK', label: 'ARKK', name: 'ARK Innovation ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'ARKK', chartSymbol: 'ARKK' },
  { id: 'KRE', label: 'KRE', name: 'SPDR Regional Banking ETF', group: 'US ETF', source: 'cboe', cboeSymbol: 'KRE', chartSymbol: 'KRE' },
  { id: 'TQQQ', label: 'TQQQ', name: 'ProShares UltraPro QQQ', group: 'US ETF', source: 'cboe', cboeSymbol: 'TQQQ', chartSymbol: 'TQQQ' },
  { id: 'SOXL', label: 'SOXL', name: 'Direxion Semiconductor Bull 3X', group: 'US ETF', source: 'cboe', cboeSymbol: 'SOXL', chartSymbol: 'SOXL' },
  { id: 'XLE', label: 'XLE', name: 'Energy Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLE', chartSymbol: 'XLE' },
  { id: 'XLF', label: 'XLF', name: 'Financial Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLF', chartSymbol: 'XLF' },
  { id: 'XLK', label: 'XLK', name: 'Technology Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLK', chartSymbol: 'XLK' },
  { id: 'XLV', label: 'XLV', name: 'Health Care Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLV', chartSymbol: 'XLV' },
  { id: 'XLY', label: 'XLY', name: 'Consumer Discretionary SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLY', chartSymbol: 'XLY' },
  { id: 'XLP', label: 'XLP', name: 'Consumer Staples SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLP', chartSymbol: 'XLP' },
  { id: 'XLI', label: 'XLI', name: 'Industrial Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLI', chartSymbol: 'XLI' },
  { id: 'XLB', label: 'XLB', name: 'Materials Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLB', chartSymbol: 'XLB' },
  { id: 'XLU', label: 'XLU', name: 'Utilities Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLU', chartSymbol: 'XLU' },
  { id: 'XLRE', label: 'XLRE', name: 'Real Estate Select Sector SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLRE', chartSymbol: 'XLRE' },
  { id: 'XLC', label: 'XLC', name: 'Communication Services SPDR', group: 'US ETF', source: 'cboe', cboeSymbol: 'XLC', chartSymbol: 'XLC' },

  { id: 'GLD', label: 'GLD', name: 'SPDR Gold Shares', group: 'COMMODITY', source: 'cboe', cboeSymbol: 'GLD', chartSymbol: 'GLD' },
  { id: 'SLV', label: 'SLV', name: 'iShares Silver Trust', group: 'COMMODITY', source: 'cboe', cboeSymbol: 'SLV', chartSymbol: 'SLV' },
  { id: 'USO', label: 'USO', name: 'United States Oil Fund', group: 'COMMODITY', source: 'cboe', cboeSymbol: 'USO', chartSymbol: 'USO' },
  { id: 'TLT', label: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', group: 'BOND', source: 'cboe', cboeSymbol: 'TLT', chartSymbol: 'TLT' },
  { id: 'HYG', label: 'HYG', name: 'iShares High Yield Corporate Bond ETF', group: 'BOND', source: 'cboe', cboeSymbol: 'HYG', chartSymbol: 'HYG' },

  { id: 'EEM', label: 'EEM', name: 'iShares MSCI Emerging Markets ETF', group: 'GLOBAL', source: 'cboe', cboeSymbol: 'EEM', chartSymbol: 'EEM' },
  { id: 'FXI', label: 'FXI', name: 'iShares China Large-Cap ETF', group: 'GLOBAL', source: 'cboe', cboeSymbol: 'FXI', chartSymbol: 'FXI' },

  { id: 'AAPL', label: 'AAPL', name: 'Apple', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'AAPL', chartSymbol: 'AAPL' },
  { id: 'MSFT', label: 'MSFT', name: 'Microsoft', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'MSFT', chartSymbol: 'MSFT' },
  { id: 'NVDA', label: 'NVDA', name: 'NVIDIA', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'NVDA', chartSymbol: 'NVDA' },
  { id: 'TSLA', label: 'TSLA', name: 'Tesla', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'TSLA', chartSymbol: 'TSLA' },
  { id: 'AMZN', label: 'AMZN', name: 'Amazon', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'AMZN', chartSymbol: 'AMZN' },
  { id: 'META', label: 'META', name: 'Meta Platforms', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'META', chartSymbol: 'META' },
  { id: 'GOOGL', label: 'GOOGL', name: 'Alphabet', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'GOOGL', chartSymbol: 'GOOGL' },
  { id: 'JPM', label: 'JPM', name: 'JPMorgan Chase', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'JPM', chartSymbol: 'JPM' },
  { id: 'XOM', label: 'XOM', name: 'Exxon Mobil', group: 'US EQUITY', source: 'cboe', cboeSymbol: 'XOM', chartSymbol: 'XOM' },
];

export const MARKET_GROUPS = [...new Set(MARKETS.map(market => market.group))];
export const CRYPTO_MARKETS = MARKETS.filter(market => market.source === 'deribit');

const BY_ID = new Map(MARKETS.map(market => [market.id, market]));

export function marketById(id) {
  return BY_ID.get(String(id || '').toUpperCase()) || null;
}

export function isCryptoMarket(id) {
  return marketById(id)?.source === 'deribit';
}

export const CBOE_SYMBOLS = new Set(MARKETS.filter(market => market.source === 'cboe').map(market => market.cboeSymbol));
export const MARKET_IDS = new Set(MARKETS.map(market => market.id));
export const OPTION_MARKETS = MARKETS;
