import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const purchases = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
const agent = readFileSync(new URL('../src/pages/purchasing-agent.tsx', import.meta.url), 'utf8');

test('simulated-purchase feedback is emitted from the successful record callback only', () => {
  const simulationHandler = purchases.slice(
    purchases.indexOf('const record ='),
    purchases.indexOf('const contribution ='),
  );
  assert.match(simulationHandler, /onSuccess: async \(result, variables\) =>/);
  assert.match(simulationHandler, /playSound\('simulated-purchase'/);
  assert.doesNotMatch(simulationHandler, /onError:[\s\S]*playSound\('simulated-purchase'/);
});

test('Stripe contribution return and reconciliation do not play financial-success sounds', () => {
  const paymentHandler = purchases.slice(
    purchases.indexOf('const contribution ='),
    purchases.indexOf('return ('),
  );
  assert.doesNotMatch(paymentHandler, /playSound\(/);
  assert.match(paymentHandler, /Stripe confirmed your sandbox contribution/);
});

test('pending purchase and assistant actions disable repeated submissions', () => {
  assert.match(purchases, /disabled=\{decision\.isPending\}/);
  assert.match(purchases, /disabled=\{record\.isPending \|\| !purchases\.data\?\.contributionsEnabled \|\| !contributionReadiness\.ready\}/);
  assert.match(agent, /disabled=\{requestMutation\.isPending/);
  assert.match(agent, /disabled=\{submitMutation\.isPending \|\| !allSharesPaid\}/);
});
