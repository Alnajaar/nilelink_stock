import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, Store, Mail, CheckCircle2 } from 'lucide-react';
import { ApiService } from '../services/apiService';
import { useI18n } from '../i18n/I18nProvider';

interface OwnerLoginProps {
  onSubmit: (email: string, password: string) => Promise<void>;
  onBack: () => void;
  googleClientId?: string | null;
  onGoogleCredential?: (credential: string) => Promise<void>;
}

let initializedGoogleClientId: string | null = null;
let activeGoogleCredentialHandler: ((credential: string) => void) | null = null;

export const OwnerLogin: React.FC<OwnerLoginProps> = ({ onSubmit, onBack, googleClientId, onGoogleCredential }) => {
  const { t } = useI18n();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showForgot, setShowForgot] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotSent, setForgotSent] = useState(false);
  const [forgotError, setForgotError] = useState('');
  const googleButtonRef = useRef<HTMLDivElement>(null);
  const hasGoogleCredentialHandler = Boolean(onGoogleCredential);
  const googleCredentialHandlerRef = useRef(onGoogleCredential);
  googleCredentialHandlerRef.current = onGoogleCredential;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onSubmit(email.trim(), password);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('shell:ownerLogin.error.failed'));
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async (event: FormEvent) => {
    event.preventDefault();
    setForgotBusy(true);
    setForgotError('');
    try {
      await ApiService.forgotPassword(forgotEmail.trim());
      setForgotSent(true);
    } catch (reason) {
      setForgotError(reason instanceof Error ? reason.message : 'Could not send reset link.');
    } finally {
      setForgotBusy(false);
    }
  };

  // Render Google Sign-In button
  useEffect(() => {
    if (!googleClientId || !googleButtonRef.current || !hasGoogleCredentialHandler || showForgot) return;
    const credentialHandler = (credential: string) => {
      void googleCredentialHandlerRef.current?.(credential);
    };
    activeGoogleCredentialHandler = credentialHandler;
    const tryRender = () => {
      if (typeof google === 'undefined' || !google?.accounts?.id) return false;
      if (initializedGoogleClientId !== googleClientId) {
        google.accounts.id.initialize({
          client_id: googleClientId,
          callback: response => activeGoogleCredentialHandler?.(response.credential),
          auto_select: false,
          cancel_on_tap_outside: true
        });
        initializedGoogleClientId = googleClientId;
      }
      if (googleButtonRef.current) {
        google.accounts.id.renderButton(googleButtonRef.current, {
          theme: 'filled_black',
          size: 'large',
          shape: 'pill',
          text: 'signin_with',
          width: 360
        });
      }
      return true;
    };
    if (!tryRender()) {
      // Script might still be loading; retry a few times
      let attempts = 0;
      const timer = setInterval(() => {
        if (tryRender() || ++attempts > 20) clearInterval(timer);
      }, 250);
      return () => {
        clearInterval(timer);
        if (activeGoogleCredentialHandler === credentialHandler) activeGoogleCredentialHandler = null;
      };
    }
    return () => {
      if (activeGoogleCredentialHandler === credentialHandler) activeGoogleCredentialHandler = null;
      googleButtonRef.current?.replaceChildren();
    };
  }, [googleClientId, hasGoogleCredentialHandler, showForgot]);

  if (showForgot) {
    if (forgotSent) {
      return (
        <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl space-y-5 text-center">
            <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/40 flex items-center justify-center">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold">{t('auth:resetSentTitle')}</h1>
            <p className="text-sm text-slate-400">
              {t('auth:resetSentBody', { email: forgotEmail.trim() })}
            </p>
            <button
              type="button"
              onClick={() => { setShowForgot(false); setForgotSent(false); setForgotEmail(''); }}
              className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('auth:backToSignIn')}
            </button>
          </div>
        </main>
      );
    }

    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <form onSubmit={submitForgot} className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl space-y-5">
          <button type="button" onClick={() => setShowForgot(false)} className="text-xs text-slate-400 hover:text-white flex items-center gap-2">
            <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('auth:backToSignIn')}
          </button>
          <div className="text-center">
            <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
              <Mail className="w-7 h-7" />
            </div>
            <h1 className="text-xl font-bold">{t('auth:resetTitle')}</h1>
            <p className="text-sm text-slate-400 mt-1">{t('auth:resetSubtitle')}</p>
          </div>
          <label className="block text-xs font-semibold text-slate-300">
            {t('auth:email')}
            <input
              autoComplete="email"
              required
              type="email"
              value={forgotEmail}
              onChange={event => setForgotEmail(event.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm"
            />
          </label>
          {forgotError && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{forgotError}</p>}
          <button
            disabled={forgotBusy}
            className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2"
          >
            <Mail className="w-4 h-4" /> {forgotBusy ? t('auth:busy') : t('auth:sendResetLink')}
          </button>
        </form>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl space-y-5">
        <button type="button" onClick={onBack} className="text-xs text-slate-400 hover:text-white flex items-center gap-2">
          <ArrowLeft className="w-4 h-4 rtl-flip" /> {t('shell:ownerLogin.back.publicSite')}
        </button>
        <div className="text-center">
          <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
            <Store className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">{t('shell:ownerLogin.title')}</h1>
          <p className="text-sm text-slate-400 mt-1">{t('shell:ownerLogin.subtitle')}</p>
        </div>
        <label className="block text-xs font-semibold text-slate-300">
          {t('shell:ownerLogin.input.email')}
          <input autoComplete="username" required type="email" value={email} onChange={event => setEmail(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm" />
        </label>
        <label className="block text-xs font-semibold text-slate-300">
          {t('shell:ownerLogin.input.password')}
          <input autoComplete="current-password" required type="password" value={password} onChange={event => setPassword(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm" />
        </label>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => { setShowForgot(true); setForgotEmail(email); }}
            className="text-xs text-amber-400/80 hover:text-amber-300 transition-colors"
          >
            {t('auth:forgotPassword')}
          </button>
        </div>
        {error && <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{error}</p>}
        <button disabled={busy} className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2">
          <KeyRound className="w-4 h-4" /> {busy ? t('shell:ownerLogin.button.busy') : t('shell:ownerLogin.button.signIn')}
        </button>

        {/* Google Sign-In */}
        {googleClientId && (
          <>
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <div className="flex-1 border-t border-slate-700" />
              <span>{t('auth:or')}</span>
              <div className="flex-1 border-t border-slate-700" />
            </div>
            <div ref={googleButtonRef} className="flex justify-center" />
          </>
        )}
      </form>
    </main>
  );
};
