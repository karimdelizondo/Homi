import type { ReactNode } from 'react';
import { AlertTriangle, Database, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { errMsg, isSetupError, type Health } from '@/lib/util';
import { cn } from '@/lib/utils';

export function Logo({ light = false, className }: { light?: boolean; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden>
        <path d="M3 22 Q16 4 29 22" fill="none" stroke="hsl(18 78% 58%)" strokeWidth="3" strokeLinecap="round" />
        <rect x="9" y="17" width="14" height="11" rx="3" fill={light ? 'hsl(40 50% 97%)' : 'hsl(228 34% 24%)'} />
        <rect x="14" y="21" width="4" height="7" rx="1.5" fill="hsl(18 78% 58%)" />
      </svg>
      <span className={cn('font-display text-2xl font-semibold', light ? 'text-[hsl(40_50%_97%)]' : 'text-primary')}>homi</span>
    </span>
  );
}

const tone: Record<Health, { bar: string; chip: string; label: string }> = {
  ok: { bar: 'bg-[hsl(var(--ok))]', chip: 'bg-[hsl(var(--ok)/.12)] text-[hsl(var(--ok))]', label: 'Stocked' },
  low: { bar: 'bg-[hsl(var(--warn))]', chip: 'bg-[hsl(var(--warn)/.16)] text-[hsl(30_70%_34%)]', label: 'Running low' },
  out: { bar: 'bg-destructive', chip: 'bg-destructive/10 text-destructive', label: 'Out' },
};

export function HealthChip({ h }: { h: Health }) {
  return (
    <span data-testid={`status-${h}`} className={cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium', tone[h].chip)}>
      <span className={cn('h-1.5 w-1.5 rounded-full', tone[h].bar)} />
      {tone[h].label}
    </span>
  );
}

export function Meter({ quantity, threshold, h }: { quantity: number; threshold: number; h: Health }) {
  const cap = Math.max(threshold * 3, quantity, 1);
  const pct = Math.min(100, (quantity / cap) * 100);
  const tPct = Math.min(100, (threshold / cap) * 100);
  return (
    <div className="relative h-2 w-full overflow-hidden rounded-full bg-muted">
      <div className={cn('meter-fill absolute inset-y-0 left-0 rounded-full', tone[h].bar)} style={{ width: `${pct}%` }} />
      {threshold > 0 && <div className="absolute inset-y-0 w-px bg-foreground/30" style={{ left: `${tPct}%` }} />}
    </div>
  );
}

export function PageHead({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="rise mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">{eyebrow}</p>
        <h1 className="font-display mt-1 text-4xl font-semibold md:text-5xl">{title}</h1>
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function ErrorPanel({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const setup = isSetupError(error);
  const Icon = setup ? Database : AlertTriangle;
  return (
    <div data-testid="panel-error" className="rise rounded-2xl border border-destructive/25 bg-destructive/5 p-6">
      <div className="flex items-start gap-4">
        <div className="rounded-xl bg-destructive/10 p-2.5 text-destructive"><Icon className="h-5 w-5" /></div>
        <div className="flex-1">
          <h3 className="font-display text-xl font-semibold">{setup ? 'Database setup required' : 'That did not load'}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {setup
              ? 'A required Homi database migration has not been applied in Supabase yet. Follow the setup instructions for this feature, then retry. Nothing has been saved.'
              : 'Your data is safe. We could not reach it just now.'}
          </p>
          <p className="mt-2 font-mono text-xs text-destructive">{errMsg(error)}</p>
          {onRetry && (
            <Button data-testid="button-retry" variant="outline" size="sm" className="mt-4" onClick={onRetry}>
              <RotateCw className="mr-1.5 h-3.5 w-3.5" /> Retry
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ title, body, children, art = 'shelf' }: { title: string; body: string; children?: ReactNode; art?: 'shelf' | 'log' }) {
  return (
    <div className="rise flex flex-col items-center rounded-3xl border border-dashed border-border bg-card/60 px-6 py-14 text-center">
      <svg width="120" height="70" viewBox="0 0 120 70" aria-hidden className="mb-5">
        {art === 'shelf' ? (
          <>
            <line x1="8" y1="58" x2="112" y2="58" stroke="hsl(var(--primary))" strokeWidth="3" strokeLinecap="round" />
            <rect x="22" y="30" width="16" height="28" rx="4" fill="none" stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth="2" />
            <rect x="48" y="20" width="22" height="38" rx="5" fill="hsl(var(--accent) / .18)" stroke="hsl(var(--accent))" strokeWidth="2" />
            <rect x="80" y="36" width="18" height="22" rx="4" fill="none" stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth="2" />
          </>
        ) : (
          <>
            {[14, 32, 50].map((y, i) => (
              <g key={y}>
                <circle cx="20" cy={y} r="5" fill={i === 0 ? 'hsl(var(--accent))' : 'hsl(var(--muted))'} />
                <rect x="34" y={y - 3} width={70 - i * 16} height="6" rx="3" fill="hsl(var(--muted))" />
              </g>
            ))}
          </>
        )}
      </svg>
      <h3 className="font-display text-2xl font-semibold">{title}</h3>
      <p className="mt-2 max-w-md text-sm text-muted-foreground">{body}</p>
      {children && <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function SkeletonRows({ n = 4 }: { n?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted/70" style={{ animationDelay: `${i * 90}ms` }} />
      ))}
    </div>
  );
}
