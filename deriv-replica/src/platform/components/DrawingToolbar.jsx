import React from 'react';
import Icon from './Icon.jsx';
import { DRAW_TOOLS } from '../overlays.js';

const COLORS = ['#2563eb', '#0d9488', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0f172a'];

export default function DrawingToolbar({ activeTool, onTool, color, onColor, magnet, onMagnet, onUndo, onClear, onOpenAi }) {
  return (
    <div className="drawbar" role="toolbar" aria-label="Drawing tools">
      <div className="drawbar__group">
        {DRAW_TOOLS.slice(0, 1).map(t => (
          <button
            key={t.id}
            type="button"
            className={`draw-btn ${activeTool === t.id ? 'is-active' : ''}`}
            onClick={() => onTool(t.id)}
            title={t.label}
          >
            <Icon name={t.icon} size={17} />
          </button>
        ))}
      </div>
      <div className="drawbar__group">
        {DRAW_TOOLS.slice(1, 8).map(t => (
          <button
            key={t.id}
            type="button"
            className={`draw-btn ${activeTool === t.id ? 'is-active' : ''}`}
            onClick={() => onTool(t.id)}
            title={t.label}
          >
            <Icon name={t.icon} size={17} />
          </button>
        ))}
      </div>
      <div className="drawbar__group">
        {DRAW_TOOLS.slice(8, 17).map(t => (
          <button
            key={t.id}
            type="button"
            className={`draw-btn ${activeTool === t.id ? 'is-active' : ''}`}
            onClick={() => onTool(t.id)}
            title={t.label}
          >
            <Icon name={t.icon} size={17} />
          </button>
        ))}
      </div>
      <div className="drawbar__group">
        {DRAW_TOOLS.slice(17).map(t => (
          <button
            key={t.id}
            type="button"
            className={`draw-btn ${activeTool === t.id ? 'is-active' : ''}`}
            onClick={() => onTool(t.id)}
            title={t.label}
          >
            <Icon name={t.icon} size={17} />
          </button>
        ))}
      </div>
      <div className="drawbar__colors" title="Drawing colour">
        {COLORS.map(c => (
          <button
            key={c}
            type="button"
            className={`color-dot ${color.toLowerCase() === c ? 'is-active' : ''}`}
            style={{ '--dot': c }}
            onClick={() => onColor(c)}
            aria-label={`Colour ${c}`}
          />
        ))}
        <label className="color-dot color-dot--custom" title="Custom colour">
          <input type="color" value={color} onChange={e => onColor(e.target.value)} aria-label="Custom drawing colour" />
        </label>
      </div>
      <div className="drawbar__group">
        <button type="button" className={`draw-btn ${magnet ? 'is-active' : ''}`} onClick={() => onMagnet(!magnet)} title="Magnet mode">
          <Icon name="magnet" size={17} />
        </button>
        <button type="button" className="draw-btn" onClick={onUndo} title="Undo last drawing"><Icon name="undo" size={17} /></button>
        <button type="button" className="draw-btn" onClick={onClear} title="Clear drawings"><Icon name="trash" size={17} /></button>
      </div>
      <button type="button" className="draw-btn draw-btn--ai" onClick={onOpenAi} title="AI drawing tools">
        <Icon name="sparkles" size={17} />
      </button>
    </div>
  );
}
