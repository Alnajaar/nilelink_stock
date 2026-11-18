import React, { FormEvent, useState } from 'react';
import { ArrowLeft, KeyRound, CheckCircle2, AlertCircle } from 'lucide-react';
import { ApiService } from '../services/apiService';

interface ResetPasswordProps {
  token: string;
  onBackToLogin: () => void;
}

export const ResetPassword: React.FC<ResetPasswordProps> = ({ token, onBackToLogin }) => {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (newPassword.length < 14) {
      setError('Password must be at least 14 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await ApiService.resetPassword(token, newPassword);
      setSuccess(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not reset password.');
    } finally {
      setBusy(false);
    }
  };

  if (success) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl space-y-5 text-center">
          <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/40 flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">Password reset</h1>
          <p className="text-sm text-slate-400">
            Your password has been updated successfully. You can now sign in with your new password.
          </p>
          <button
            type="button"
            onClick={onBackToLogin}
            className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-sm font-bold flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4" /> Go to sign in
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900 p-7 shadow-2xl space-y-5">
        <button type="button" onClick={onBackToLogin} className="text-xs text-slate-400 hover:text-white flex items-center gap-2">
          <ArrowLeft className="w-4 h-4 rtl-flip" /> Back to sign in
        </button>
        <div className="text-center">
          <div className="mx-auto mb-4 w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
            <KeyRound className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold">Set a new password</h1>
          <p className="text-sm text-slate-400 mt-1">Choose a strong password (at least 14 characters).</p>
        </div>
        <label className="block text-xs font-semibold text-slate-300">
          New password
          <input
            autoComplete="new-password"
            required
            type="password"
            minLength={14}
            value={newPassword}
            onChange={event => setNewPassword(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm"
          />
        </label>
        <label className="block text-xs font-semibold text-slate-300">
          Confirm new password
          <input
            autoComplete="new-password"
            required
            type="password"
            minLength={14}
            value={confirmPassword}
            onChange={event => setConfirmPassword(event.target.value)}
            className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm"
          />
        </label>
        {error && (
          <p role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
          </p>
        )}
        <button
          disabled={busy}
          className="w-full h-11 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2"
        >
          <KeyRound className="w-4 h-4" /> {busy ? 'Resetting…' : 'Reset password'}
        </button>
      </form>
    </main>
  );
};
