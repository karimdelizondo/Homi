import { formatDistanceToNow } from 'date-fns';
import { ArrowDownRight, ArrowUpRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { InventoryEvent, InventoryItem, Member, Summary } from '@workspace/api-client-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { fmtQty, health, initials } from '@/lib/util';
import { Meter } from '@/components/homi';

export function SummaryBoard({ s, items }: { s: Summary; items?: InventoryItem[] }) {
  const total = Math.max(s.totalItems, 1);
  const segs = [
    { n: s.healthyStock, c: 'bg-[hsl(var(--ok))]', l: 'Stocked' },
    { n: s.lowStock, c: 'bg-[hsl(var(--warn))]', l: 'Running low' },
    { n: s.outOfStock, c: 'bg-destructive', l: 'Out' },
  ];
  const mood = s.totalItems === 0 ? 'An empty shelf, ready for your first essential.' : s.outOfStock > 0 ? `${s.outOfStock} thing${s.outOfStock > 1 ? 's are' : ' is'} gone. Someone grab it on the way home.` : s.lowStock > 0 ? `Mostly good. ${s.lowStock} item${s.lowStock > 1 ? 's' : ''} getting thin.` : 'Clear skies. Everything is stocked.';
  const attention = (items ?? []).filter((i) => health(i) !== 'ok').slice(0, 5);
  return (
    <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="chinook-sky rise relative overflow-hidden rounded-3xl p-7 text-[hsl(40_50%_97%)] md:p-9">
        <svg className="absolute inset-x-0 bottom-0 w-full opacity-30" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden>
          <path d="M0 60 L60 22 L95 40 L150 8 L210 44 L260 18 L320 46 L370 24 L400 38 L400 60Z" fill="hsl(228 34% 16%)" />
        </svg>
        <p className="font-mono text-xs uppercase tracking-[0.2em] opacity-75">Stock health</p>
        <div className="mt-3 flex items-end gap-3">
          <span data-testid="text-total-items" className="font-display text-7xl font-semibold leading-none">{s.totalItems}</span>
          <span className="pb-2 text-sm opacity-80">essentials tracked by {s.memberCount} {s.memberCount === 1 ? 'person' : 'people'}</span>
        </div>
        <p className="font-display mt-4 max-w-md text-xl italic">{mood}</p>
        <div className="relative mt-7 flex h-3 overflow-hidden rounded-full bg-white/15">
          {segs.map((g) => g.n > 0 && <div key={g.l} className={`meter-fill ${g.c}`} style={{ width: `${(g.n / total) * 100}%` }} />)}
        </div>
        <div className="relative mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {segs.map((g) => (
            <span key={g.l} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${g.c}`} />{g.l} <b data-testid={`text-count-${g.l.replace(/\s/g, '-').toLowerCase()}`} className="font-mono">{g.n}</b></span>
          ))}
        </div>
      </div>
      <div className="rise rounded-3xl border border-card-border bg-card p-6" style={{ animationDelay: '80ms' }}>
        <h3 className="font-display text-xl font-semibold">Needs a hand</h3>
        {attention.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing low right now. Nice work, house.</p>
        ) : (
          <ul className="mt-4 space-y-4">
            {attention.map((i) => {
              const h = health(i);
              return (
                <li key={i.id} data-testid={`row-attention-${i.id}`}>
                  <div className="mb-1.5 flex justify-between text-sm"><span className="font-medium">{i.name}</span><span className="font-mono text-xs text-muted-foreground">{fmtQty(i.quantity)} {i.unit}</span></div>
                  <Meter quantity={i.quantity} threshold={i.lowThreshold} h={h} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = { consume: 'used', consumed: 'used', create: 'added', created: 'added', update: 'adjusted', updated: 'adjusted', delete: 'removed', deleted: 'removed', restock: 'restocked' };

export function ActivityList({ events }: { events: InventoryEvent[] }) {
  return (
    <ol className="relative space-y-1 before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-border">
      {events.map((e, idx) => {
        const verb = EVENT_LABEL[e.eventType.toLowerCase()] ?? e.eventType;
        const Icon = e.eventType.toLowerCase().startsWith('delete') ? Trash2 : e.delta < 0 ? ArrowDownRight : e.delta > 0 ? ArrowUpRight : e.eventType.toLowerCase().startsWith('create') ? Plus : Pencil;
        return (
          <li key={e.id} data-testid={`row-activity-${e.id}`} className="rise relative flex items-start gap-4 rounded-2xl p-2 transition-colors hover:bg-card" style={{ animationDelay: `${Math.min(idx, 10) * 35}ms` }}>
            <span className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-4 border-background ${e.delta < 0 ? 'bg-accent text-accent-foreground' : 'bg-primary text-primary-foreground'}`}><Icon className="h-4 w-4" /></span>
            <div className="flex-1 pt-1.5">
              <p className="text-sm"><b>{e.actorName}</b> {verb} <b>{e.itemName}</b>{e.delta !== 0 && <span className="ml-2 font-mono text-xs text-muted-foreground">{e.delta > 0 ? '+' : ''}{fmtQty(e.delta)} {e.unit}</span>}</p>
              <p className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(e.createdAt), { addSuffix: true })}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function MemberList({ members }: { members: Member[] }) {
  return (
    <ul className="divide-y divide-border">
      {members.map((m) => (
        <li key={m.userId} data-testid={`row-member-${m.userId}`} className="flex items-center gap-3 py-3">
          <Avatar className="h-10 w-10"><AvatarFallback className="bg-secondary font-semibold text-primary">{initials(m.displayName)}</AvatarFallback></Avatar>
          <div className="flex-1">
            <p className="font-medium">{m.displayName}</p>
            <p className="text-xs text-muted-foreground">Joined {new Date(m.joinedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${m.role === 'admin' ? 'bg-primary text-primary-foreground' : 'bg-secondary'}`}>{m.role}</span>
        </li>
      ))}
    </ul>
  );
}
