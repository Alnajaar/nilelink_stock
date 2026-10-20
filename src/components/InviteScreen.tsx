import React, { useEffect, useState } from 'react';
import { KeyRound, Loader2, ShieldCheck, UserPlus, ArrowLeft, AlertCircle } from 'lucide-react';
import { ApiService, PublicInviteInfo, SessionUser } from '../services/apiService';

interface InviteScreenProps {
  token: string;
  onAuthenticated: (user: SessionUser) => void;
  onExit: () => void;
}

export const InviteScreen: React.FC<InviteScreenProps> = ({ token, onAuthenticated, onExit }) => {
  const [info, setInfo] = useState<PublicInviteInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    ApiService.getInviteInfo(token)
      .then(result => {
        if (active) setInfo(result);
      })
      .catch(error => {
        if (active) setLoadError(error instanceof Error ? error.message : 'This invite link could not be opened.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token]);

  const requiresSetup = info?.requiresPinSetup ?? false;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitError('');
    if (!/^\d{6,8}$/.test(pin)) {
      setSubmitError('Enter a PIN that is 6 to 8 digits.');
      return;
    }
    if (requiresSetup && pin !== confirmPin) {
      setSubmitError('The two PINs do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const user = requiresSetup
        ? await ApiService.acceptInvite(token, pin)
        : await ApiService.signInWithInvite(token, pin);
      onAuthenticated(user);
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Sign-in failed. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden">
        <div className="bg-slate-900 px-6 py-7 text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
            {requiresSetup ? <UserPlus className="w-7 h-7 text-amber-400" /> : <KeyRound className="w-7 h-7 text-amber-400" />}
          </div>
          <h1 className="mt-4 text-xl font-bold text-white">NileLink Stock</h1>
          <p className="mt-1 text-sm text-slate-400">Team access</p>
        </div>

        <div className="p-6 space-y-5">
          {loading && (
            <div className="flex items-center justify-center gap-2 py-10 text-slate-500 text-sm">
              <Loader2 className="w-4 h-4 animate-spin" /> Checking your invite…
            </div>
          )}

          {!loading && loadError && (
            <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{loadError}</span>
            </div>
          )}

          {!loading && info && (
            <>
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 text-center">
                <p className="text-xs uppercase tracking-wide text-slate-400 font-semibold">You have been invited to</p>
                <p className="mt-1 text-lg font-bold text-slate-900">{info.tenantName}</p>
                <p className="mt-1 text-sm text-slate-600">
                  Welcome, <strong className="text-slate-800">{info.employeeName}</strong>
                </p>
                <span className="mt-2 inline-block rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold uppercase px-2.5 py-0.5">
                  {info.role}
                </span>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="text-center text-sm text-slate-600">
                  {requiresSetup
                    ? 'Create your personal PIN to activate your account.'
                    : 'Enter your PIN to sign in to your terminal.'}
                </div>
                <label className="block text-xs font-semibold text-slate-700">
                  {requiresSetup ? 'Choose a PIN (6–8 digits)' : 'Your PIN'}
                  <input
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    value={pin}
                    maxLength={8}
                    onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-center text-lg tracking-[0.4em] font-mono"
                    autoFocus
                  />
                </label>
                {requiresSetup && (
                  <label className="block text-xs font-semibold text-slate-700">
                    Confirm PIN
                    <input
                      type="password"
                      inputMode="numeric"
                      autoComplete="off"
                      value={confirmPin}
                      maxLength={8}
                      onChange={e => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                      className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-center text-lg tracking-[0.4em] font-mono"
                    />
                  </label>
                )}

                {submitError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 flex items-center gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" /> {submitError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || pin.length < 6}
                  className="w-full h-11 rounded-xl bg-amber-500 hover:bg-amber-400 text-amber-950 font-bold flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  {submitting ? 'Please wait…' : requiresSetup ? 'Activate & Enter' : 'Sign In'}
                </button>
              </form>
            </>
          )}

          <button
            type="button"
            onClick={onExit}
            className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl-flip" /> Back to site
          </button>
        </div>
      </div>
    </div>
  );
};
