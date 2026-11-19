import { useState } from 'react';
import { Link, Redirect } from 'wouter';
import { ArrowRight, MailCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { captureJoinToken, usePageMeta } from '@/lib/util';
import { authErrorMessage, validAuthForm, authRedirectUrl, verificationRequest } from '@/lib/auth-form';
import { Logo, ErrorPanel } from '@/components/homi';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

type Mode = 'login' | 'register' | 'forgot';

export default function AuthPage() {
  const { client, session, ready, recovery, config, configError, retryConfig, configLoading } = useAuth();
  const [mode, setMode] = useState<Mode>('login');
  usePageMeta(recovery ? 'Reset password' : mode === 'register' ? 'Create account' : 'Sign in', 'Sign in to Homi, the shared home essentials companion for Calgary roommates.');
  const joinToken = captureJoinToken();
  if (session && !recovery) return <Redirect to={joinToken ? '/onboarding' : '/dashboard'} />;

  return (
    <div className="grid min-h-[100dvh] lg:grid-cols-[1.1fr_1fr]">
      <aside className="chinook-sky relative hidden overflow-hidden p-12 text-primary-foreground lg:flex lg:flex-col">
        <Logo light />
        <div className="mt-auto max-w-lg">
          <p className="font-mono text-xs uppercase tracking-[0.25em] opacity-70">For 2 to 5 roommates in Calgary</p>
          <h1 className="font-display mt-4 text-6xl font-semibold leading-[1.02]">Nobody should be the only one who notices the dish soap is gone.</h1>
          <p className="mt-6 text-lg opacity-85">Homi keeps the shared shelf visible. Log what you use, flag what is running low, and see who has been carrying the house.</p>
        </div>
        <svg className="absolute inset-x-0 bottom-0 w-full opacity-40" viewBox="0 0 400 80" preserveAspectRatio="none" aria-hidden>
          <path d="M0 80 L50 34 L80 52 L140 12 L200 58 L250 26 L310 60 L360 30 L400 48 L400 80Z" fill="hsl(var(--primary) / .78)" />
        </svg>
      </aside>
      <main className="flex items-center justify-center p-6">
        <div className="rise w-full max-w-sm">
          <div className="mb-10 lg:hidden"><Logo /></div>
          {configLoading || !ready ? (
            <div className="space-y-3"><div className="h-10 animate-pulse rounded-xl bg-muted" /><div className="h-40 animate-pulse rounded-2xl bg-muted/60" /></div>
          ) : configError ? (
            <ErrorPanel error={configError} onRetry={retryConfig} />
          ) : !config?.configured || !client ? (
            <div className="rounded-2xl border border-border bg-card p-6">
              <h2 className="font-display text-2xl font-semibold">Sign-in is not set up yet</h2>
              <p className="mt-2 text-sm text-muted-foreground">Supabase credentials are missing on the server. Once they are added, accounts will work here. Meanwhile, the sample home is open to look around.</p>
            </div>
          ) : recovery ? (
            <ResetForm />
          ) : (
            <AuthForms mode={mode} setMode={setMode} />
          )}
          {joinToken && !recovery && <p className="mt-4 rounded-xl bg-accent/10 px-3 py-2 text-sm">You have a household invite waiting. Sign in or create an account to accept it.</p>}
          <Link href="/demo" data-testid="link-demo" className="group mt-8 flex items-center justify-between rounded-2xl border border-dashed border-primary/30 px-4 py-3 text-sm transition hover:border-primary hover:bg-card">
            <span><b>Peek at a sample home</b><br /><span className="text-muted-foreground">Read-only and fictional. No account needed.</span></span>
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>
      </main>
    </div>
  );
}

function AuthForms({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const { client } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<null | 'verify' | 'reset'>(null);

  const resendVerification = async () => {
    if (!client || busy || !validAuthForm('forgot', email, '', '')) return;
    setBusy(true);
    setErr(null);
    try {
      const { error } = await client.auth.resend(
        verificationRequest(email, window.location.origin, import.meta.env.BASE_URL),
      );
      if (error) throw error;
      setSent('verify');
    } catch (error) {
      setErr(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setBusy(true); setErr(null);
    try {
      const redirect = authRedirectUrl(window.location.origin, import.meta.env.BASE_URL);
      if (mode === 'login') {
        const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
      } else if (mode === 'register') {
        const { data, error } = await client.auth.signUp({ email: email.trim(), password, options: { data: { display_name: name.trim() }, emailRedirectTo: redirect } });
        if (error) throw error;
        if (!data.session) setSent('verify');
      } else {
        const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirect });
        if (error) throw error;
        setSent('reset');
      }
    } catch (x) {
      setErr(authErrorMessage(x));
    } finally { setBusy(false); }
  };

  if (sent)
    return (
      <div data-testid="panel-email-sent" className="rise rounded-2xl border border-border bg-card p-6">
        <MailCheck className="h-8 w-8 text-accent" />
        <h2 className="font-display mt-3 text-2xl font-semibold">Check {email}</h2>
        <p role="status" className="mt-2 text-sm text-muted-foreground">{sent === 'verify' ? 'If this address has an account awaiting verification, a confirmation email has been requested. Check your inbox and spam folder, and use the newest link.' : 'If that address has an account, a reset link is on its way.'}</p>
        <Button variant="outline" className="mt-5 w-full" onClick={() => { setSent(null); setMode('login'); }}>Back to sign in</Button>
      </div>
    );

  const valid = validAuthForm(mode, email, password, name);
  return (
    <div>
      {mode !== 'forgot' && (
        <div className="mb-8 inline-flex rounded-full bg-secondary p-1">
          {(['login', 'register'] as const).map((m) => (
            <button key={m} data-testid={`tab-${m}`} onClick={() => { setMode(m); setErr(null); }} className={cn('rounded-full px-5 py-2 text-sm font-medium transition', mode === m ? 'bg-card shadow-sm' : 'text-muted-foreground')}>
              {m === 'login' ? 'Sign in' : 'New here'}
            </button>
          ))}
        </div>
      )}
      <h2 className="font-display text-4xl font-semibold">{mode === 'login' ? 'Welcome home.' : mode === 'register' ? 'Move in.' : 'Forgot it?'}</h2>
      <p className="mt-2 text-sm text-muted-foreground">{mode === 'forgot' ? 'We will email you a link to choose a new password.' : 'Your roommates are waiting on the shelf.'}</p>
      <form onSubmit={submit} className="mt-7 space-y-4">
        {mode === 'register' && <div className="space-y-1.5"><Label>What should roommates call you?</Label><Input data-testid="input-display-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Priya" /></div>}
        <div className="space-y-1.5"><Label>Email</Label><Input data-testid="input-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        {mode !== 'forgot' && (
          <div className="space-y-1.5">
            <div className="flex justify-between"><Label>Password</Label>{mode === 'login' && <button type="button" data-testid="link-forgot" className="text-xs text-accent hover:underline" onClick={() => setMode('forgot')}>Forgot?</button>}</div>
            <Input data-testid="input-password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode === 'register' && <p className="text-xs text-muted-foreground">At least 8 characters.</p>}
          </div>
        )}
        {err && <p data-testid="text-auth-error" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        <Button data-testid="button-auth-submit" type="submit" className="h-11 w-full rounded-full" disabled={!valid || busy}>
          {busy ? 'One moment...' : mode === 'login' ? 'Sign in' : mode === 'register' ? 'Create account' : 'Send reset link'}
        </Button>
        {mode === 'login' && (
          <Button type="button" variant="outline" className="w-full rounded-full"
            data-testid="button-resend-verification"
            disabled={busy || !validAuthForm('forgot', email, '', '')}
            onClick={resendVerification}>
            Resend verification email
          </Button>
        )}
        {mode === 'forgot' && <button type="button" className="w-full text-sm text-muted-foreground hover:text-foreground" onClick={() => setMode('login')}>Back to sign in</button>}
      </form>
    </div>
  );
}

function ResetForm() {
  const { client, clearRecovery } = useAuth();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setBusy(true); setErr(null);
    try {
      const { error } = await client.auth.updateUser({ password: pw });
      if (error) throw error;
      clearRecovery();
    } catch (error) {
      setErr(authErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <h2 className="font-display text-4xl font-semibold">New password.</h2>
      <p className="text-sm text-muted-foreground">Choose something you have not used here before.</p>
      <Input data-testid="input-new-password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
      {err && <p className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      <Button data-testid="button-reset-password" type="submit" className="h-11 w-full rounded-full" disabled={pw.length < 8 || busy}>{busy ? 'Saving...' : 'Save and continue'}</Button>
    </form>
  );
}
