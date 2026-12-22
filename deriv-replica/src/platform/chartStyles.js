export const CHART_TYPES = Object.freeze([
  { id: 'candle_solid', label: 'Candles' },
  { id: 'candle_stroke', label: 'Hollow candles' },
  { id: 'ohlc', label: 'OHLC bars' },
  { id: 'area', label: 'Area' },
  { id: 'heikin', label: 'Heikin Ashi' },
]);

const PALETTE_LIGHT = ['#2563eb', '#d97706', '#16a34a', '#7c3aed', '#dc2626', '#0891b2'];
const PALETTE_DARK = ['#60a5fa', '#fbbf24', '#4ade80', '#c084fc', '#f87171', '#22d3ee'];

export function chartStyles(theme = 'light', chartType = 'candle_solid') {
  const dark = theme === 'dark';
  const c = dark ? {
    bg: '#0b1220',
    panel: '#111a2c',
    grid: '#1c2a42',
    gridSoft: '#152238',
    text: '#e2e8f0',
    dim: '#94a3b8',
    line: '#24344f',
    up: '#22c55e',
    down: '#f43f5e',
    flat: '#94a3b8',
    cross: '#64748b',
    tipBg: '#0f1a2c',
    tipBorder: '#263853',
  } : {
    bg: '#ffffff',
    panel: '#ffffff',
    grid: '#e9eef5',
    gridSoft: '#f2f5f9',
    text: '#0f172a',
    dim: '#64748b',
    line: '#dfe5ee',
    up: '#16a34a',
    down: '#dc2626',
    flat: '#64748b',
    cross: '#94a3b8',
    tipBg: '#ffffff',
    tipBorder: '#e2e8f0',
  };
  const palette = dark ? PALETTE_DARK : PALETTE_LIGHT;
  return {
    grid: {
      show: true,
      horizontal: { color: c.gridSoft, size: 1, style: 'solid' },
      vertical: { color: c.gridSoft, size: 1, style: 'solid' },
    },
    candle: {
      type: chartType === 'heikin' ? 'candle_solid' : chartType,
      bar: {
        upColor: c.up,
        downColor: c.down,
        noChangeColor: c.flat,
        upBorderColor: c.up,
        downBorderColor: c.down,
        noChangeBorderColor: c.flat,
        upWickColor: c.up,
        downWickColor: c.down,
        noChangeWickColor: c.flat,
      },
      area: {
        lineSize: 2,
        lineColor: c.up,
        smooth: true,
        backgroundColor: dark ? 'rgba(34,197,94,0.12)' : 'rgba(22,163,74,0.08)',
        point: { show: false },
      },
      priceMark: {
        show: true,
        high: { show: true, color: c.dim, textSize: 10 },
        low: { show: true, color: c.dim, textSize: 10 },
        last: {
          show: true,
          upColor: c.up,
          downColor: c.down,
          noChangeColor: c.flat,
          line: { show: true, style: 'dashed', size: 1, dashedValue: [3, 3] },
          text: { show: true, color: '#ffffff', size: 10, backgroundColor: c.up },
        },
      },
      tooltip: {
        showRule: 'follow_cross',
        showType: 'standard',
        text: { color: c.text, size: 11 },
        title: { show: true, color: c.text, size: 11 },
        legend: { color: c.dim, size: 11 },
        rect: { position: 'fixed', color: c.tipBg, borderColor: c.tipBorder, borderSize: 1, borderRadius: 6, paddingLeft: 8, paddingRight: 8, paddingTop: 6, paddingBottom: 6 },
      },
    },
    indicator: {
      ohlc: { upColor: c.up, downColor: c.down, noChangeColor: c.flat },
      bars: [{ upColor: c.up, downColor: c.down, noChangeColor: c.flat }],
      lines: palette.map(color => ({ color, size: 1.4, style: 'solid' })),
      circles: [{ color: c.up, borderColor: c.up, borderSize: 1 }],
      lastValueMark: { show: false },
      tooltip: {
        showRule: 'always',
        showType: 'standard',
        text: { color: c.text, size: 11 },
        title: { show: true, showName: true, showParams: true, color: c.dim, size: 10 },
        legend: { color: c.dim, size: 10 },
      },
    },
    xAxis: {
      show: true,
      size: 24,
      axisLine: { show: true, color: c.line, size: 1 },
      tickLine: { show: true, color: c.line, size: 1, length: 3 },
      tickText: { show: true, color: c.dim, size: 10, weight: 400 },
    },
    yAxis: {
      show: true,
      size: 'auto',
      axisLine: { show: true, color: c.line, size: 1 },
      tickLine: { show: true, color: c.line, size: 1, length: 3 },
      tickText: { show: true, color: c.dim, size: 10, weight: 400 },
    },
    separator: { size: 1, color: c.line, fill: true, activeBackgroundColor: dark ? 'rgba(96,165,250,0.1)' : 'rgba(37,99,235,0.06)' },
    crosshair: {
      show: true,
      horizontal: {
        show: true,
        line: { show: true, style: 'dashed', color: c.cross, size: 1, dashedValue: [4, 4] },
        text: { show: true, color: '#ffffff', size: 10, backgroundColor: dark ? '#334155' : '#475569' },
      },
      vertical: {
        show: true,
        line: { show: true, style: 'dashed', color: c.cross, size: 1, dashedValue: [4, 4] },
        text: { show: true, color: '#ffffff', size: 10, backgroundColor: dark ? '#334155' : '#475569' },
      },
    },
    overlay: {
      point: { color: '#2563eb', borderColor: '#ffffff', borderSize: 1, radius: 4, activeColor: '#1d4ed8', activeBorderColor: '#ffffff', activeBorderSize: 2, activeRadius: 5 },
      line: { style: 'solid', color: '#2563eb', size: 2, dashedValue: [4, 4] },
      rect: { style: 'stroke_fill', color: 'rgba(37,99,235,0.08)', borderColor: '#2563eb', borderSize: 1, borderStyle: 'solid', borderDashedValue: [4, 4] },
      polygon: { style: 'stroke_fill', color: 'rgba(37,99,235,0.08)', borderColor: '#2563eb', borderSize: 1, borderStyle: 'solid', borderDashedValue: [4, 4] },
      circle: { style: 'stroke_fill', color: 'rgba(37,99,235,0.08)', borderColor: '#2563eb', borderSize: 1, borderStyle: 'solid', borderDashedValue: [4, 4] },
      arc: { style: 'solid', color: '#2563eb', size: 1, dashedValue: [4, 4] },
      text: { color: c.text, size: 12, family: 'Inter, sans-serif', weight: 500, backgroundColor: dark ? 'rgba(15,26,44,0.86)' : 'rgba(255,255,255,0.86)', paddingLeft: 4, paddingTop: 2, paddingRight: 4, paddingBottom: 2 },
    },
  };
}
