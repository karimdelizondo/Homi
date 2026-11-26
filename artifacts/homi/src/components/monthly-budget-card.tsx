import { useEffect, useState, type FormEvent } from 'react';
import { CalendarDays, Wallet } from 'lucide-react';
import {
  getGetPurchasingAgentOverviewQueryKey,
  getListPurchasesQueryKey,
  useUpdatePurchasingAgentLimits,
  type MonthlyPurchaseBudget,
} from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { errMsg } from '@/lib/util';

const cad = (cents: number) => new Intl.NumberFormat('en-CA', {
  style: 'currency',
  currency: 'CAD',
}).format(cents / 100);

function isValidLimitInput(value: string): boolean {
  if (!value.trim()) return false;
  const dollars = Number(value);
  const cents = Math.round(dollars * 100);
  return Number.isFinite(dollars)
    && Number.isSafeInteger(cents)
    && cents >= 5000
    && cents <= 30000
    && cents % 500 === 0;
}

export function MonthlyBudgetCard({
  householdId,
  budget,
  isAdmin,
}: {
  householdId: string;
  budget: MonthlyPurchaseBudget;
  isAdmin: boolean;
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [limitInput, setLimitInput] = useState('');

  useEffect(() => {
    setDialogOpen(false);
    setLimitInput('');
  }, [householdId]);

  const limitMutation = useUpdatePurchasingAgentLimits({
    mutation: {
      onSuccess: async (_result, variables) => {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: getListPurchasesQueryKey(variables.householdId),
          }),
          queryClient.invalidateQueries({
            queryKey: getGetPurchasingAgentOverviewQueryKey(variables.householdId),
          }),
        ]);
        if (variables.householdId === householdId) setDialogOpen(false);
        toast({
          title: 'Monthly limit saved',
          description: 'The limit carries forward. This month’s total is based on recorded simulated purchases.',
          variant: 'success',
        });
      },
      onError: (error) => toast({
        title: 'Could not save the monthly limit',
        description: errMsg(error),
        variant: 'destructive',
      }),
    },
  });

  const limitCents = budget.monthlyLimitCents;
  const hasLimit = budget.limitAvailable && limitCents !== null;
  const usedPercent = hasLimit && limitCents > 0
    ? Math.min(100, Math.max(0, budget.spentCents / limitCents * 100))
    : 0;
  const inputIsValid = isValidLimitInput(limitInput);

  const openEditor = () => {
    setLimitInput(limitCents === null ? '50' : String(limitCents / 100));
    setDialogOpen(true);
  };

  const saveLimit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!inputIsValid || limitMutation.isPending) return;
    limitMutation.mutate({
      householdId,
      data: { monthlyLimitCents: Math.round(Number(limitInput) * 100) },
    });
  };

  return (
    <>
      <section
        aria-labelledby="monthly-budget-heading"
        className="monthly-budget-surface homi-surface rounded-3xl border border-card-border bg-card p-5 shadow-sm sm:p-6"
        data-testid="monthly-budget-card"
      >
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <span className="rounded-2xl bg-accent/15 p-3 text-primary" aria-hidden="true">
              <Wallet className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[.14em] text-muted-foreground">
                Household spending
              </p>
              <h2 id="monthly-budget-heading" className="mt-1 font-display text-xl font-semibold sm:text-2xl">
                Monthly budget
              </h2>
              <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                <CalendarDays className="h-4 w-4 shrink-0" aria-hidden="true" />
                {budget.monthLabel}
              </p>
            </div>
          </div>

          {budget.limitAvailable && isAdmin && (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 w-full rounded-full sm:w-auto"
              onClick={openEditor}
              disabled={limitMutation.isPending}
            >
              {hasLimit ? 'Edit budget' : 'Set budget'}
            </Button>
          )}
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl bg-secondary/60 p-4">
            <p className="text-xs text-muted-foreground">Total spent · simulated</p>
            <p className="mt-1 font-mono text-xl font-semibold">{cad(budget.spentCents)}</p>
          </div>
          <div className="rounded-2xl bg-secondary/60 p-4">
            <p className="text-xs text-muted-foreground">Monthly limit</p>
            <p className="mt-1 font-mono text-xl font-semibold">
              {!budget.limitAvailable ? 'Unavailable' : hasLimit ? cad(limitCents) : 'Not set'}
            </p>
          </div>
          <div className="rounded-2xl bg-secondary/60 p-4">
            <p className="text-xs text-muted-foreground">
              {!budget.limitAvailable
                ? 'Budget status'
                : !hasLimit
                  ? 'Budget status'
                  : budget.overBudgetCents > 0
                    ? 'Over budget'
                    : 'Amount remaining'}
            </p>
            <p className={`mt-1 font-mono text-xl font-semibold ${budget.overBudgetCents > 0 ? 'text-destructive' : ''}`}>
              {!budget.limitAvailable || !hasLimit
                ? '—'
                : budget.overBudgetCents > 0
                  ? cad(budget.overBudgetCents)
                  : cad(budget.remainingCents ?? 0)}
            </p>
          </div>
        </div>

        {hasLimit && (
          <div className="mt-4">
            <div
              className="h-2.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={`Simulated purchases for ${budget.monthLabel}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(usedPercent)}
              aria-valuetext={budget.overBudgetCents > 0
                ? `${cad(budget.spentCents)} recorded, ${cad(budget.overBudgetCents)} over the ${cad(limitCents)} limit`
                : `${cad(budget.spentCents)} of ${cad(limitCents)} recorded`}
            >
              <div
                className={`h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none ${budget.overBudgetCents > 0 ? 'bg-destructive' : 'bg-primary'}`}
                style={{ width: `${usedPercent}%` }}
              />
            </div>
            {budget.overBudgetCents > 0 && (
              <p className="mt-2 text-sm font-medium text-destructive" role="status">
                The household is {cad(budget.overBudgetCents)} over this month’s limit.
              </p>
            )}
          </div>
        )}

        <div className="mt-4 space-y-1 border-t border-border/70 pt-3 text-xs leading-relaxed text-muted-foreground">
          <p>
            Totals come from Homi’s recorded simulated purchase history, not bank activity or confirmed retailer payments.
            Stripe Test Mode contributions are not included.
          </p>
          <p>
            This uses the Purchasing Agent’s existing household limit. Its order guard keeps its current agent-specific spending and reset rules.
          </p>
          {!budget.limitAvailable ? (
            <p role="status">Budget settings are unavailable in this database setup; recorded spending is still shown.</p>
          ) : !isAdmin ? (
            <p>Only a household admin can {hasLimit ? 'edit' : 'set'} the monthly limit.</p>
          ) : null}
        </div>
      </section>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="w-[calc(100%-2rem)] rounded-3xl sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{hasLimit ? 'Edit monthly budget' : 'Set monthly budget'}</DialogTitle>
            <DialogDescription>
              Set the shared household limit. It carries forward each month; the spending total resets automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveLimit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="monthly-household-budget">Monthly limit</Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                  CA$
                </span>
                <Input
                  id="monthly-household-budget"
                  data-testid="input-monthly-household-budget"
                  type="number"
                  inputMode="decimal"
                  min={50}
                  max={300}
                  step={5}
                  required
                  value={limitInput}
                  onChange={(event) => setLimitInput(event.target.value)}
                  aria-describedby="monthly-budget-rules monthly-budget-warning"
                  aria-invalid={limitInput.length > 0 && !inputIsValid}
                  className="h-11 pl-12"
                  autoFocus
                />
              </div>
              <p id="monthly-budget-rules" className="text-xs text-muted-foreground">
                CA$50–CA$300, in CA$5 increments.
              </p>
              {limitInput.length > 0 && !inputIsValid && (
                <p className="text-xs text-destructive" role="alert">
                  Enter a whole-dollar amount from CA$50 to CA$300 in CA$5 increments.
                </p>
              )}
            </div>
            <p id="monthly-budget-warning" className="rounded-xl bg-secondary/60 p-3 text-xs leading-relaxed text-muted-foreground">
              This also changes the Purchasing Agent’s existing cap and per-order cap. Lowering it can invalidate already authorized Agent proposals that exceed the new limit. It does not alter purchase records or payments.
            </p>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 rounded-full"
                onClick={() => setDialogOpen(false)}
                disabled={limitMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="min-h-11 rounded-full"
                disabled={!inputIsValid || limitMutation.isPending
                  || (hasLimit && Number(limitInput) === limitCents / 100)}
              >
                {limitMutation.isPending ? 'Saving…' : 'Save budget'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
