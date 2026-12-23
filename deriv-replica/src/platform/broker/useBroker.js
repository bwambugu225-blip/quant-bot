import React from 'react';
import { DerivBroker } from './derivBroker.js';

let singleton = null;

export function getBroker() {
  if (!singleton) singleton = new DerivBroker();
  return singleton;
}

export function useBroker() {
  const broker = getBroker();
  const [state, setState] = React.useState(broker.state);

  React.useEffect(() => {
    const unsubscribe = broker.subscribe(next => setState(next));
    broker.restore();
    return unsubscribe;
  }, [broker]);

  return {
    broker,
    state,
    connectOAuth: mode => broker.connectOAuth(mode),
    connectToken: token => broker.connectToken(token),
    logout: () => broker.logout(),
    switchAccount: id => broker.switchAccount(id),
    switchAccountType: type => broker.switchAccountType(type),
    topUpDemo: amount => broker.topUpDemo(amount),
    quoteTouch: fields => broker.quoteTouch(fields),
    placeTouch: fields => broker.placeTouch(fields),
    placeRiseFall: fields => broker.placeRiseFall(fields),
    placeMultiplier: fields => broker.placeMultiplier(fields),
    closePosition: id => broker.closePosition(id),
    getTouchBounds: symbol => broker.getTouchBounds(symbol),
    cachedTouchBounds: symbol => broker.cachedTouchBounds(symbol),
  };
}
