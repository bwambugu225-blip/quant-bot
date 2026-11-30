import { useEffect, useRef, useState } from 'react';

// Live payout for the manual trade desk. Deriv quotes an accurate payout for a
// proposal, so ask the public gateway and refresh when the market or stake
// changes. A short debounce keeps the socket calm while the user is typing.
//
// Returns `undefined` while a quote is pending, `null` when the venue rejected
// the proposal, and the payout number when one is available — so the UI can
// tell "quoting" from "no quote".
export function usePayout(client, fields, deps) {
  const [payout, setPayout] = useState(undefined);
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;

  useEffect(() => {
    if (!fields) { setPayout(undefined); return undefined; }
    let alive = true;
    let timer;
    // The public socket may still be connecting on first render, so retry until
    // the request is actually sent.
    const attempt = () => {
      if (!alive) return;
      const reqId = client.requestPayout(fieldsRef.current, res => {
        if (alive) setPayout(res ? res.payout : null);
      });
      if (reqId == null) timer = setTimeout(attempt, 500);
    };
    timer = setTimeout(attempt, 100);
    return () => { alive = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return payout;
}
