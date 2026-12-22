import React from 'react';
import Icon from './Icon.jsx';

const ICONS = { ok: 'check', warn: 'warning', error: 'warning', alert: 'bell', info: 'info' };

export default function Toast({ toast }) {
  if (!toast) return null;
  return (
    <div className={`toast toast--${toast.kind || 'ok'}`} role="status">
      <Icon name={ICONS[toast.kind] || 'check'} size={16} />
      <span>{toast.text}</span>
    </div>
  );
}
