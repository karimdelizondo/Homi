import { useEffect, useState } from 'react';
import { playSound, unlockAudio } from '@/lib/sound-effects';
import {
  DEFAULT_SOUND_PREFERENCES,
  readSoundPreferences,
  writeSoundPreferences,
  type SoundCue,
  type SoundPreferences,
} from '@/lib/sound-preferences';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const SOUND_OPTIONS: { cue: SoundCue; label: string }[] = [
  { cue: 'navigation', label: 'Navigation tap' },
  { cue: 'simulated-purchase', label: 'Simulated purchase confirmation' },
  { cue: 'restock', label: 'Restock' },
  { cue: 'consume', label: 'Consumption' },
  { cue: 'approval', label: 'Admin approval' },
  { cue: 'notification', label: 'New notification' },
  { cue: 'ai-complete', label: 'Assistant response' },
  { cue: 'error', label: 'Error' },
];

export function SoundPreferencesDialog({
  open,
  onOpenChange,
  userId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userId: string | null;
}) {
  const [preferences, setPreferences] = useState<SoundPreferences>({ ...DEFAULT_SOUND_PREFERENCES });
  const [previewCue, setPreviewCue] = useState<SoundCue>('simulated-purchase');

  useEffect(() => {
    if (open) setPreferences(readSoundPreferences(userId));
  }, [open, userId]);

  const updatePreferences = (update: Partial<SoundPreferences>) => {
    const next = writeSoundPreferences(userId, { ...preferences, ...update });
    setPreferences(next);
    if (next.enabled) unlockAudio(userId);
  };

  const preview = () => {
    unlockAudio(userId, true);
    playSound(previewCue, userId, {
      preview: true,
      eventKey: `preview-${Date.now()}`,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Sound preferences</DialogTitle>
          <DialogDescription>
            Sounds are off by default. Homi only plays them after an action you take or a genuinely new notification; nothing plays on page load or hover.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <PreferenceSwitch
            id="sound-enabled"
            testId="switch-sounds-enabled"
            title="Sound effects"
            description="Use short, quiet tones for selected Homi actions."
            checked={preferences.enabled}
            onCheckedChange={(checked) => updatePreferences({ enabled: checked })}
          />
          <PreferenceSwitch
            id="navigation-sounds-enabled"
            testId="switch-navigation-sounds"
            title="Navigation tap"
            description="Control the optional soft sound when changing pages."
            checked={preferences.navigationEnabled}
            disabled={!preferences.enabled}
            onCheckedChange={(checked) => updatePreferences({ navigationEnabled: checked })}
          />

          <div className="space-y-2">
            <label htmlFor="sound-volume" className="flex items-center justify-between text-sm font-medium">
              <span>Volume</span>
              <output htmlFor="sound-volume" data-testid="text-sound-volume">{Math.round(preferences.volume * 100)}%</output>
            </label>
            <input
              id="sound-volume"
              data-testid="input-sound-volume"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={preferences.volume}
              onChange={(event) => updatePreferences({ volume: Number(event.target.value) })}
              className="h-8 w-full accent-primary"
              aria-label="Sound volume"
            />
            <p className="text-xs text-muted-foreground">Default: 25%. Set to 0% to keep effects silent.</p>
          </div>

          <div className="flex flex-col gap-2 rounded-2xl border border-border bg-secondary/25 p-3 sm:flex-row sm:items-center">
            <label htmlFor="sound-preview" className="sr-only">Sound to preview</label>
            <select
              id="sound-preview"
              data-testid="select-sound-preview"
              value={previewCue}
              onChange={(event) => setPreviewCue(event.target.value as SoundCue)}
              className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-background px-3 text-sm"
            >
              {SOUND_OPTIONS.map((option) => (
                <option key={option.cue} value={option.cue}>{option.label}</option>
              ))}
            </select>
            <Button
              type="button"
              data-testid="button-preview-sound"
              variant="outline"
              className="min-h-10 rounded-full"
              onClick={preview}
              disabled={preferences.volume === 0}
            >
              Preview sound
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Preferences stay in this browser for your account. Audio is synthesized locally; no sound files or extra services are used.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PreferenceSwitch({
  id,
  testId,
  title,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  testId: string;
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-2xl border border-border bg-card p-3.5">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium">{title}</label>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <Switch
        id={id}
        data-testid={testId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        aria-label={title}
      />
    </div>
  );
}
