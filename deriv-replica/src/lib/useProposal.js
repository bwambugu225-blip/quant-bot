import { useEffect, useRef, useState } from 'react';

// Full proposal for products whose value is not a payout (Multipliers return
// payout 0 and carry commission + a stop-out level instead). The public socket
// can price these without a login, same as the Touch payout quotes.
export function useProposal(client, fields, deps) {
  const [result, setResult] = useState({ status: 'idle', proposal: null, error: null });
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  useEffect(() => {
    if (!fields) { setResult({ status: 'idle', proposal: null, error: null }); return undefined; }
    let alive = true;
    let timer;
    setResult({ status: 'quoting', proposal: null, error: null });
    const attempt = () => {
      if (!alive) return;
      const reqId = client.requestProposal(fieldsRef.current, msg => {
        if (!alive) return;
        if (msg?.error) setResult({ status: 'error', proposal: null, error: msg.error.message || 'No quote' });
        else if (msg?.proposal) setResult({ status: 'ok', proposal: msg.proposal, error: null });
        else setResult({ status: 'error', proposal: null, error: 'No quote' });
      });
      if (reqId == null) timer = setTimeout(attempt, 500);
    };
    timer = setTimeout(attempt, 100);
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return result;
}
