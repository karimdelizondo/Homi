import './_group.css';
import { Activity, Bell, Boxes, Gauge, Home, LogOut, ShoppingCart } from 'lucide-react';

const nav = [
  { label: 'Overview', icon: Gauge, active: true },
  { label: 'Shelf', icon: Boxes, active: false },
  { label: 'Activity', icon: Activity, active: false },
  { label: 'Household', icon: Home, active: false },
  { label: 'Purchases', icon: ShoppingCart, active: false },
];

const attention = [
  { name: 'Toilet paper', quantity: '4 rolls', pct: 24, tone: 'warn' },
  { name: 'Dish soap', quantity: '0.2 bottles', pct: 12, tone: 'out' },
  { name: 'Laundry pods', quantity: '3 pods', pct: 36, tone: 'warn' },
];

const activity = [
  { name: 'James', action: 'adjusted', item: 'Toilet paper', time: '12 minutes ago', detail: '−8 rolls' },
  { name: 'Karim', action: 'used', item: 'Dish soap', time: 'Yesterday', detail: '−0.3 bottles' },
  { name: 'Priya', action: 'restocked', item: 'Coffee', time: 'Monday', detail: '+1 bag' },
];

export function Current() {
  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <header className="sticky top-0 z-10 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-5 px-6">
          <a href="#" className="inline-flex shrink-0 items-center gap-2">
            <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M3 22 Q16 4 29 22" fill="none" stroke="hsl(18 78% 58%)" strokeWidth="3" strokeLinecap="round" />
              <rect x="9" y="17" width="14" height="11" rx="3" fill="hsl(228 34% 24%)" />
              <rect x="14" y="21" width="4" height="7" rx="1.5" fill="hsl(18 78% 58%)" />
            </svg>
            <span className="font-display text-2xl font-semibold text-primary">homi</span>
          </a>
          <nav className="hidden items-center gap-1 md:flex">
            {nav.map((item) => {
              const Icon = item.icon;
              return (
                <a key={item.label} href="#" className={`flex items-center gap-2 rounded-full px-3.5 py-2 text-sm font-medium ${item.active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}>
                  <Icon className="h-4 w-4" />
                  {item.label}
                </a>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden rounded-full bg-secondary px-3 py-1.5 text-sm font-medium sm:inline">The Kensington Crib</span>
            <button aria-label="Notifications, 2 unread" className="relative rounded-full p-2 text-muted-foreground">
              <Bell className="h-4 w-4" />
              <span className="absolute right-0 top-0 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-semibold text-accent-foreground">2</span>
            </button>
            <span className="hidden text-xs text-muted-foreground lg:inline">James</span>
            <button aria-label="Sign out" className="rounded-full p-2 text-muted-foreground"><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">
        <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="font-mono text-xs uppercase tracking-[.2em] text-accent">Afternoon at The Kensington Crib</p>
            <h1 className="font-display mt-2 text-5xl font-semibold">How’s the shelf?</h1>
          </div>
          <a href="#" className="rounded-full border border-border bg-card px-4 py-2 text-sm font-medium">Open shelf →</a>
        </div>

        <section className="mb-8 rounded-3xl border border-accent/20 bg-accent/5 p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-xl font-semibold">AI inventory check</h2>
              <p className="mt-1 text-sm text-muted-foreground">Get explanations and careful restock timing from recent stock activity.</p>
            </div>
            <button className="rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">Run inventory check</button>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="rounded-3xl bg-primary p-8 text-primary-foreground">
            <p className="font-mono text-xs uppercase tracking-[.2em] opacity-75">Stock health</p>
            <div className="mt-3 flex items-end gap-3">
              <span className="font-display text-7xl font-semibold leading-none">7</span>
              <span className="pb-2 text-sm opacity-80">essentials tracked by 4 people</span>
            </div>
            <p className="font-display mt-4 text-xl italic">Mostly good. 2 items getting thin.</p>
            <div className="mt-7 flex h-3 overflow-hidden rounded-full bg-white/15">
              <span className="w-[57%] bg-emerald-300" /><span className="w-[29%] bg-amber-300" /><span className="w-[14%] bg-red-400" />
            </div>
            <div className="mt-3 flex flex-wrap gap-5 text-sm"><span>Stocked <b>4</b></span><span>Running low <b>2</b></span><span>Out <b>1</b></span></div>
          </div>

          <div className="rounded-3xl border border-card-border bg-card p-6">
            <h2 className="font-display text-xl font-semibold">Needs a hand</h2>
            <ul className="mt-4 space-y-4">
              {attention.map((item) => (
                <li key={item.name}>
                  <div className="mb-1.5 flex justify-between text-sm"><span className="font-medium">{item.name}</span><span className="font-mono text-xs text-muted-foreground">{item.quantity}</span></div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className={`h-full rounded-full ${item.tone === 'out' ? 'bg-destructive' : 'bg-amber-500'}`} style={{ width: `${item.pct}%` }} /></div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section className="mt-12">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 className="font-display text-2xl font-semibold">Lately</h2>
            <a href="#" className="text-sm text-accent">All activity</a>
          </div>
          <ol className="divide-y divide-border rounded-3xl border border-border bg-card px-4">
            {activity.map((event) => (
              <li key={event.item} className="flex items-start gap-4 py-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">{event.name[0]}</span>
                <div className="min-w-0 flex-1 pt-1">
                  <p className="text-sm"><b>{event.name}</b> {event.action} <b>{event.item}</b><span className="ml-2 text-xs text-muted-foreground">{event.detail}</span></p>
                  <p className="mt-1 text-xs text-muted-foreground">{event.time}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        <nav className="fixed inset-x-3 bottom-3 z-10 grid grid-cols-5 rounded-2xl border border-border bg-card/95 p-1.5 shadow-lg md:hidden">
          {nav.map((item) => {
            const Icon = item.icon;
            return <a key={item.label} href="#" className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[10px] font-medium ${item.active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'}`}><Icon className="h-4 w-4" />{item.label}</a>;
          })}
        </nav>
      </main>
    </div>
  );
}
