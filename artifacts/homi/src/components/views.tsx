import { format, formatDistanceToNow, isToday, isYesterday } from 'date-fns';
import { ArrowDownRight, ArrowUpRight, Boxes, CircleAlert, CircleX, Pencil, Plus, Trash2, UsersRound } from 'lucide-react';
import type { InventoryEvent, InventoryItem, Member, Summary } from '@workspace/api-client-react';
import { fmtQty, health } from '@/lib/util';
import { Meter } from '@/components/homi';
import { MemberPhotoAvatar } from '@/components/photo-surfaces';
import { groupActivityByLocalDate } from '@/lib/activity-filters';
import { Button } from '@/components/ui/button';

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
    <div className="space-y-5">
      <SummaryMetrics s={s} />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="chinook-sky rise relative overflow-hidden rounded-[2rem] p-6 text-primary-foreground shadow-[0_18px_50px_-30px_hsl(var(--primary)/.45)] md:p-9">
        <svg className="absolute inset-x-0 bottom-0 w-full opacity-30" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden>
          <path d="M0 60 L60 22 L95 40 L150 8 L210 44 L260 18 L320 46 L370 24 L400 38 L400 60Z" fill="hsl(var(--primary) / .62)" />
        </svg>
        <p className="font-mono text-[11px] uppercase tracking-[0.22em] opacity-75">Stock health</p>
        <div className="mt-3 flex items-end gap-3">
          <span data-testid="text-total-items" className="font-display text-7xl font-semibold leading-none md:text-8xl">{s.totalItems}</span>
          <span className="max-w-[180px] pb-2 text-sm leading-relaxed opacity-80">essentials tracked by {s.memberCount} {s.memberCount === 1 ? 'person' : 'people'}</span>
        </div>
        <p className="font-display mt-5 max-w-md text-lg font-medium leading-relaxed md:text-xl">{mood}</p>
        <div className="relative mt-8 flex h-3 overflow-hidden rounded-full bg-white/15">
          {segs.map((g) => g.n > 0 && <div key={g.l} className={`meter-fill ${g.c}`} style={{ width: `${(g.n / total) * 100}%` }} />)}
        </div>
        <div className="relative mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {segs.map((g) => (
            <span key={g.l} className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${g.c}`} />{g.l} <b data-testid={`text-count-${g.l.replace(/\s/g, '-').toLowerCase()}`} className="font-mono">{g.n}</b></span>
          ))}
        </div>
      </div>
      <div className="homi-surface rise rounded-[2rem] border border-card-border bg-card p-6 shadow-sm md:p-7" style={{ animationDelay: '80ms' }}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-xl font-semibold">Needs a hand</h3>
          <span className="rounded-full bg-secondary px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-secondary-foreground">{attention.length ? `${attention.length} to check` : 'All set'}</span>
        </div>
        {attention.length === 0 ? (
          <p className="mt-5 rounded-2xl bg-secondary/65 px-4 py-5 text-sm leading-relaxed text-muted-foreground">Nothing low right now. Nice work, house.</p>
        ) : (
          <ul className="mt-5 space-y-5">
            {attention.map((i) => {
              const h = health(i);
              return (
                <li key={i.id} data-testid={`row-attention-${i.id}`}>
                  <div className="mb-2 flex justify-between gap-3 text-sm"><span className="font-medium">{i.name}</span><span className="shrink-0 font-mono text-xs text-muted-foreground">{fmtQty(i.quantity)} {i.unit}</span></div>
                  <Meter quantity={i.quantity} threshold={i.lowThreshold} h={h} />
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </div>
    </div>
  );
}

export function SummaryMetrics({ s }: { s: Summary }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      <MetricCard label="Essentials" value={s.totalItems} icon={Boxes} testId="metric-essentials" />
      <MetricCard label="Household members" value={s.memberCount} icon={UsersRound} testId="metric-members" />
      <MetricCard label="Running low" value={s.lowStock} icon={CircleAlert} tone="warn" testId="metric-running-low" />
      <MetricCard label="Out of stock" value={s.outOfStock} icon={CircleX} tone="danger" testId="metric-out-of-stock" />
    </div>
  );
}

function MetricCard({ label, value, icon: Icon, tone = 'default', testId }: { label: string; value: number; icon: typeof Boxes; tone?: 'default' | 'warn' | 'danger'; testId: string }) {
  const iconColor = tone === 'warn' ? 'text-[hsl(30_70%_34%)] dark:text-[hsl(var(--warn))]' : tone === 'danger' ? 'text-destructive' : 'text-primary';
  return (
    <div data-testid={testId} className="homi-surface rounded-2xl border border-card-border bg-card p-3.5 shadow-sm sm:p-4">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className={`h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
        <span className="truncate text-xs font-medium sm:text-sm">{label}</span>
      </div>
      <p className="mt-2 font-display text-3xl font-semibold leading-none sm:text-4xl">{value}</p>
    </div>
  );
}

