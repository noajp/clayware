'use client';

import { Button } from '@/ui/button';
import { InlineField, InlineInput } from '@/Function/shared/InlineField';

import { useId, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuthContext } from '@/providers/AuthProvider';
import { useI18n } from '@/Function/i18n/I18nProvider';
import { Check, Eye, EyeOff } from '@/ui/icons';
import { AuthShell } from './AuthShell';

export function AuthPage() {
  const { t } = useI18n();
  const { signIn, signUp } = useAuthContext();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [passwordShown, setPasswordShown] = useState(false);
  const [signUpSuccess, setSignUpSuccess] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const ids = { name: useId(), email: useId(), password: useId(), hint: useId(), error: useId() };

  // Supabase's English sentences, for the failures a person can act on.
  const readableAuthError = (message: string): string => {
    if (/invalid login credentials/i.test(message)) return t('The email or password is not correct.');
    if (/email not confirmed/i.test(message)) return t('Confirm your email first: open the link we sent you.');
    if (/already registered|already been registered/i.test(message)) return t('An account with this email already exists. Sign in instead.');
    return message;
  };

  const sendReset = async () => {
    setError(null);
    if (!email.trim()) { setError(t('Enter your email, then choose “Forgot password?” again.')); return; }
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(email.trim());
    if (resetError) { setError(readableAuthError(resetError.message)); return; }
    setResetSent(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (mode === 'signup') {
        await signUp(email, password, displayName);
        setSignUpSuccess(true);
      } else {
        await signIn(email, password);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? readableAuthError(err.message) : t('Something went wrong'));
    } finally {
      setLoading(false);
    }
  };

  if (signUpSuccess) {
    return (
      <AuthShell>
        <div className="mb-5 grid size-11 place-items-center rounded-full bg-[var(--accent-default)] text-[var(--primary-foreground)]">
          <Check size={22} strokeWidth={2.5} aria-hidden="true" />
        </div>
        <h1 className="mb-2 text-[24px] font-semibold leading-8 text-foreground">{t('Check your email')}</h1>
        <p className="mb-6 text-[13px] leading-5 text-muted-foreground">
          {t('We sent a confirmation link to {email}', { email })}
        </p>
        <Button variant="secondary" size="lg" className="w-full" onClick={() => { setSignUpSuccess(false); setMode('signin'); }}>
          {t('Back to sign in')}
        </Button>
      </AuthShell>
    );
  }

  const signin = mode === 'signin';
  const shownLabel = t(passwordShown ? 'Hide password' : 'Show password');
  return (
    <AuthShell>
      <h1 className="text-[24px] font-semibold leading-8 text-foreground">
        {t(signin ? 'Sign in to Clayware' : 'Create an account')}
      </h1>
      <p className="mb-7 mt-1 text-[13px] leading-5 text-muted-foreground">
        {t(signin ? "Don't have an account? " : 'Already have an account? ')}
        <button type="button"
          onClick={() => { setMode(signin ? 'signup' : 'signin'); setError(null); setResetSent(false); }}
          className="font-medium text-foreground underline decoration-[var(--border-strong)] underline-offset-4 transition-colors hover:decoration-current">
          {t(signin ? 'Sign up' : 'Sign in')}
        </button>
      </p>

      <form onSubmit={handleSubmit} className="space-y-4">
        {!signin && (
          <InlineField label={t('Name')} htmlFor={ids.name}>
            <InlineInput id={ids.name} autoComplete="name" type="text" value={displayName}
              onChange={(e) => setDisplayName(e.target.value)} className="h-10 px-3" />
          </InlineField>
        )}

        <InlineField label={t('Email')} htmlFor={ids.email}>
          <InlineInput id={ids.email} autoComplete="email" type="email" value={email} required
            aria-describedby={error ? ids.error : undefined} aria-invalid={error ? true : undefined}
            onChange={(e) => setEmail(e.target.value)} className="h-10 px-3" />
        </InlineField>

        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor={ids.password} className="block text-[12px] font-medium text-[var(--text-tertiary)]">{t('Password')}</label>
            {signin && (
              <button type="button" onClick={() => void sendReset()} className="text-[12px] text-muted-foreground transition-colors hover:text-foreground hover:underline">
                {t('Forgot password?')}
              </button>
            )}
          </div>
          <div className="relative">
            <InlineInput id={ids.password} autoComplete={signin ? 'current-password' : 'new-password'}
              type={passwordShown ? 'text' : 'password'} value={password} required minLength={signin ? undefined : 6}
              aria-describedby={[signin ? null : ids.hint, error ? ids.error : null].filter(Boolean).join(' ') || undefined} aria-invalid={error ? true : undefined}
              onChange={(e) => setPassword(e.target.value)} className="h-10 pl-3 pr-10" />
            <button type="button" aria-label={shownLabel} title={shownLabel} aria-pressed={passwordShown}
              onClick={() => setPasswordShown(!passwordShown)}
              className="absolute right-1 top-1 grid size-8 place-items-center rounded-md text-muted-foreground transition-colors hover:text-foreground">
              {passwordShown ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
          {!signin && <p id={ids.hint} className="text-[12px] leading-4 text-muted-foreground">{t('At least 6 characters')}</p>}
        </div>

        {resetSent && !error && (
          <p role="status" className="text-[13px] leading-5 text-muted-foreground">{t('Reset email sent. Check your inbox.')}</p>
        )}
        {error && (
          <div id={ids.error} role="alert" className="rounded-md border border-[var(--status-danger)]/35 bg-[var(--status-danger-subtle)] px-3 py-2">
            <p className="text-[13px] text-[var(--status-danger)]">{error}</p>
          </div>
        )}

        <Button variant="primary" size="lg" className="h-10 w-full" type="submit" disabled={loading}>
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <span aria-hidden="true" className="size-4 animate-spin rounded-full border-2 border-[var(--primary-foreground)]/30 border-t-[var(--primary-foreground)]" />
              {t(signin ? 'Signing in...' : 'Creating account...')}
            </span>
          ) : t(signin ? 'Sign in' : 'Create account')}
        </Button>
      </form>
    </AuthShell>
  );
}
