import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { HOMI_THEMES } from '@/lib/theme';
import { useTheme } from '@/lib/theme';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type AppearanceDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function AppearanceDialog({ open, onOpenChange }: AppearanceDialogProps) {
  const { activeTheme, setTheme, appearanceMode, setAppearanceMode } = useTheme();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader className="pr-8">
          <DialogTitle>Appearance</DialogTitle>
          <DialogDescription>
            Choose a light or dark display and the colors you want to see. These choices are saved for your account on this browser.
          </DialogDescription>
        </DialogHeader>

        <section className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-secondary/35 p-4" aria-labelledby="appearance-mode-label">
          <div>
            <h2 id="appearance-mode-label" className="text-sm font-semibold">Dark appearance</h2>
            <p className="mt-1 text-xs text-muted-foreground">Use a darker background across Homi.</p>
          </div>
          <Switch
            id="appearance-mode"
            data-testid="switch-dark-mode"
            checked={appearanceMode === 'dark'}
            onCheckedChange={(checked) => setAppearanceMode(checked ? 'dark' : 'light')}
            aria-label="Use dark appearance"
          />
        </section>

        <div className="grid gap-3 sm:grid-cols-3" role="group" aria-label="Color themes">
          {HOMI_THEMES.map((theme) => {
            const selected = theme.id === activeTheme;
            return (
              <button
                key={theme.id}
                type="button"
                data-testid={`theme-option-${theme.id}`}
                aria-label={`Use ${theme.name} theme`}
                aria-pressed={selected}
                onClick={() => setTheme(theme.id)}
                className={cn(
                  'rounded-2xl border-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  selected
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-card hover:border-primary/50',
                )}
              >
                <div
                  aria-hidden="true"
                  className="h-28 rounded-xl p-2.5"
                  style={{ backgroundColor: theme.colors.background }}
                >
                  <div
                    className="flex h-5 items-center gap-1.5 rounded-md px-2"
                    style={{ backgroundColor: theme.colors.surface }}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: theme.colors.primary }} />
                    <span className="h-1.5 w-12 rounded-full" style={{ backgroundColor: theme.colors.primary, opacity: 0.8 }} />
                    <span className="ml-auto h-1.5 w-5 rounded-full" style={{ backgroundColor: theme.colors.accent }} />
                  </div>
                  <div className="mt-2 flex h-[4.5rem] gap-2">
                    <div className="w-1/4 rounded-lg" style={{ backgroundColor: theme.colors.secondary }} />
                    <div className="flex-1 rounded-lg p-2" style={{ backgroundColor: theme.colors.surface }}>
                      <div className="h-1.5 w-12 rounded-full" style={{ backgroundColor: theme.colors.primary, opacity: 0.8 }} />
                      <div className="mt-2 h-3 rounded-md" style={{ backgroundColor: theme.colors.accent }} />
                      <div className="mt-2 h-2 w-8 rounded-full" style={{ backgroundColor: theme.colors.primary }} />
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex min-h-6 items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{theme.name}</span>
                  {selected && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-1 text-xs font-medium text-secondary-foreground">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Selected
                    </span>
                  )}
                </div>
                <div className="mt-2 flex gap-1.5" aria-hidden="true">
                  {Object.values(theme.colors).map((color) => (
                    <span
                      key={color}
                      className="h-4 w-4 rounded-full border border-black/10"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