const EVENT_LABEL: Record<string, string> = { consume: 'used', consumed: 'used', create: 'added', created: 'added', update: 'adjusted', updated: 'adjusted', delete: 'removed', deleted: 'removed', restock: 'restocked', purchased: 'restocked through a simulated purchase' };

export function ActivityList({ events }: { events: InventoryEvent[] }) {
  const groups = groupActivityByLocalDate(events);
  return (
    <div className="space-y-6">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`activity-day-${group.key}`}>
          <h3 id={`activity-day-${group.key}`} className="mb-2 border-b border-border/70 pb-2 font-mono text-xs font-semibold uppercase tracking-[0.13em] text-muted-foreground">
            {group.date ? isToday(group.date) ? 'Today' : isYesterday(group.date) ? 'Yesterday' : format(group.date, 'EEEE, MMMM d, yyyy') : 'Date unavailable'}
          </h3>
          <ol className="relative space-y-1 before:absolute before:bottom-4 before:left-[19px] before:top-4 before:w-px before:bg-border">
            {group.events.map((e, idx) => {
              const type = e.eventType.toLowerCase();
              const verb = EVENT_LABEL[type] ?? e.eventType;
              const simulated = type === 'purchased';
              const Icon = type.startsWith('delete') ? Trash2 : e.delta < 0 ? ArrowDownRight : e.delta > 0 ? ArrowUpRight : type.startsWith('create') ? Plus : Pencil;
              const timestamp = new Date(e.createdAt);
              return (
                <li key={e.id} data-testid={`row-activity-${e.id}`} className="rise relative flex items-start gap-3 rounded-2xl p-2.5 transition-colors hover:bg-card sm:gap-4" style={{ animationDelay: `${Math.min(idx, 6) * 25}ms` }}>
                  <span className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-4 border-background ${e.delta < 0 ? 'bg-accent text-accent-foreground' : 'bg-primary text-primary-foreground'}`}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1 pt-1">
                    <p className="text-sm leading-relaxed"><b>{e.actorName}</b> {verb} <b>{e.itemName}</b></p>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      <time dateTime={e.createdAt}>{Number.isNaN(timestamp.getTime()) ? 'Time unavailable' : `${formatDistanceToNow(timestamp, { addSuffix: true })} · ${format(timestamp, 'h:mm a')}`}</time>
                      {simulated && <span className="rounded-full bg-secondary px-2 py-0.5 font-medium text-secondary-foreground">Simulated purchase</span>}
                    </div>
                  </div>
                  {e.delta !== 0 && <span className="min-w-[5rem] pt-1 text-right font-mono text-xs font-medium text-foreground">{e.delta > 0 ? '+' : ''}{fmtQty(e.delta)} {e.unit}</span>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

export function MemberList({
  members,
  canRemoveMember,
  onRemoveMember,
  removalPending = false,
}: {
  members: Member[];
  canRemoveMember?: (member: Member) => boolean;
  onRemoveMember?: (member: Member) => void;
  removalPending?: boolean;
}) {
  return (
    <ul className="divide-y divide-border">
      {members.map((m) => (
        <li key={m.userId} data-testid={`row-member-${m.userId}`} className="flex items-center gap-3 py-3">
          <MemberPhotoAvatar member={m} />
          <div className="min-w-0 flex-1">
            <p className="font-medium">{m.displayName}</p>
            <p className="text-xs text-muted-foreground">Joined {new Date(m.joinedAt).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          </div>
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${m.role === 'admin' ? 'bg-primary text-primary-foreground' : 'bg-secondary'}`}>{m.role}</span>
          {canRemoveMember?.(m) && onRemoveMember && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0 rounded-full text-destructive hover:text-destructive"
              aria-label={`Remove ${m.displayName} from household`}
              data-testid={`button-remove-member-${m.userId}`}
              disabled={removalPending}
              onClick={() => onRemoveMember(m)}
            >
              Remove
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function MemberAvatarGroup({ members }: { members: Member[] }) {
  if (members.length === 0) return null;
  const visible = members.slice(0, 5);
  const remaining = Math.max(0, members.length - visible.length);
  return (
    <div className="flex items-center -space-x-2" role="group" aria-label={`${members.length} household ${members.length === 1 ? 'member' : 'members'}`}>
      {visible.map((member) => (
        <MemberPhotoAvatar
          key={member.userId}
          member={member}
          className="h-8 w-8 border-2 border-card"
        />
      ))}
      {remaining > 0 && (
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-card bg-muted text-[10px] font-semibold text-muted-foreground" aria-label={`${remaining} more`}>
          +{remaining}
        </span>
      )}
    </div>
  );
}
