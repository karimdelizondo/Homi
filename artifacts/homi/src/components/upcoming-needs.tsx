import { AlertCircle, ArrowRight, Clock3, PackageCheck, TrendingDown } from "lucide-react";
import { Link } from "wouter";
import type { ConsumptionEvent, InventoryItem } from "@workspace/api-client-react";
import { calculateReplenishmentForecasts } from "@/lib/predictive-replenishment";
import { fmtQty } from "@/lib/util";

export function UpcomingNeeds({ inventory, events }: { inventory: InventoryItem[]; events: ConsumptionEvent[] }) {
  const forecasts = calculateReplenishmentForecasts(inventory, events);
  const visible = forecasts.filter((forecast) =>
    forecast.status === "out"
    || (forecast.status === "forecast" && forecast.estimatedDaysRemaining <= 60)
  );
  const qualifying = forecasts.filter((forecast) => forecast.status === "forecast" || forecast.status === "out").length;
  const insufficient = forecasts.length - qualifying;

  return (
    <section data-testid="section-upcoming-needs" aria-labelledby="upcoming-needs-title" className="homi-surface rounded-3xl border border-card-border bg-card p-5 shadow-sm sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">Based on logged shelf use</p>
          <h2 id="upcoming-needs-title" className="font-display mt-1 text-xl font-semibold">Upcoming needs</h2>
        </div>
        <TrendingDown className="mt-1 h-5 w-5 text-primary" aria-hidden="true" />
      </div>
      <p className="mt-2 max-w-2xl text-xs leading-relaxed text-muted-foreground">
        Cautious estimates from this household’s recent activity only. They do not change low-stock thresholds or create orders.
      </p>
      {visible.length ? (
        <ul className="mt-4 divide-y divide-border/70">
          {visible.map((forecast) => forecast.status === "out" ? (
            <li key={forecast.item.id} data-testid={`upcoming-need-${forecast.item.id}`} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-destructive/10 text-destructive"><AlertCircle className="h-4 w-4" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{forecast.item.name}</p>
                <p className="mt-0.5 text-xs text-destructive">Out now · {fmtQty(forecast.item.quantity)} {forecast.item.unit} remaining</p>
              </div>
              <div className="flex shrink-0 gap-2">
                <a href={`#inventory-item-${encodeURIComponent(forecast.item.id)}`} className="inline-flex min-h-10 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />Shelf item
                </a>
                <Link href="/purchasing-agent" className="inline-flex min-h-10 items-center gap-1 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Assistant <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </li>
          ) : forecast.status === "forecast" ? (
            <li key={forecast.item.id} data-testid={`upcoming-need-${forecast.item.id}`} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${forecast.estimatedDaysRemaining <= 7 ? "bg-accent/60 text-foreground" : "bg-secondary text-primary"}`}>
                <Clock3 className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{forecast.item.name}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Estimated about {forecast.estimatedDaysRemaining} {forecast.estimatedDaysRemaining === 1 ? "day" : "days"} of supply · {fmtQty(forecast.item.quantity)} {forecast.item.unit} now
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {forecast.eventCount} recorded uses over {forecast.observationDays} days · ~{fmtQty(Number(forecast.dailyUse.toFixed(2)))} {forecast.item.unit}/day · updated from activity through {new Date(forecast.lastConsumedAt).toLocaleDateString()}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <a href={`#inventory-item-${encodeURIComponent(forecast.item.id)}`} className="inline-flex min-h-10 items-center gap-1 rounded-full border border-border px-3 text-xs font-medium hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <PackageCheck className="h-3.5 w-3.5" aria-hidden="true" />Shelf item
                </a>
                <Link href="/purchasing-agent" className="inline-flex min-h-10 items-center gap-1 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  Assistant <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </div>
            </li>
          ) : null)}
        </ul>
      ) : (
        <div className="mt-4 rounded-2xl bg-secondary/50 px-4 py-4 text-sm text-muted-foreground">
          No near-term forecast is supported by the recorded history yet. Empty stock still appears here immediately.
        </div>
      )}
      {insufficient > 0 && (
        <p data-testid="text-upcoming-needs-history" className="mt-4 flex items-start gap-2 border-t border-border/70 pt-3 text-xs leading-relaxed text-muted-foreground">
          <Clock3 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Not enough usage history yet for {insufficient} {insufficient === 1 ? "item" : "items"}. Forecasts need at least 3 recorded consumption events spanning 14 days for the same shelf item and unit.
        </p>
      )}
    </section>
  );
}
