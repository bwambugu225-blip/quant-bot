// Extra drawing tools registered on top of KLineChart's built-ins. The built-in
// set covers lines, channels, fibonacci and annotations; these add the shapes a
// discretionary chartist expects: box, circle, text, arrow, measure and the
// long/short position planner.
import { registerOverlay } from 'klinecharts';

let installed = false;

const GREEN = '#16a34a';
const RED = '#dc2626';
const BLUE = '#2563eb';

function rectFrom(a, b) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

function arrowHead(a, b, size = 11) {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const spread = 0.48;
  return [
    { x: b.x - size * Math.cos(angle - spread), y: b.y - size * Math.sin(angle - spread) },
    b,
    { x: b.x - size * Math.cos(angle + spread), y: b.y - size * Math.sin(angle + spread) },
  ];
}

export function installOverlays() {
  if (installed) return;
  installed = true;

  registerOverlay({
    name: 'rect',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length < 2) return [];
      return [{
        type: 'rect',
        attrs: rectFrom(coordinates[0], coordinates[1]),
        styles: { style: 'stroke_fill' },
      }];
    },
  });

  registerOverlay({
    name: 'circle',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length < 2) return [];
      const a = coordinates[0];
      const b = coordinates[1];
      return [{
        type: 'circle',
        attrs: {
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          r: Math.max(3, Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 2),
        },
        styles: { style: 'stroke_fill' },
      }];
    },
  });

  registerOverlay({
    name: 'triangle',
    totalStep: 4,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length < 3) return [];
      return [{
        type: 'polygon',
        attrs: { coordinates: coordinates.slice(0, 3) },
        styles: { style: 'stroke_fill' },
      }];
    },
  });

  registerOverlay({
    name: 'text',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (!coordinates.length) return [];
      const data = overlay.extendData;
      const value = typeof data === 'string' ? data : data?.text || 'Text';
      const color = overlay.styles?.text?.color || BLUE;
      return [{
        type: 'text',
        attrs: { x: coordinates[0].x, y: coordinates[0].y, text: value, align: 'left', baseline: 'middle' },
        styles: { color, size: overlay.styles?.text?.size || 12, backgroundColor: 'rgba(255,255,255,0.82)' },
      }];
    },
  });

  registerOverlay({
    name: 'arrow',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length < 2) return [];
      const [a, b] = coordinates;
      return [
        { type: 'line', attrs: { coordinates: [a, b] } },
        { type: 'line', attrs: { coordinates: arrowHead(a, b) } },
      ];
    },
  });

  registerOverlay({
    name: 'measure',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (coordinates.length < 2) return [];
      const [a, b] = coordinates;
      const p1 = overlay.points?.[0];
      const p2 = overlay.points?.[1];
      const delta = Number(p2?.value) - Number(p1?.value);
      const pct = Number(p1?.value) ? (delta / Number(p1.value)) * 100 : 0;
      const color = delta >= 0 ? GREEN : RED;
      const text = `${delta >= 0 ? '+' : ''}${delta.toFixed(4)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 8 };
      return [
        { type: 'line', attrs: { coordinates: [a, b] }, styles: { style: 'dashed', color } },
        {
          type: 'text',
          attrs: { x: mid.x, y: mid.y, text, align: 'center', baseline: 'bottom' },
          styles: { color, size: 11, backgroundColor: 'rgba(255,255,255,0.9)' },
        },
      ];
    },
  });

  const positionTool = (name, short) => {
    registerOverlay({
      name,
      totalStep: 4,
      needDefaultPointFigure: true,
      needDefaultXAxisFigure: false,
      needDefaultYAxisFigure: true,
      createPointFigures: ({ coordinates, bounding }) => {
        if (coordinates.length < 3) return [];
        const entry = coordinates[0];
        const stop = coordinates[1];
        const target = coordinates[2];
        const left = entry.x;
        const width = Math.max(24, bounding.width - left);
        const profitTop = Math.min(entry.y, target.y);
        const profitHeight = Math.abs(target.y - entry.y);
        const lossTop = Math.min(entry.y, stop.y);
        const lossHeight = Math.abs(stop.y - entry.y);
        return [
          {
            type: 'rect',
            attrs: { x: left, y: profitTop, width, height: profitHeight },
            styles: { style: 'stroke_fill', color: 'rgba(22,163,74,0.12)', borderColor: GREEN, borderSize: 1 },
          },
          {
            type: 'rect',
            attrs: { x: left, y: lossTop, width, height: lossHeight },
            styles: { style: 'stroke_fill', color: 'rgba(220,38,38,0.10)', borderColor: RED, borderSize: 1 },
          },
          {
            type: 'text',
            attrs: { x: left + 6, y: profitTop + 4, text: short ? 'Target (short)' : 'Target', align: 'left', baseline: 'top' },
            styles: { color: GREEN, size: 10 },
          },
          {
            type: 'text',
            attrs: { x: left + 6, y: lossTop + lossHeight - 4, text: short ? 'Stop (short)' : 'Stop', align: 'left', baseline: 'bottom' },
            styles: { color: RED, size: 10 },
          },
          {
            type: 'text',
            attrs: { x: left + 6, y: entry.y - 4, text: 'Entry', align: 'left', baseline: 'bottom' },
            styles: { color: '#334155', size: 10 },
          },
        ];
      },
    });
  };
  positionTool('longPosition', false);
  positionTool('shortPosition', true);
}

export const DRAW_TOOLS = Object.freeze([
  { id: 'cursor', label: 'Cursor', icon: 'cursor', hint: 'Select, move and edit drawings.' },
  { id: 'trend', label: 'Trend line', overlay: 'segment', icon: 'trend', hint: 'Two-point trend line.' },
  { id: 'ray', label: 'Ray', overlay: 'rayLine', icon: 'ray', hint: 'Trend line extended to the right.' },
  { id: 'hline', label: 'Horizontal line', overlay: 'horizontalStraightLine', icon: 'hline', hint: 'Horizontal level across the chart.' },
  { id: 'hray', label: 'Horizontal ray', overlay: 'horizontalRayLine', icon: 'hray', hint: 'Horizontal level to the right.' },
  { id: 'vline', label: 'Vertical line', overlay: 'verticalStraightLine', icon: 'vline', hint: 'Vertical time marker.' },
  { id: 'channel', label: 'Parallel channel', overlay: 'priceChannelLine', icon: 'channel', hint: 'Trend line plus a parallel bound.' },
  { id: 'fib', label: 'Fibonacci retracement', overlay: 'fibonacciLine', icon: 'fib', hint: 'Retracement levels between two pivots.' },
  { id: 'rect', label: 'Rectangle', overlay: 'rect', icon: 'rect', hint: 'Box a price range.' },
  { id: 'circle', label: 'Circle', overlay: 'circle', icon: 'circle', hint: 'Circle a price cluster.' },
  { id: 'triangle', label: 'Triangle', overlay: 'triangle', icon: 'triangle', hint: 'Three-point pattern.' },
  { id: 'arrow', label: 'Arrow', overlay: 'arrow', icon: 'arrow', hint: 'Directional annotation.' },
  { id: 'text', label: 'Text', overlay: 'text', icon: 'text', hint: 'Place a text note.' },
  { id: 'measure', label: 'Measure', overlay: 'measure', icon: 'measure', hint: 'Measure price and percentage change.' },
  { id: 'long', label: 'Long position', overlay: 'longPosition', icon: 'long', hint: 'Entry, stop and target planner.' },
  { id: 'short', label: 'Short position', overlay: 'shortPosition', icon: 'short', hint: 'Entry, stop and target planner.' },
  { id: 'brush', label: 'Brush', overlay: 'brush', icon: 'brush', hint: 'Freehand mark-up.' },
  { id: 'annotation', label: 'Annotation', overlay: 'simpleAnnotation', icon: 'note', hint: 'Pinned note with a leader line.' },
  { id: 'tag', label: 'Price tag', overlay: 'simpleTag', icon: 'tag', hint: 'Full-width level with a price tag.' },
]);
