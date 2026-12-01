import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SYMBOLS, SYMBOL_GROUPS, pipSize, modesFor, multiplierPresets, touchPresets, symbolInfo,
  barrierDecimals, defaultTouchPct, minStakeUsd,
} from '../src/lib/symbols.js';

test('the catalogue covers every supported asset class', () => {
  const count = id => SYMBOLS.filter(s => s.group === id).length;
  assert.equal(SYMBOLS.length, 61);
  assert.equal(count('forex'), 25);
  assert.equal(count('commodities'), 2);
  assert.equal(count('indices'), 12);
  assert.equal(count('crypto'), 2);
  assert.deepEqual(SYMBOL_GROUPS.slice(0, 4).map(g => g.id), ['forex', 'commodities', 'indices', 'crypto']);
});

test('price precision follows Deriv pip sizes', () => {
  assert.equal(pipSize('frxEURUSD'), 5);
  assert.equal(pipSize('frxUSDJPY'), 3);
  assert.equal(pipSize('frxXAUUSD'), 2);
  assert.equal(pipSize('OTC_SPC'), 2);
  assert.equal(pipSize('cryBTCUSD'), 3);
  assert.equal(pipSize('cryETHUSD'), 5);
});

test('contract modes follow what each venue family lists', () => {
  assert.deepEqual(modesFor('R_75'), ['touch', 'multiplier']);
  assert.deepEqual(modesFor('frxEURUSD'), ['touch', 'multiplier']);
  assert.deepEqual(modesFor('frxXAUUSD'), ['touch', 'multiplier']);
  assert.deepEqual(modesFor('OTC_SPC'), ['touch']);
  assert.deepEqual(modesFor('cryBTCUSD'), ['multiplier']);
  assert.equal(symbolInfo('cryBTCUSD').name, 'BTC/USD');
});

test('multiplier ladders and touch expiries match the asset class', () => {
  assert.deepEqual(multiplierPresets('R_75'), [50, 100, 200, 300, 500]);
  assert.deepEqual(multiplierPresets('frxEURUSD'), [100, 200, 300, 500, 800]);
  assert.deepEqual(touchPresets('R_75')[0], [2, 'm', '2m']);
  assert.deepEqual(touchPresets('frxEURUSD')[0], [1, 'd', '1d']);
  assert.deepEqual(touchPresets('frxXAUUSD')[0], [1, 'd', '1d']);
  assert.deepEqual(touchPresets('OTC_SPC')[0], [7, 'd', '7d']);
});


test('the added 1s volatility markets offer both manual modes', () => {
  assert.deepEqual(modesFor('1HZ15V'), ['touch', 'multiplier']);
  assert.deepEqual(modesFor('1HZ30V'), ['touch', 'multiplier']);
});

test('venue minimum and barrier precision follow the market family', () => {
  assert.equal(minStakeUsd('R_75'), 0.35);
  assert.equal(minStakeUsd('frxEURUSD'), 0.5);
  assert.equal(minStakeUsd('frxEURUSD', 'multiplier'), 1);
  assert.equal(barrierDecimals('OTC_SPC'), 0);
  assert.equal(barrierDecimals('frxEURUSD'), 5);
  assert.equal(defaultTouchPct('R_75'), 0.25);
  assert.equal(defaultTouchPct('frxEURUSD'), 0.5);
  assert.equal(defaultTouchPct('1HZ15V'), 0.25);
});
