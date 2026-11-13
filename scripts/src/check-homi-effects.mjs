// Regression checks run against the actual source, without browser credentials.
// Run: node --test scripts/src/check-homi-effects.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '../../artifacts/homi/src');
const read = (file) => ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const walk = (node, visit) => {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
};
const effects = (source) => {
  const found = [];
  walk(source, (node) => {
    if (!ts.isCallExpression(node)) return;
    const name = ts.isIdentifier(node.expression) ? node.expression.text :
      ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : '';
    if (['useEffect', 'useLayoutEffect', 'useInsertionEffect'].includes(name)) found.push(node.arguments[0]);
  });
  return found;
};
function* files(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file);
    else if (/\.tsx?$/.test(file)) yield file;
  }
}

test('all Homi effect callbacks are synchronous blocks, never implicit external return values', () => {
  let count = 0;
  for (const file of files(root)) {
    for (const effect of effects(read(file))) {
      count++;
      assert.ok(effect && (ts.isArrowFunction(effect) || ts.isFunctionExpression(effect)), file);
      assert.equal(effect.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false, false, file);
      assert.ok(ts.isBlock(effect.body), `${file}: use a block to avoid returning an API result as cleanup`);
    }
  }
  assert.ok(count > 10, 'audit must cover the whole source tree');
});

test('actual AppShell scroll effect returns undefined for void and Promise browser implementations', () => {
  const source = read(path.join(root, 'components/shell.tsx'));
  const [effect] = effects(source);
  const code = ts.transpileModule(`(${effect.getText(source)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
  for (const promiseReturning of [false, true]) {
    let calls = 0;
    const run = vm.runInNewContext(code, {
      window: { scrollTo: (x, y) => {
        assert.deepEqual([x, y], [0, 0]);
        calls++;
        return promiseReturning ? Promise.resolve() : undefined;
      } },
    });
    for (let route = 0; route < 100; route++) {
      const cleanup = run();
      assert.equal(cleanup, undefined, 'React must not receive the scroll Promise as cleanup');
    }
    assert.equal(calls, 100);
  }
});

function authHarness() {
  const source = read(path.join(root, 'lib/auth.tsx'));
  const [effect] = effects(source);
  let resolveSession;
  let authCallback;
  let unsubscribed = 0;
  let getter;
  const sessions = [];
  const initial = new Promise((resolve) => { resolveSession = resolve; });
  const run = vm.runInNewContext(ts.transpileModule(`(${effect.getText(source)})`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    client: { auth: {
      getSession: () => initial,
      onAuthStateChange: (callback) => {
        authCallback = callback;
        return { data: { subscription: { unsubscribe: () => { unsubscribed++; } } } };
      },
    } },
    config: { configured: true },
    setAuthTokenGetter: (value) => { getter = value; },
    lastUser: { current: undefined },
    clearRef: { current: () => {} },
    setSession: (value) => sessions.push(value),
    setReady: () => {},
    setRecovery: () => {},
  });
  return {
    cleanup: run(),
    emit: (event, session) => authCallback(event, session),
    resolve: (session) => resolveSession({ data: { session } }),
    sessions,
    get getter() { return getter; },
    get unsubscribed() { return unsubscribed; },
  };
}

test('auth cleanup unsubscribes, detaches token getter, and ignores late async/session events', async () => {
  const h = authHarness();
  assert.equal(typeof h.getter, 'function');
  assert.equal(h.cleanup(), undefined);
  assert.equal(h.unsubscribed, 1);
  assert.equal(h.getter, null);
  h.resolve({ user: { id: 'stale-session' } });
  h.emit('SIGNED_IN', { user: { id: 'late-event' } });
  await Promise.resolve();
  assert.equal(h.sessions.length, 0);
});

test('auth sign-out wins over an older pending initial session read', async () => {
  const h = authHarness();
  h.emit('SIGNED_OUT', null);
  h.resolve({ user: { id: 'old-session' } });
  await Promise.resolve();
  assert.deepEqual(h.sessions, [null]);
  h.cleanup();
});
