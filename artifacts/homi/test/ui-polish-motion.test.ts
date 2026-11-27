import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const logo = readFileSync(new URL('../src/components/homi.tsx', import.meta.url), 'utf8');
const photoSurfaces = readFileSync(new URL('../src/components/photo-surfaces.tsx', import.meta.url), 'utf8');

test('new quantity, bell, and restock animations remain disabled for reduced-motion users', () => {
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.quantity-changed/);
  assert.match(css, /\.restock-highlight/);
  assert.match(css, /\.bell-arrival/);
});

test('dark appearance overrides semantic surfaces while retaining palette variants', () => {
  assert.match(css, /:root\.dark\[data-homi-theme\]/);
  assert.match(css, /--background:\s*154 20% 10%/);
  assert.match(css, /:root\.dark\[data-homi-theme='blueberry-sky'\]/);
  assert.match(css, /:root\.dark\[data-homi-theme='rose-berry'\]/);
});

test('logo uses the original artwork and sharpness hint only in dark appearance', () => {
  const darkLogoRule = css.match(/\.dark\s+\.homi-logo-artwork\s*\{([^}]+)\}/)?.[1] ?? '';
  assert.match(logo, /homi-logo-concept1\.png/);
  assert.match(logo, /activeTheme === 'sage-peach'/);
  assert.match(logo, /homi-logo-primary-mask\.png/);
  assert.match(logo, /homi-logo-accent-mask\.png/);
  assert.match(logo, /homi-logo-artwork/);
  assert.match(darkLogoRule, /image-rendering:\s*-webkit-optimize-contrast/);
  assert.doesNotMatch(css, /(?<!dark\s)\.homi-logo-artwork\s*\{/);
});

test('profile photo placeholder fills the preview without changing centered initials', () => {
  assert.match(
    photoSurfaces,
    /fallback=\{<div className="flex w-full min-h-\[168px\] items-center justify-center rounded-2xl bg-secondary text-4xl font-semibold text-secondary-foreground">/,
  );
});

test('heavy signed-in pages are split behind a real loading boundary', () => {
  assert.match(app, /lazy\(\(\)\s*=>\s*import\('@\/pages\/purchasing-agent'\)\)/);
  assert.match(app, /lazy\(\(\)\s*=>\s*import\('@\/pages\/inventory'\)\)/);
  assert.match(app, /<Suspense fallback={<RouteChunkSkeleton \/>}>/);
});
