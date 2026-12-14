import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelOutcome, captureAmount, checkContent, euro, parseEuro, platformFee, redactContacts } from './rules.ts';

test('capture: receipt plus fee, never beyond the authorized budget', () => {
  assert.deepEqual(captureAmount({ receiptCents: 4250, budgetCents: 9000, feeCents: 500 }), { products: 4250, total: 4750 });
  assert.deepEqual(captureAmount({ receiptCents: 9500, budgetCents: 9000, feeCents: 500 }), { products: 9000, total: 9500 });
  assert.deepEqual(captureAmount({ receiptCents: null, budgetCents: 0, feeCents: 400 }), { products: 0, total: 400 });
});

test('platform fee rounds to the cent', () => {
  assert.equal(platformFee(450, 10), 45);
  assert.equal(platformFee(555, 10), 56);
});

test('cancellations follow the spec table', () => {
  assert.deepEqual(cancelOutcome('open', 'owner', false), { charge: 'none', next: 'cancelled' });
  assert.deepEqual(cancelOutcome('assigned', 'owner', false), { charge: 'none', next: 'cancelled' });
  assert.deepEqual(cancelOutcome('in_progress', 'owner', false), { charge: 'fee', next: 'cancelled' });
  assert.deepEqual(cancelOutcome('in_progress', 'owner', true), { charge: 'receipt_and_fee', next: 'cancelled' });
  assert.deepEqual(cancelOutcome('in_progress', 'runner', false), { charge: 'none', next: 'open' });
  assert.equal(cancelOutcome('in_progress', 'runner', true), null);
  assert.equal(cancelOutcome('delivered', 'owner', true), null);
});

test('content filter blocks prohibited and age-restricted items', () => {
  assert.deepEqual(checkContent('Spesa', 'latte, pane, uova'), { ok: true });
  const cig = checkContent('Tabaccheria', 'un pacchetto di sigarette');
  assert.equal(cig.ok, false);
  assert.equal(cig.ok === false && cig.reason, 'age_restricted');
  const rx = checkContent('Farmacia', 'farmaco con ricetta del medico');
  assert.equal(rx.ok === false && rx.reason, 'prohibited');
  // Whole words only: "armadio" is not "arma", "vinile" is not "vino".
  assert.deepEqual(checkContent('Ikea', 'ritirare un armadio e un disco in vinile'), { ok: true });
  assert.equal(checkContent('Enoteca', 'due bottiglie di vino').ok, false);
});

test('euro formatting and parsing', () => {
  assert.equal(euro(1250), '12,50 €');
  assert.equal(euro(5), '0,05 €');
  assert.equal(parseEuro('12,5'), 1250);
  assert.equal(parseEuro('7'), 700);
  assert.equal(parseEuro('3.05 €'), 305);
  assert.equal(parseEuro('abc'), null);
});

test('contacts are hidden before acceptance', () => {
  assert.equal(redactContacts('scrivimi a mario@example.com'), 'scrivimi a [email nascosta]');
  assert.equal(redactContacts('chiama il 333 123 4567 grazie'), 'chiama il [numero nascosto] grazie');
});
