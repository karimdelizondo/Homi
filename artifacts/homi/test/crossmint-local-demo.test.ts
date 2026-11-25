import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceCrossmintLocalDemo,
  cancelCrossmintLocalDemo,
  crossmintLocalDemoLabel,
  initialCrossmintLocalDemo,
} from '../src/lib/crossmint-local-demo';

test('local demo advances only through explicitly simulated steps', () => {
  const queued = advanceCrossmintLocalDemo(initialCrossmintLocalDemo);
  assert.equal(queued.status, 'queued');
  const running = advanceCrossmintLocalDemo(queued);
  assert.equal(running.status, 'running');
  const question = advanceCrossmintLocalDemo(running);
  assert.equal(question.status, 'awaiting_input');
  assert.equal(advanceCrossmintLocalDemo(question).status, 'awaiting_input');
  const paymentBlocked = advanceCrossmintLocalDemo(question, 'pickup');
  assert.deepEqual(paymentBlocked, { status: 'payment_blocked', selectedOption: 'pickup' });
  assert.equal(advanceCrossmintLocalDemo(paymentBlocked, 'standard').status, 'payment_blocked');
});

test('local demo cancellation and labels never imply a merchant order', () => {
  const running = advanceCrossmintLocalDemo(advanceCrossmintLocalDemo(initialCrossmintLocalDemo));
  assert.equal(cancelCrossmintLocalDemo(running).status, 'cancelled');
  assert.equal(cancelCrossmintLocalDemo(initialCrossmintLocalDemo).status, 'idle');
  assert.match(crossmintLocalDemoLabel('payment_blocked'), /Simulated: stopped at payment/);
  assert.match(crossmintLocalDemoLabel('cancelled'), /Simulated: cancelled/);
});
