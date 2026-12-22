// Pure context serializer and action dispatcher for Quant.
// Every mutation passes strict validation and safety checks before touching app state.

import { barrierFromPercent } from '../../lib/contracts.js';
import { AI_TOOLS } from '../aiDrawings.js';
import { TIMEFRAMES } from '../periods.js';
import { CHART_TYPES } from '../chartStyles.js';

const INDICATORS = [
  ['EMA', 'EMA'], ['MA', 'MA'], ['SMA', 'SMA'], ['BBI', 'BBI'], ['SAR', 'Parabolic SAR'],
  ['HMA', 'HMA'], ['SUPERTREND', 'Supertrend'], ['DONCHIAN', 'Donchian channel'],
  ['KELTNER', 'Keltner channel'], ['BOLL', 'Bollinger bands'], ['VWAP', 'VWAP'],
  ['ICHIMOKU', 'Ichimoku cloud'], ['RSI', 'RSI'], ['MACD', 'MACD'], ['KDJ', 'KDJ'],
  ['STOCHRSI', 'Stoch RSI'], ['CCI', 'CCI'], ['WR', 'Williams %R'], ['ROC', 'ROC'],
  ['MTM', 'Momentum'], ['PSY', 'PSY'], ['BIAS', 'BIAS'], ['TRIX', 'TRIX'],
  ['DMI', 'DMI'], ['ADX', 'ADX'], ['AROON', 'Aroon'], ['ATR', 'ATR'], ['DMA', 'DMA'],
  ['EMV', 'EMV'], ['VOL', 'Volume'], ['OBV', 'OBV'], ['PVT', 'PVT'], ['CMF', 'CMF'],
  ['MFI', 'MFI'], ['VR', 'VR'], ['BRAR', 'BRAR'], ['AO', 'Awesome oscillator'],
  ['CR', 'CR'], ['AVP', 'AVP'],
];

const VALID_TF = new Set(TIMEFRAMES.map(t => t.id));
const VALID_CHART_TYPES = new Set(CHART_TYPES.map(c => c.id));
const VALID_BOTTOM_TABS = new Set(['indicators', 'mtf', 'ai', 'alerts', 'data']);
const VALID_PANELS = new Set(['indicators', 'symbols', 'ai', 'broker', 'pine', 'pro', 'analysis', 'settings', 'none']);
const VALID_AI_TOOLS = new Set(AI_TOOLS.map(t => t.id));
const VALID_UNITS = new Set(['s', 'm', 'h', 'd']);

const num = (v, digits = null) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (digits == null) return v;
  return Number(v.toFixed(digits));
};

