// Deterministic desk scanner. The AI reads the selected chart; this scanner keeps
// a cheap price-action watch over the rest of the catalogue so the trader can
// see where a confirmed or armed setup is forming without spending API calls.
const STATE_BONUS = { confirmed: 24, armed: 12, late: -8, wait: 0 };

export function scoreSetup(setup) {
  if (!setup || !setup.bias || setup.state === 'wait') return null;
  const quality = Math.max(0, Math.min(100, Number(setup.quality) || 0));
  const score = quality + (STATE_BONUS[setup.state] ?? 0);
  return {
    sym: setup.sym,
    name: setup.name,
    state: setup.state,
    bias: setup.bias,
    quality,
    score: Math.max(0, Math.min(100, Math.round(score))),
    reason: setup.reason || '',
    price: setup.price ?? null,
  };
}

export function rankSetups(rows, limit = 5) {
  return (rows || [])
    .map(row => scoreSetup(row))
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, Math.max(1, limit));
}
