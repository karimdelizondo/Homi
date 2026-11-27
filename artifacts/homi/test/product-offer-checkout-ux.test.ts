import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const offerDialog = readFileSync(new URL('../src/components/product-offers-dialog.tsx', import.meta.url), 'utf8');
const mockDemo = readFileSync(new URL('../src/components/local-mock-checkout-demo.tsx', import.meta.url), 'utf8');
const purchasesPage = readFileSync(new URL('../src/pages/purchases.tsx', import.meta.url), 'utf8');
const agentPage = readFileSync(new URL('../src/pages/purchasing-agent.tsx', import.meta.url), 'utf8');
const sampleCart = readFileSync(new URL('../src/components/sample-retailer-cart.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');

function tokenHsl(block: string, token: string): [number, number, number] {
  const match = block.match(new RegExp(`--${token}:\\s*([\\d.]+)\\s+([\\d.]+)%\\s+([\\d.]+)%`));
  assert.ok(match, `missing ${token} HSL token`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function hslToRgb([hue, saturation, lightness]: [number, number, number]): [number, number, number] {
  const s = saturation / 100;
  const l = lightness / 100;
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = l - chroma / 2;
  const sector = Math.floor(hue / 60) % 6;
  const channels = [
    [chroma, x, 0], [x, chroma, 0], [0, chroma, x],
    [0, x, chroma], [x, 0, chroma], [chroma, 0, x],
  ][sector];
  return [channels[0] + m, channels[1] + m, channels[2] + m];
}

function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return value;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(first: [number, number, number], second: [number, number, number]): number {
  const firstLuminance = luminance(hslToRgb(first));
  const secondLuminance = luminance(hslToRgb(second));
  return (Math.max(firstLuminance, secondLuminance) + 0.05)
    / (Math.min(firstLuminance, secondLuminance) + 0.05);
}

test('choosing a listing scrolls to and focuses the proposal form, respecting reduced motion', () => {
  assert.match(offerDialog, /proposalOffer[\s\S]*?scrollIntoView/);
  assert.match(offerDialog, /prefers-reduced-motion: reduce/);
  assert.match(offerDialog, /proposalHeadingRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(offerDialog, /ref=\{proposalFormRef\}/);
  assert.match(offerDialog, /id="proposal-form-heading" tabIndex=\{-1\}/);
});

test('product links use the primary-color link style across all three selectable palettes', () => {
  assert.match(css, /\.homi-link\s*\{[\s\S]*color:\s*hsl\(var\(--primary\)\)/);
  assert.match(css, /text-decoration-line:\s*underline/);
  assert.match(css, /\.homi-link:focus-visible/);
  for (const theme of ['sage-peach', 'blueberry-sky', 'rose-berry']) {
    const themeBlock = css.match(new RegExp(`:root\\[data-homi-theme=['"]${theme}['"]\\] \\{([\\s\\S]*?)\\n\\}`));
    assert.ok(themeBlock, `missing ${theme} palette`);
    assert.match(themeBlock[1], /--primary:/, `${theme} must define readable link color`);
    assert.ok(
      contrastRatio(tokenHsl(themeBlock[1], 'primary'), tokenHsl(themeBlock[1], 'card')) >= 4.5,
      `${theme} links need WCAG AA contrast on light cards`,
    );

    const darkCommon = css.match(/:root\.dark\[data-homi-theme\]\s*\{([\s\S]*?)\n\}/);
    assert.ok(darkCommon, 'missing dark palette tokens');
    const darkOverride = css.match(
      new RegExp(`:root\\.dark\\[data-homi-theme=['"]${theme}['"]\\] \\{([\\s\\S]*?)\\n\\}`),
    )?.[1] ?? '';
    const primaryBlock = darkOverride.includes('--primary:')
      ? darkOverride
      : darkCommon[1];
    assert.ok(
      contrastRatio(tokenHsl(primaryBlock, 'primary'), tokenHsl(darkCommon[1], 'card')) >= 4.5,
      `${theme} links need WCAG AA contrast on dark cards`,
    );
  }

  for (const [name, source] of [
    ['retailer offers', offerDialog],
    ['purchases', purchasesPage],
    ['agent recommendations', agentPage],
    ['sample retailer cart', sampleCart],
  ] as const) {
    assert.match(source, /className="homi-link/, `${name} links should use the shared link treatment`);
  }
});

test('local mock stages clearly show the active step and stop at the payment boundary', () => {
  for (const label of ['Start demo', 'Simulated checkout steps', 'Delivery choice', 'Payment boundary']) {
    assert.ok(mockDemo.includes(label), `missing mock stage: ${label}`);
  }
  assert.match(mockDemo, /aria-current=\{state === 'current' \|\| state === 'stopped' \? 'step' : undefined\}/);
  assert.match(mockDemo, /Stopped before payment/);
  assert.match(mockDemo, /Never executed/);
});

test('local demo, simulated purchase, and Stripe Test Mode contribution stay distinct', () => {
  assert.match(mockDemo, /This is a local demonstration, not a retailer checkout/);
  assert.match(mockDemo, /creates no Crossmint request,[\s\S]*?Stripe payment/);
  assert.match(purchasesPage, /Admin · Homi simulation/);
  assert.match(purchasesPage, /Record simulated purchase/);
  assert.match(purchasesPage, /No retailer order or real payment occurs/);
  assert.match(purchasesPage, /Stripe Test Mode contribution/);
  assert.match(purchasesPage, /TEST PAYMENT · CONTRIBUTION ONLY/);
  assert.match(purchasesPage, /A confirmed Test Mode share is required before an admin can record Homi’s simulation/);
  assert.match(purchasesPage, /not a real payment, does not fund a retailer order, and does not update inventory/);
});