export function resolveSymbol(query, symbols = []) {
  if (!query || typeof query !== 'string') return null;
  const q = query.trim().toLowerCase();
  if (!q) return null;
  if (!Array.isArray(symbols) || !symbols.length) return query.trim();

  const exact = symbols.find(s => s.symbol?.toLowerCase() === q);
  if (exact) return exact;

  const byName = symbols.find(s => s.name?.toLowerCase() === q);
  if (byName) return byName;

  const stripped = q.replace(/[^a-z0-9]/g, '');
  const fuzzy = symbols.find(s => {
    const sym = (s.symbol || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const name = (s.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    return sym === stripped || name === stripped || sym.includes(stripped) || name.includes(stripped);
  });
  return fuzzy || null;
}

export function resolveIndicatorId(query) {
  if (!query || typeof query !== 'string') return null;
  const raw = query.trim();
  const upper = raw.toUpperCase();
  if (INDICATORS.some(([id]) => id === upper)) return upper;
  const lower = raw.toLowerCase();
  const exact = INDICATORS.find(([id, label]) => label.toLowerCase() === lower || id.toLowerCase() === lower);
  if (exact) return exact[0];
  const partial = INDICATORS.find(([id, label]) => label.toLowerCase().includes(lower) || id.toLowerCase().includes(lower));
  return partial ? partial[0] : null;
}

export function buildAppContext(app) {
  const { d, broker, pro, automation, quant } = app || {};
  const a = d?.analysis || null;
  const pa = a?.pa || null;
  const micro = pa?.micro || null;
  const conf = a?.confluence || null;
  const snap = a?.snap || null;
  const dec = d?.decimals ?? 2;
  const lastPrice = num(d?.lastPrice);
  const openPositions = broker?.state?.positions?.filter(p => p.status === 'open') || [];
  const closedPositions = (broker?.state?.positions || []).filter(p => p.closedAt).slice(0, 6);

  return {
    now: new Date().toISOString(),
    workspace: {
      symbol: d?.symbol || null,
      name: d?.symbolInfo?.name || d?.symbol || null,
      market: d?.symbolInfo?.market || null,
      decimals: dec,
      timeframe: d?.timeframeId || '5m',
      chartType: d?.chartType || 'candle_solid',
      layout: d?.layout || 'single',
      theme: d?.theme || 'light',
      barsLoaded: d?.bars?.length || 0,
      feedStatus: d?.status?.connected ? 'live' : d?.status?.state || 'connecting',
    },
    price: {
      last: num(lastPrice, dec),
      dayChangePct: num(d?.dayChange, 2),
      dayHigh: num(d?.dayHigh, dec),
      dayLow: num(d?.dayLow, dec),
      atr: num(snap?.atr, Math.min(6, dec + 1)),
      atrPct: num(conf?.volatility?.atrPct, 3),
    },
    confluence: conf ? {
      score: conf.score,
      grade: conf.grade,
      bias: conf.bias,
      trend: conf.trend?.label,
      momentum: conf.momentum?.label,
      structure: conf.structure?.label,
      volume: conf.volume?.label,
      volatility: conf.volatility?.label,
      bbSqueeze: Boolean(conf.volatility?.squeeze),
      adx: num(conf.adx, 1),
      trendStrength: conf.trendStrength,
      exhaustion: conf.exhaustion || 'normal',
      rsi: num(snap?.rsi, 1),
      macdHist: num(snap?.macd?.hist, Math.min(6, dec + 1)),
      ema20: num(snap?.ema20, dec),
      ema50: num(snap?.ema50, dec),
      reasons: (conf.reasons || []).slice(0, 4),
    } : null,
    microstructure: pa ? {
      state: pa.state,
      bias: pa.bias,
      quality: pa.quality,
      phase: pa.phase,
      regime: pa.regime,
      extensionAtr: pa.extension,
      swingStructure: pa.structure,
      internalStructure: pa.internalStructure,
      alignment: pa.alignment,
      reason: pa.reason,
      bos: pa.bos ? { dir: pa.bos.dir, level: num(pa.bos.level, dec), kind: pa.bos.kind, fresh: pa.bos.fresh, displacementAtr: pa.bos.displacementAtr } : null,
      choch: pa.choch ? { dir: pa.choch.dir, level: num(pa.choch.level, dec), fresh: pa.choch.fresh } : null,
      wickBreak: pa.wickBreak ? { dir: pa.wickBreak.dir, level: num(pa.wickBreak.level, dec), wickAtr: pa.wickBreak.wickAtr } : null,
      dealingRange: pa.dealingRange ? {
        zone: pa.dealingRange.zone,
        positionPct: pa.dealingRange.positionPct,
        eq: num(pa.dealingRange.eq, dec),
        inOte: pa.dealingRange.inOte,
        biasFit: pa.dealingRange.biasFit,
      } : null,
      orderBlock: pa.orderBlock ? {
        kind: pa.orderBlock.kind,
        lo: num(pa.orderBlock.lo, dec),
        hi: num(pa.orderBlock.hi, dec),
        tapped: pa.orderBlock.tapped,
        recentlyTapped: Boolean(pa.orderBlock.recentlyTapped),
        inZone: Boolean(micro?.inOb),
        displacementAtr: pa.orderBlock.displacementAtr,
      } : null,
      fvg: pa.fvg ? {
        kind: pa.fvg.kind,
        lo: num(pa.fvg.lo, dec),
        hi: num(pa.fvg.hi, dec),
        fillPct: pa.fvg.fillPct,
        recentlyTapped: Boolean(pa.fvg.recentlyTapped),
        inZone: Boolean(micro?.inFvg),
      } : null,
      liquidity: pa.liquidityPools ? {
        recentSweep: pa.liquidityPools.recentSweep,
        nearestPool: pa.liquidityPools.nearestPool ? {
          label: pa.liquidityPools.nearestPool.label,
          level: num(pa.liquidityPools.nearestPool.level, dec),
          touches: pa.liquidityPools.nearestPool.touches,
          swept: pa.liquidityPools.nearestPool.swept,
        } : null,
      } : null,
      candle: micro?.candle || null,
      confirmations: (pa.confirmations || []).slice(0, 6),
    } : null,
    levels: a?.levels ? {
      support: (a.levels.support || []).slice(0, 3).map(l => num(l.price, dec)),
      resistance: (a.levels.resistance || []).slice(0, 3).map(l => num(l.price, dec)),
      pivot: num(a.levels.pivots?.p, dec),
      vwap: num(a.levels.vwap, dec),
    } : null,
    patterns: (a?.patterns || []).slice(0, 4).map(p => ({ name: p.name, direction: p.direction, strength: p.strength, ageBars: p.ageBars })),
    divergences: (a?.divergences || []).slice(0, 3).map(dv => ({ indicator: dv.indicator, kind: dv.kind, ageBars: dv.ageBars })),
    multiTimeframe: d?.multi?.aggregate ? {
      score: d.multi.aggregate.score,
      bias: d.multi.aggregate.bias,
      alignment: d.multi.aggregate.alignment,
      bull: d.multi.aggregate.bull,
      bear: d.multi.aggregate.bear,
      frames: (d.multi.rows || []).map(r => ({
        tf: r.id,
        bias: r.analysis?.confluence?.bias || null,
        score: r.analysis?.confluence?.score ?? null,
        rsi: num(r.analysis?.snap?.rsi, 1),
      })),
    } : { loading: Boolean(d?.multi?.loading) },
    activeIndicators: (d?.indicators || []).filter(i => i.visible !== false).map(i => i.id),
    activeAlerts: (d?.alerts || []).filter(al => !al.triggeredAt).slice(0, 8).map(al => ({
      symbol: al.symbol,
      side: al.side,
      price: al.price,
      note: al.note || '',
    })),
    drawingsCount: d?.drawings?.length || 0,
    availableSymbolsSample: (d?.symbols || []).slice(0, 30).map(s => `${s.symbol} (${s.name})`),
    broker: {
      status: broker?.state?.status || 'idle',
      loggedIn: Boolean(broker?.state?.loggedIn),
      authorized: Boolean(broker?.state?.auth),
      accountType: broker?.state?.accountType || 'demo',
      currency: broker?.state?.currency || 'USD',
      balance: num(broker?.state?.balance, 2),
      protocol: broker?.state?.protocol || 'v4',
      lastError: broker?.state?.error || '',
      openPositions: openPositions.map(p => ({
        id: p.id,
        symbol: p.symbol,
        contractType: p.contractType,
        side: p.side,
        stake: p.stake,
        profit: num(p.profit, 2),
        barrier: p.barrier,
        duration: p.duration,
        unit: p.unit,
      })),
      recentClosed: closedPositions.map(p => ({
        symbol: p.symbol,
        status: p.status,
        profit: num(p.profit, 2),
        source: p.source,
      })),
    },
    pro: pro ? {
      armed: Boolean(pro.armed),
      scanning: Boolean(pro.scan?.scanning),
      scanned: pro.scan?.scanned || 0,
      total: pro.scan?.total || 0,
      qualified: pro.scan?.qualified || 0,
      topEdges: (pro.scan?.ranked || []).slice(0, 5).map(r => ({
        symbol: r.symbol,
        action: r.decision?.label || r.decision?.action,
        confidence: r.confidence,
        evPct: r.ev != null ? num(r.ev * 100, 1) : null,
        expiry: r.decision?.expiryLabel || null,
      })),
      summary: pro.summary || null,
      config: pro.config || null,
    } : null,
    pine: automation ? {
      armed: Boolean(automation.armed),
      name: automation.config?.name || null,
      mode: automation.config?.mode || null,
      trades: automation.trades?.length || 0,
    } : null,
    quantWatch: quant ? {
      armed: Boolean(quant.armed),
      watchMode: quant.config?.mode || 'watch',
      stake: quant.config?.stake,
      minConfidence: quant.config?.minConfidence,
      minEdge: quant.config?.minEdge,
      maxTrades: quant.config?.maxTrades,
      maxSessionLoss: quant.config?.maxSessionLoss,
      allowReal: Boolean(quant.config?.allowReal),
      tradesPlaced: quant.trades?.length || 0,
      checksRun: quant.checksRun || 0,
    } : null,
  };
}

export async function executeQuantTool(call, app, runtime = {}) {
  const name = call?.name;
  const args = call?.arguments && typeof call.arguments === 'object' ? call.arguments : {};
  const { d, broker, pro, automation, panels, quant } = app || {};

  try {
    switch (name) {
      case 'select_symbol': {
        const match = resolveSymbol(args.symbol, d?.symbols || []);
        if (!match) return { ok: false, message: `Market "${args.symbol}" was not found.` };
        const sym = typeof match === 'string' ? match : match.symbol;
        d.selectSymbol(sym);
        return { ok: true, message: `Switched chart to ${typeof match === 'string' ? sym : `${match.name} (${sym})`}.`, data: { symbol: sym } };
      }

      case 'select_timeframe': {
        const tf = String(args.timeframe || '').trim();
        if (!VALID_TF.has(tf)) return { ok: false, message: `Unsupported timeframe "${tf}".` };
        d.selectTimeframe(tf);
        d.setLayout('single');
        return { ok: true, message: `Switched timeframe to ${tf}.`, data: { timeframe: tf } };
      }

      case 'set_chart_type': {
        const ct = String(args.chartType || '').trim();
        if (!VALID_CHART_TYPES.has(ct)) return { ok: false, message: `Unsupported chart type "${ct}".` };
        d.setChartType(ct);
        return { ok: true, message: `Chart style changed to ${ct}.`, data: { chartType: ct } };
      }

      case 'set_layout': {
        const layout = args.layout === 'grid' ? 'grid' : args.layout === 'single' ? 'single' : null;
        if (!layout) return { ok: false, message: 'Layout must be single or grid.' };
        d.setLayout(layout);
        return { ok: true, message: `Layout switched to ${layout}.`, data: { layout } };
      }

      case 'set_theme': {
        const theme = args.theme === 'dark' ? 'dark' : args.theme === 'light' ? 'light' : null;
        if (!theme) return { ok: false, message: 'Theme must be light or dark.' };
        d.setTheme(theme);
        return { ok: true, message: `Theme switched to ${theme} mode.`, data: { theme } };
      }

      case 'set_bottom_panel': {
        if (typeof args.open === 'boolean') panels?.setBottomOpen?.(args.open);
        if (args.tab && VALID_BOTTOM_TABS.has(args.tab)) {
          panels?.setBottomTab?.(args.tab);
          if (args.open !== false) panels?.setBottomOpen?.(true);
        }
        return { ok: true, message: `Bottom panel updated (${args.tab || (args.open ? 'open' : 'closed')}).` };
      }

      case 'open_panel': {
        const p = String(args.panel || '').trim();
        if (!VALID_PANELS.has(p)) return { ok: false, message: `Unknown panel "${p}".` };
        panels?.openPanel?.(p);
        return { ok: true, message: p === 'none' ? 'Closed open modals.' : `Opened ${p} panel.`, data: { panel: p } };
      }

      case 'add_indicator': {
        const id = resolveIndicatorId(args.id);
        if (!id) return { ok: false, message: `Indicator "${args.id}" not found in catalog.` };
        d.addIndicator(id);
        return { ok: true, message: `Added ${id} indicator.`, data: { id } };
      }

      case 'remove_indicator': {
        const id = resolveIndicatorId(args.id) || String(args.id || '').toUpperCase();
        const target = (d?.indicators || []).find(i => i.id.toUpperCase() === id);
        if (!target) return { ok: false, message: `${id} is not active on the chart.` };
        d.removeIndicator(target.key);
        return { ok: true, message: `Removed ${target.id} indicator.`, data: { id: target.id } };
      }

      case 'reset_indicators': {
        d.resetIndicators();
        return { ok: true, message: 'Reset indicators to defaults (EMA, VOL, RSI).' };
      }

      case 'run_ai_drawing': {
        const tool = String(args.tool || '').trim();
        if (!VALID_AI_TOOLS.has(tool)) return { ok: false, message: `Unknown AI drawing tool "${tool}".` };
        d.addAiDrawing(tool);
        return { ok: true, message: `Applied AI ${tool} overlay.`, data: { tool } };
      }

      case 'clear_drawings': {
        d.clearDrawings();
        return { ok: true, message: 'Cleared chart drawings.' };
      }

      case 'undo_drawing': {
        d.undoDrawing();
        return { ok: true, message: 'Undid last drawing.' };
      }

      case 'add_alert': {
        const side = args.side === 'below' ? 'below' : 'above';
        const price = Number(args.price);
        if (!Number.isFinite(price) || price <= 0) return { ok: false, message: 'Alert price must be a positive number.' };
        d.addAlert({ side, price, note: typeof args.note === 'string' ? args.note.slice(0, 120) : 'Quant alert' });
        return { ok: true, message: `Armed ${side} alert at ${price.toFixed(d?.decimals ?? 2)} on ${d?.symbol}.`, data: { symbol: d?.symbol, side, price } };
      }

      case 'clear_alerts': {
        d.clearAlerts();
        return { ok: true, message: 'Cleared all armed alerts.' };
      }

      case 'quote_touch': {
        if (!broker?.broker) return { ok: false, message: 'Broker is unavailable.' };
        const side = args.side === 'no_touch' ? 'no_touch' : 'touch';
        const direction = args.direction === 'below' ? 'below' : 'above';
        const pct = Number(args.barrierPct);
        const duration = Math.max(1, Math.round(Number(args.duration) || 5));
        const unit = VALID_UNITS.has(args.unit) ? args.unit : 'm';
        if (!(pct > 0 && pct <= 15)) return { ok: false, message: 'barrierPct must be between 0 and 15.' };

        const targetSym = args.symbol ? resolveSymbol(args.symbol, d?.symbols || []) : d?.symbolInfo;
        const sym = typeof targetSym === 'string' ? targetSym : targetSym?.symbol || d?.symbol;
        const dec = (typeof targetSym === 'object' ? targetSym?.decimals : null) ?? d?.decimals ?? 2;
        const market = (typeof targetSym === 'object' ? targetSym?.market : null) ?? d?.symbolInfo?.market ?? null;
        const spot = Number(d?.watch?.get?.(sym)?.price ?? (sym === d?.symbol ? d?.lastPrice : null));
        if (!(spot > 0)) return { ok: false, message: `No live price available for ${sym}.` };

        const barrier = Number(barrierFromPercent(spot, direction, pct, dec));
        const stake = Math.max(0.35, Number(args.stake) || Number(quant?.config?.stake) || 1);
        const currency = broker.state?.currency || 'USD';
        const p = await broker.quoteTouch({
          contract_type: side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
          underlying_symbol: sym,
          amount: stake,
          basis: 'stake',
          currency,
          duration,
          duration_unit: unit,
          barrier: String(barrier),
          spot,
          direction,
          decimals: dec,
          market,
        });
        const askPrice = Number(p?.ask_price) || 0;
        const payout = Number(p?.payout) || 0;
        const multiple = askPrice > 0 ? payout / askPrice : 0;
        return {
          ok: true,
          message: `Live quote for ${side === 'touch' ? 'Touch' : 'No Touch'} ${direction} ${pct}% (${duration}${unit}) on ${sym}: ${multiple.toFixed(2)}× payout (${payout.toFixed(2)} on ${askPrice.toFixed(2)}).`,
          data: {
            symbol: sym,
            barrier,
            multiple: Number(multiple.toFixed(3)),
            payout: Number(payout.toFixed(2)),
            askPrice: Number(askPrice.toFixed(2)),
            breakevenProb: multiple > 0 ? Number((1 / multiple).toFixed(4)) : null,
          },
        };
      }

      case 'place_touch_trade': {
        if (!broker?.state?.auth) {
          return { ok: false, message: 'Connect and authorize a Deriv account in the Broker panel before placing trades.' };
        }
        const isReal = broker.state.accountType === 'real';
        const allowReal = Boolean(quant?.config?.allowReal) || Boolean(args.confirmReal && runtime.source !== 'watch');
        if (isReal && !allowReal) {
          return { ok: false, message: 'Refused real-money trade: enable real trading confirmation in Quant Watch settings first.' };
        }
        if (broker.broker.openPositions().length > 0) {
          return { ok: false, message: 'A contract is already open. Waiting for settlement before placing another trade.' };
        }
        const side = args.side === 'no_touch' ? 'no_touch' : 'touch';
        const direction = args.direction === 'below' ? 'below' : 'above';
        const pct = Number(args.barrierPct);
        const duration = Math.max(1, Math.round(Number(args.duration) || 5));
        const unit = VALID_UNITS.has(args.unit) ? args.unit : 'm';
        if (!(pct > 0 && pct <= 15)) return { ok: false, message: 'barrierPct must be between 0 and 15.' };

        const stake = Math.max(0.35, Number(args.stake) || Number(quant?.config?.stake) || 1);
        const targetSym = args.symbol ? resolveSymbol(args.symbol, d?.symbols || []) : d?.symbolInfo;
        const sym = typeof targetSym === 'string' ? targetSym : targetSym?.symbol || d?.symbol;
        const dec = (typeof targetSym === 'object' ? targetSym?.decimals : null) ?? d?.decimals ?? 2;
        const market = (typeof targetSym === 'object' ? targetSym?.market : null) ?? d?.symbolInfo?.market ?? null;
        const spot = Number(d?.watch?.get?.(sym)?.price ?? (sym === d?.symbol ? d?.lastPrice : null));
        if (!(spot > 0)) return { ok: false, message: `No live spot price for ${sym}.` };

        const barrier = Number(barrierFromPercent(spot, direction, pct, dec));
        if (!Number.isFinite(barrier)) return { ok: false, message: 'Could not derive barrier from spot.' };

        // Pre-quote when a model probability & EV gate are provided so thin-edge
        // quotes are skipped quietly before sending a live buy proposal.
        if (runtime.prob != null && runtime.minEdge != null && typeof broker.quoteTouch === 'function') {
          const p = await broker.quoteTouch({
            contract_type: side === 'touch' ? 'ONETOUCH' : 'NOTOUCH',
            underlying_symbol: sym,
            amount: stake,
            basis: 'stake',
            currency: broker.state.currency || 'USD',
            duration,
            duration_unit: unit,
            barrier: String(barrier),
            spot,
            direction,
            decimals: dec,
            market,
          });
          const ask = Number(p?.ask_price) || 0;
          const payout = Number(p?.payout) || 0;
          const multiple = ask > 0 ? payout / ask : null;
          if (multiple != null) {
            const ev = Number(runtime.prob) * multiple - 1;
            const gate = Number(runtime.minEdge);
            if (ev < gate) {
              const evPct = Math.abs(ev * 100) < 0.05 ? 0 : ev * 100;
              return {
                ok: false,
                message: `Skipped ${sym}: live payout ${multiple.toFixed(2)}× gives ${evPct.toFixed(1)}% EV (below the ${(gate * 100).toFixed(0)}% gate).`,
              };
            }
          }
        }

        const order = broker.placeTouch({
          side,
          barrier,
          stake,
          duration,
          unit,
          symbol: sym,
          spot,
          direction,
          decimals: dec,
          market,
          source: 'quant',
          signal: { reason: typeof args.reason === 'string' ? args.reason.slice(0, 140) : 'Quant assistant', mode: runtime.source || 'chat' },
          prob: runtime.prob ?? null,
          minEdge: runtime.minEdge ?? null,
        });
        runtime.onTradePlaced?.({
          symbol: sym,
          side,
          direction,
          barrier,
          pct,
          duration,
          unit,
          stake,
          at: Date.now(),
          reason: args.reason || '',
          source: runtime.source || 'chat',
        });
        return {
          ok: true,
          message: `Submitted ${side === 'touch' ? 'Touch' : 'No Touch'} ${direction} ${pct}% (${duration}${unit}) on ${sym} for ${stake.toFixed(2)} ${broker.state.currency || 'USD'}.`,
          data: { order },
        };
      }

      case 'trigger_pro_scan': {
        if (!pro?.scanNow) return { ok: false, message: 'APEX Pro scanner is unavailable.' };
        pro.scanNow();
        return { ok: true, message: 'Started all-market APEX Pro scan.' };
      }

      case 'arm_pro_autotrader': {
        if (!pro) return { ok: false, message: 'APEX Pro autotrader is unavailable.' };
        if (!args.armed) {
          pro.disarm();
          return { ok: true, message: 'Disarmed APEX Pro autotrader.' };
        }
        const cfg = { ...(pro.config || {}) };
        if (Number.isFinite(Number(args.stake))) cfg.stake = Math.max(0.35, Number(args.stake));
        if (Number.isFinite(Number(args.minConfidence))) cfg.minConfidence = Number(args.minConfidence);
        if (Number.isFinite(Number(args.minEdge))) cfg.minEdge = Number(args.minEdge);
        if (['auto', 'touch', 'no_touch'].includes(args.mode)) cfg.mode = args.mode;
        if (Number.isFinite(Number(args.maxTrades))) cfg.maxTrades = Math.max(1, Math.round(Number(args.maxTrades)));
        if (Number.isFinite(Number(args.maxSessionLoss))) cfg.maxSessionLoss = Math.max(0.5, Number(args.maxSessionLoss));
        const res = pro.arm(cfg);
        return res?.ok
          ? { ok: true, message: 'Armed APEX Pro autotrader.', data: cfg }
          : { ok: false, message: res?.error || 'Could not arm APEX Pro autotrader.' };
      }

      case 'arm_pine_automation': {
        if (!automation) return { ok: false, message: 'Pine automation is unavailable.' };
        if (!args.armed) {
          automation.disarm();
          return { ok: true, message: 'Disarmed Pine automation.' };
        }
        return { ok: false, message: 'Open the Pine panel to review the script and arm Pine automation safely.' };
      }

      case 'set_quant_watch': {
        if (!quant) return { ok: false, message: 'Quant watch controller is unavailable.' };
        const patch = {};
        if (args.mode === 'watch' || args.mode === 'trade') patch.mode = args.mode;
        if (Number.isFinite(Number(args.stake))) patch.stake = Math.max(0.35, Number(args.stake));
        if (Number.isFinite(Number(args.minConfidence))) patch.minConfidence = Math.min(96, Math.max(50, Number(args.minConfidence)));
        if (Number.isFinite(Number(args.minEdge))) patch.minEdge = Math.min(0.5, Math.max(0, Number(args.minEdge)));
        if (Number.isFinite(Number(args.maxTrades))) patch.maxTrades = Math.max(1, Math.round(Number(args.maxTrades)));
        if (Number.isFinite(Number(args.maxSessionLoss))) patch.maxSessionLoss = Math.max(0.5, Number(args.maxSessionLoss));
        if (Number.isFinite(Number(args.cooldownSec))) patch.cooldownSec = Math.max(15, Math.round(Number(args.cooldownSec)));
        if (Number.isFinite(Number(args.intervalSec))) patch.intervalSec = Math.max(15, Math.round(Number(args.intervalSec)));

        if (args.armed) {
          const result = quant.arm(patch);
          return result;
        }
        quant.disarm();
        return { ok: true, message: 'Quant watch mode disarmed.' };
      }

      default:
        return { ok: false, message: `Unknown tool "${name}".` };
    }
  } catch (err) {
    return { ok: false, message: err?.message || `Tool "${name}" failed.` };
  }
}
