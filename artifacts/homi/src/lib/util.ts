import { useEffect } from 'react';
import type { InventoryItem } from '@workspace/api-client-react';

type ErrLike = { message?: string; status?: number; data?: { error?: string; code?: string } | null };

export function errMsg(e: unknown): string {
  const x = e as ErrLike | null;
  if (!x) return 'Something went wrong.';
  return x.data?.error ?? x.message ?? 'Something went wrong.';
}
export function errCode(e: unknown): string | undefined {
  return (e as ErrLike | null)?.data?.code;
}
export function isSetupError(e: unknown): boolean {
  const code = (errCode(e) ?? '').toUpperCase();
  const msg = errMsg(e).toLowerCase();
  return code.includes('SCHEMA') || code.includes('SETUP') || msg.includes('schema') || msg.includes('setup required') || msg.includes('relation');
}
export function isConflict(e: unknown): boolean {
  return (e as ErrLike | null)?.status === 409;
}

export function usePageMeta(title: string, description?: string) {
  useEffect(() => {
    document.title = `${title} · Homi`;
    const set = (sel: string, v: string) => document.querySelector(sel)?.setAttribute('content', v);
    set('meta[property="og:title"]', `${title} · Homi`);
    set('meta[name="twitter:title"]', `${title} · Homi`);
    if (description) {
      set('meta[name="description"]', description);
      set('meta[property="og:description"]', description);
      set('meta[name="twitter:description"]', description);
    }
  }, [title, description]);
}

export type Health = 'out' | 'low' | 'ok';
export function health(i: InventoryItem): Health {
  if (i.quantity <= 0) return 'out';
  if (i.runningLow || i.quantity <= i.lowThreshold) return 'low';
  return 'ok';
}
export const CATEGORIES = ['Kitchen', 'Bathroom', 'Laundry', 'Cleaning', 'Other'] as const;
export type Category = (typeof CATEGORIES)[number];

export function fmtQty(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}
export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || 'H';
}
export const JOIN_KEY = 'homi.joinToken';
const compactInviteCodePattern = /^[A-Za-z0-9._]{16}$/;
const legacyInviteCodePattern = /^(?:[a-f0-9]{24}|[a-f0-9]{64})$/i;

export function normalizeInviteCode(value: string) {
  const compact = value.trim().replace(/[\s-]/g, '');
  return legacyInviteCodePattern.test(compact) ? compact.toLowerCase() : compact;
}

export function isValidInviteCode(value: string) {
  const normalized = normalizeInviteCode(value);
  return compactInviteCodePattern.test(normalized) || legacyInviteCodePattern.test(normalized);
}

export function formatInviteCode(value: string) {
  const normalized = normalizeInviteCode(value);
  if (compactInviteCodePattern.test(normalized)) {
    return normalized.match(/.{4}/g)?.join('-') ?? value;
  }
  if (/^[a-f0-9]{24}$/.test(normalized)) {
    return normalized.toUpperCase().match(/.{4}/g)?.join('-') ?? value;
  }
  return value;
}

export function captureJoinToken() {
  const params = new URLSearchParams(window.location.search);
  const pathToken = window.location.pathname.match(/(?:^|\/)j\/([A-Za-z0-9._]{16}|[a-fA-F0-9]{24})(?:\/|$)/)?.[1];
  const t = pathToken || params.get('i')?.trim() || params.get('token');
  if (t) sessionStorage.setItem(JOIN_KEY, t);
  return t ?? sessionStorage.getItem(JOIN_KEY) ?? '';
}
