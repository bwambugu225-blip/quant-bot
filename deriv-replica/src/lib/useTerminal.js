import { useEffect, useRef, useState, useCallback } from 'react';
import { Terminal } from './terminal.js';
import { DerivClient } from './derivClient.js';
import { beginOAuth, ensureAccessToken, readOAuthSession, clearOAuthSession } from './oauth.js';

// Wires the Terminal to React. One Terminal + DerivClient per app instance,
// kept in a ref so re-renders never recreate the socket or lose the state.
export function useTerminal() {
  const terminalRef = useRef(null);
  const clientRef = useRef(null);
  const [state, setState] = useState(null);
  const [tick, setTick] = useState(null);
  const [logs, setLogs] = useState([]);
  const [toast, setToast] = useState(null);
  const [health, setHealth] = useState(null);

  if (!terminalRef.current) {
    terminalRef.current = new Terminal();
    clientRef.current = new DerivClient();
    terminalRef.current.attach(clientRef.current);
  }

  useEffect(() => {
    const terminal = terminalRef.current;
    const client = clientRef.current;
    const onState = () => setState(terminal.snapshot());
    const onTick = t => setTick(t);
    const onLog = entry => setLogs(ls => [...ls, entry].slice(-300));
    const onToast = data => {
      setToast(data);
      setTimeout(() => setToast(t => (t === data ? null : t)), 2600);
    };
    terminal.on('state', onState);
    terminal.on('tick', onTick);
    terminal.on('log', onLog);
    terminal.on('toast', onToast);
    terminal.restoreDesk();
    setState(terminal.snapshot());

    // Boot the public market feed immediately — live data needs no login.
    client.connectMarket();
    restoreSession(client);

    const pollHealth = () => setHealth(client.marketHealth());
    pollHealth();
    const healthTimer = setInterval(pollHealth, 1000);
    const keepAlive = setInterval(() => keepSessionAlive(client), 60000);
    return () => {
      clearInterval(healthTimer);
      clearInterval(keepAlive);
      // Sockets stay alive across HMR; stop only on a real unmount.
    };
  }, []);

  const login = useCallback(async token => {
    await clientRef.current.authorize(token.trim(), { authMode: 'pat' });
    try { localStorage.setItem('deriv_token', token.trim()); } catch (e) { /* ignore */ }
  }, []);

  const loginWithOAuth = useCallback((mode = 'login') => beginOAuth(mode), []);

  const logout = useCallback(() => {
    clientRef.current.close();
    clearOAuthSession();
    try { localStorage.removeItem('deriv_token'); } catch (e) { /* ignore */ }
    setState(terminalRef.current.snapshot());
  }, []);

  const switchAccount = useCallback(id => clientRef.current.switchAccount(id), []);
  const switchAccountType = useCallback(type => clientRef.current.switchAccountType(type), []);

  return {
    terminal: terminalRef.current, client: clientRef.current, state, tick, logs, toast, health,
    login, loginWithOAuth, logout, switchAccount, switchAccountType,
  };
}

// Reconnect a saved session on load. OAuth sessions refresh in place; a pasted
// PAT is the fallback. Failures are retried, never treated as a logout.
function restoreSession(client) {
  const oauth = readOAuthSession();
  if (oauth?.access_token) {
    ensureAccessToken()
      .then(token => {
        if (!token) return;
        client.authorize(token, { authMode: 'oauth', tokenProvider: ensureAccessToken })
          .catch(err => client.emit('log', { t: `[AUTH] Session reconnect failed: ${err.message} — retrying`, k: 'w' }));
      })
      .catch(() => client.emit('log', { t: '[AUTH] Token refresh deferred — will retry', k: 'w' }));
    return;
  }
  let saved = null;
  try { saved = localStorage.getItem('deriv_token'); } catch (e) { /* ignore */ }
  if (saved) {
    client.authorize(saved, { authMode: 'pat' })
      .catch(() => client.emit('log', { t: '[AUTH] Token reconnect failed — will retry', k: 'w' }));
  }
}

function keepSessionAlive(client) {
  if (!client.token) return;
  if (client._tokenProvider) {
    ensureAccessToken()
      .then(fresh => { if (fresh) client.token = fresh; })
      .catch(() => { /* keep the current token; the next REST call retries */ });
  }
  if (!client.auth && !client._closing) client._scheduleRecon(true);
}
