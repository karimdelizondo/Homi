import {
  canPlaySound,
  claimSoundEvent,
  readSoundPreferences,
  type SoundCue,
} from '@/lib/sound-preferences';

type Tone = { frequency: number; duration: number; delay?: number; endFrequency?: number };

const SOUND_PATTERNS: Record<SoundCue, Tone[]> = {
  navigation: [{ frequency: 520, duration: 0.035 }],
  'simulated-purchase': [
    { frequency: 523, duration: 0.09 },
    { frequency: 659, duration: 0.13, delay: 0.1 },
  ],
  restock: [{ frequency: 440, endFrequency: 660, duration: 0.13 }],
  consume: [{ frequency: 740, duration: 0.045 }],
  approval: [
    { frequency: 392, duration: 0.16 },
    { frequency: 494, duration: 0.16 },
    { frequency: 587, duration: 0.2, delay: 0.13 },
  ],
  notification: [{ frequency: 880, duration: 0.1 }],
  'ai-complete': [
    { frequency: 659, duration: 0.08 },
    { frequency: 784, duration: 0.08, delay: 0.065 },
    { frequency: 988, duration: 0.12, delay: 0.13 },
  ],
  error: [
    { frequency: 294, duration: 0.09 },
    { frequency: 247, duration: 0.12, delay: 0.1 },
  ],
};

let audioContext: AudioContext | null = null;
let audioUnlocked = false;
const recentEvents = new Map<string, number>();

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof window.AudioContext === 'undefined') return null;
  try {
    if (!audioContext || audioContext.state === 'closed') audioContext = new window.AudioContext();
    return audioContext;
  } catch {
    return null;
  }
}

export function unlockAudio(userId: string | null, allowPreview = false): void {
  const preferences = readSoundPreferences(userId);
  if (!preferences.enabled && !allowPreview) return;
  const context = getAudioContext();
  if (!context) return;
  audioUnlocked = true;
  if (context.state === 'suspended') {
    void context.resume().catch(() => {
      audioUnlocked = false;
    });
  }
}

function playPattern(cue: SoundCue, volume: number, context: AudioContext): void {
  const startedAt = context.currentTime;
  const peak = Math.max(0.0005, Math.min(0.075, volume * 0.2));
  for (const tone of SOUND_PATTERNS[cue]) {
    const startAt = startedAt + (tone.delay ?? 0);
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = cue === 'error' ? 'triangle' : 'sine';
      oscillator.frequency.setValueAtTime(tone.frequency, startAt);
      if (tone.endFrequency) {
        oscillator.frequency.exponentialRampToValueAtTime(tone.endFrequency, startAt + tone.duration);
      }
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(peak, startAt + Math.min(0.012, tone.duration / 3));
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + tone.duration);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + tone.duration + 0.01);
    } catch {
      // Unsupported or interrupted audio should never affect the household action.
    }
  }
}

export function playSound(
  cue: SoundCue,
  userId: string | null,
  options: { eventKey?: string; preview?: boolean } = {},
): boolean {
  const preferences = readSoundPreferences(userId);
  if (preferences.volume <= 0 || (!options.preview && !canPlaySound(preferences, cue))) return false;
  if (!audioUnlocked) return false;
  const dedupeKey = options.eventKey ? `${userId ?? 'anonymous'}:${cue}:${options.eventKey}` : undefined;
  if (!claimSoundEvent(dedupeKey, Date.now(), recentEvents)) return false;
  const context = getAudioContext();
  if (!context) return false;
  const schedule = () => playPattern(cue, preferences.volume, context);
  if (context.state === 'suspended') {
    void context.resume().then(schedule).catch(() => undefined);
  } else if (context.state === 'running') {
    schedule();
  }
  return true;
}
