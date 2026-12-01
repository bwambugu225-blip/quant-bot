import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURRENCY, DEFAULT_STAKE, USD_KES, addComma, toKes, kes, money, stakeLabel,
  convert, fmtCurrency, roundMoney, DISPLAY_CURRENCIES, venueMin,
} from '../src/lib/format.js';
import { buildTouchProposal } from '../src/lib/contracts.js';
import { Terminal } from '../src/lib/terminal.js';

test('the terminal currency is KES and the default stake is 0.35', () => {
  assert.equal(CURRENCY, 'KES');
  assert.equal(DEFAULT_STAKE, 0.35);
});

test('addComma fixes the decimals and groups thousands', () => {
  assert.equal(addComma(1234.5), '1,234.50');
  assert.equal(addComma(0), '0.00');
  assert.equal(addComma(7, 0), '7');
});

test('toKes converts a USD figure at the display rate', () => {
  assert.equal(toKes(1), USD_KES);
  assert.equal(toKes(0.35), 0.35 * USD_KES);
});

test('kes formats an amount already in shillings, sign leading the code', () => {
  assert.equal(kes(0.35), 'KES 0.35');
  assert.equal(kes(1234.5), 'KES 1,234.50');
  assert.equal(kes(-12.5), '-KES 12.50');
});

test('money shows a KES account as-is and converts any other account', () => {
  assert.equal(money(1000, 'KES'), 'KES 1,000.00');
  assert.equal(money(10, 'USD'), kes(toKes(10)));
});

test('stakeLabel names the currency', () => {
  assert.equal(stakeLabel(), 'Stake (KES)');
  assert.equal(stakeLabel('Amount'), 'Amount (KES)');
  assert.equal(stakeLabel('Stake', 'USD'), 'Stake (USD)');
});

test('convert round-trips between the two display currencies', () => {
  assert.deepEqual(DISPLAY_CURRENCIES, ['KES', 'USD']);
  assert.equal(convert(1, 'USD', 'KES'), USD_KES);
  assert.equal(convert(USD_KES, 'KES', 'USD'), 1);
  assert.equal(convert(5, 'USD', 'USD'), 5);
  assert.equal(roundMoney(1.239, 'USD'), 1.24);
});

test('the venue minimum follows the product and market family', () => {
  assert.equal(venueMin('USD'), 0.35);
  assert.equal(venueMin('KES'), 45.5);
  assert.equal(venueMin('USD', 'multiplier'), 1);
  assert.equal(venueMin('KES', 'multiplier'), 130);
  assert.equal(venueMin('USD', 'touch', 'forex'), 0.5);
  assert.equal(venueMin('KES', 'touch', 'indices'), 65);
});

test('money can present an account figure in either display currency', () => {
  assert.equal(money(1000, 'KES', 'KES'), 'KES 1,000.00');
  assert.equal(money(10, 'USD', 'USD'), 'USD 10.00');
  assert.equal(money(10, 'USD', 'KES'), `KES ${addComma(10 * USD_KES)}`);
  assert.equal(fmtCurrency(-3.5, 'USD'), '-USD 3.50');
});

test('a touch proposal defaults to KES and honours an explicit account currency', () => {
  const order = { side: 'touch', barrier: 1234.56, stake: 0.35, duration: 5, unit: 'm', symbol: 'R_100' };
  const kesProposal = buildTouchProposal(order);
  assert.equal(kesProposal.currency, 'KES');
  assert.equal(kesProposal.amount, 0.35);
  assert.equal(kesProposal.basis, 'stake');
  assert.equal(kesProposal.barrier, '1234.56');
  assert.equal(kesProposal.duration_unit, 'm');

  const usdProposal = buildTouchProposal({ ...order, currency: 'USD' });
  assert.equal(usdProposal.currency, 'USD');
});

test('the terminal trades in the account currency, defaulting to KES', () => {
  const terminal = new Terminal();
  assert.equal(terminal.accountCurrency(), CURRENCY);
  assert.equal(terminal.snapshot().currency, CURRENCY);

  terminal.client = { accountId: 'CR1', currency: 'USD', auth: true };
  terminal.accounts = [{ account: 'CR1', currency: 'USD' }];
  assert.equal(terminal.accountCurrency(), 'USD');
  assert.equal(terminal.snapshot().currency, 'USD');
  assert.equal(terminal.quoteCurrency(), 'USD');

  terminal.client = null;
  assert.equal(terminal.quoteCurrency(), 'USD');
});
