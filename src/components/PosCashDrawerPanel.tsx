import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle, ArrowUpCircle, Banknote, Lock, Scale, Wallet, X
} from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { formatMinorAmount, parseMinorAmount } from '../../shared/posMath';
import type { PosCashMovement, PosRegisterCashSummary } from '../services/apiService';

type MovementType = 'pay_in' | 'pay_out';

export interface PosCashDrawerPanelProps {
  open: boolean;
  registerName: string;
  currency: string;
  canManage: boolean;
  loading: boolean;
  summary: PosRegisterCashSummary | null;
  movements: PosCashMovement[];
  busy: boolean;
  error: string;
  onClose: () => void;
  /** Stable identity: the panel calls it once per open, not once per render. */
  onRefresh: () => void;
  onMovement: (type: MovementType, amountMinor: number, reason: string) => Promise<boolean>;
  onCloseRegister: (countedCashMinor: number, blindCount: boolean) => Promise<boolean>;
}

/**
 * The till's cash position and the two things a cashier must be able to do with
 * it: pay money in or out with a reason, and count the drawer and close.
 *
 * The panel is a bottom sheet on a phone (thumb reach) and a side sheet from
 * 768 px up. Every number is an integer minor unit; the inputs are parsed with
 * `parseMinorAmount` so nothing goes through floating point.
 */
export const PosCashDrawerPanel: React.FC<PosCashDrawerPanelProps> = ({
  open,
  registerName,
  currency,
  canManage,
  loading,
  summary,
  movements,
  busy,
  error,
  onClose,
  onRefresh,
  onMovement,
  onCloseRegister
}) => {
  const { t, language, formatCurrencyMinor, formatDateTime, formatTime } = useI18n();
  const money = (minor: number) => formatCurrencyMinor(minor, currency);

  const [mode, setMode] = useState<MovementType>('pay_in');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [movementError, setMovementError] = useState('');
  const [isCounting, setIsCounting] = useState(false);
  const [counted, setCounted] = useState('');
  const [blindCount, setBlindCount] = useState(false);

  useEffect(() => {
    if (!open) return;
    setMode('pay_in');
    setAmount('');
    setReason('');
    setMovementError('');
    setIsCounting(false);
    setCounted('');
    setBlindCount(false);
    onRefresh();
  }, [open, onRefresh]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [busy, open, onClose]);

  const countedMinor = parseMinorAmount(counted);
  const previewOverShort = useMemo(() => {
    if (countedMinor === null || !summary || blindCount) return null;
    return countedMinor - summary.expectedCashMinor;
  }, [blindCount, countedMinor, summary]);

  if (!open) return null;

  const submitMovement = async (): Promise<void> => {
    const parsed = parseMinorAmount(amount);
    if (parsed === null || parsed <= 0) {
      setMovementError(t('app:pos.movementAmountInvalid'));
      return;
    }
    if (reason.trim().length < 3) {
      setMovementError(t('app:pos.movementReasonRequired'));
      return;
    }
    setMovementError('');
    const done = await onMovement(mode, parsed, reason.trim());
    if (done) {
      setAmount('');
      setReason('');
    }
  };

  const submitClose = async (): Promise<void> => {
    if (countedMinor === null) {
      setMovementError(t('app:pos.countedCashInvalid'));
      return;
    }
    await onCloseRegister(countedMinor, blindCount);
  };

  const rows: Array<{ key: string; label: string; value: number; sign?: '+' | '-' }> = summary
    ? [
        { key: 'float', value: summary.openingFloatMinor, label: t('app:pos.openingFloatShort') },
        { key: 'cash-sales', value: summary.cashSalesMinor, label: t('app:pos.cashSales'), sign: '+' },
        { key: 'cash-refunds', value: summary.cashRefundsMinor, label: t('app:pos.cashRefunded'), sign: '-' },
        { key: 'pay-in', value: summary.payInTotalMinor, label: t('app:pos.paidIn'), sign: '+' },
        { key: 'pay-out', value: summary.payOutTotalMinor, label: t('app:pos.paidOut'), sign: '-' }
      ] as Array<{ key: string; label: string; value: number; sign?: '+' | '-' }>
    : [];

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      <button
        type="button"
        aria-hidden="true"
        tabIndex={-1}
        onClick={() => { if (!busy) onClose(); }}
        className="absolute inset-0 bg-slate-950/50"
      />
      {/* Bottom sheet on a phone, side sheet pinned to the logical end from sm. */}
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-drawer-title"
        dir={language === 'ar' ? 'rtl' : 'ltr'}
        data-testid="cash-drawer-panel"
        className="absolute inset-x-0 bottom-0 flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:inset-x-auto sm:inset-y-0 sm:end-0 sm:max-h-none sm:max-w-md sm:rounded-none"
      >
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" />
        <header className="flex items-start justify-between gap-3 px-4 pb-2 pt-3">
          <div className="min-w-0">
            <h2 id="pos-drawer-title" className="flex items-center gap-2 text-lg font-bold text-slate-900">
              <Wallet className="h-4 w-4 text-emerald-700" />
              {t('app:pos.cashDrawer')}
            </h2>
            <p className="text-xs text-slate-500">{t('app:pos.cashDrawerHint', { register: registerName })}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            data-testid="close-cash-drawer"
            aria-label={t('app:pos.cancel')}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 pb-4">
          {!canManage && (
            <p className="flex items-center gap-1.5 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              <Lock className="h-3.5 w-3.5" />{t('app:pos.cashRequiresManager')}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>
          )}

          <div className="rounded-2xl bg-slate-900 p-4 text-white">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">
              {t('app:pos.expectedInDrawer')}
            </p>
            {loading && !summary ? (
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-400">—</p>
            ) : blindCount && isCounting ? (
              <p data-testid="drawer-expected-hidden" className="mt-1 text-base font-semibold text-slate-300">
                {t('app:pos.zr.hidden')}
              </p>
            ) : (
              <p data-testid="drawer-expected" className="mt-1 text-3xl font-bold tabular-nums" dir="ltr">
                {money(summary?.expectedCashMinor ?? 0)}
              </p>
            )}
            <dl className="mt-3 space-y-1 text-xs">
              {rows.map(row => (
                <div key={row.key} className="flex items-center justify-between gap-2">
                  <dt className="text-slate-300">
                    {row.label}
                    {row.sign ? <span className="ms-1 text-slate-400">({row.sign})</span> : null}
                  </dt>
                  <dd className="tabular-nums text-slate-100" dir="ltr">{money(row.value)}</dd>
                </div>
              ))}
              {!summary && !loading && (
                <p className="text-slate-400">{t('app:pos.cashSummaryFailed')}</p>
              )}
            </dl>
          </div>

          <section className="rounded-2xl border border-slate-200 p-3">
            <div role="tablist" aria-label={t('app:pos.movements')} className="grid grid-cols-2 gap-2">
              {([
                { value: 'pay_in' as const, label: 'app:pos.payIn', Icon: ArrowDownCircle, tone: 'emerald' },
                { value: 'pay_out' as const, label: 'app:pos.payOut', Icon: ArrowUpCircle, tone: 'amber' }
              ]).map(option => {
                const selected = mode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`drawer-mode-${option.value}`}
                    disabled={!canManage || busy}
                    onClick={() => { setMode(option.value); setMovementError(''); }}
                    className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border text-sm font-bold disabled:opacity-50 ${
                      selected
                        ? option.tone === 'emerald'
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                          : 'border-amber-500 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    <option.Icon className="h-4 w-4" />
                    {t(option.label)}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 space-y-2">
              <label className="block text-xs font-semibold text-slate-600" htmlFor="drawer-amount">
                {t('app:pos.amount')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="drawer-amount"
                  data-testid="drawer-amount"
                  value={amount}
                  onChange={event => setAmount(event.target.value)}
                  disabled={!canManage || busy}
                  inputMode="decimal"
                  className="h-11 flex-1 rounded-xl border border-slate-300 px-3 text-sm tabular-nums outline-none focus:border-slate-800"
                />
                <span className="text-xs font-semibold uppercase text-slate-500">{currency}</span>
              </div>
              <input
                aria-label={t('app:pos.reason')}
                data-testid="drawer-reason"
                value={reason}
                onChange={event => setReason(event.target.value)}
                disabled={!canManage || busy}
                placeholder={t('app:pos.movementReasonPlaceholder')}
                maxLength={240}
                className="h-11 w-full rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-slate-800"
              />
              {movementError && <p role="alert" className="text-xs font-semibold text-red-700">{movementError}</p>}
              <button
                type="button"
                data-testid="record-movement"
                disabled={!canManage || busy}
                onClick={() => void submitMovement()}
                className="h-11 w-full rounded-xl bg-slate-900 text-sm font-bold text-white disabled:opacity-50"
              >
                {t('app:pos.recordMovement')}
              </button>
            </div>
          </section>

          <section>
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('app:pos.movements')}</h3>
            {movements.length === 0 ? (
              <p data-testid="drawer-no-movements" className="mt-1 text-xs text-slate-500">{t('app:pos.noMovements')}</p>
            ) : (
              <ul data-testid="drawer-movements" className="mt-1 space-y-1">
                {movements.map(movement => (
                  <li key={movement.id} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5">
                    <span className="min-w-0">
                      <span className={`block text-[11px] font-bold ${movement.type === 'pay_in' ? 'text-emerald-800' : 'text-amber-800'}`}>
                        {movement.type === 'pay_in' ? t('app:pos.paidIn') : t('app:pos.paidOut')}
                      </span>
                      <span className="block truncate text-[11px] text-slate-600">{movement.reason}</span>
                      <span className="block text-[10px] text-slate-400">{formatTime(movement.createdAt)}</span>
                    </span>
                    <span className="shrink-0 text-xs font-bold tabular-nums text-slate-800" dir="ltr">
                      {movement.type === 'pay_in' ? '+' : '−'}{money(movement.amountMinor)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {!isCounting ? (
            <button
              type="button"
              data-testid="start-close-register"
              disabled={!canManage || busy}
              onClick={() => setIsCounting(true)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-red-300 bg-red-50 text-sm font-bold text-red-800 disabled:opacity-50"
            >
              <Banknote className="h-4 w-4" />
              {t('app:pos.closeRegister')}
            </button>
          ) : (
            <section className="space-y-2 rounded-2xl border border-red-200 bg-red-50/40 p-3">
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-red-900">
                <Scale className="h-4 w-4" />{t('app:pos.closeRegisterTitle')}
              </h3>
              <p className="text-xs text-red-900/80">{t('app:pos.closeRegisterBody')}</p>
              <label className="block text-xs font-semibold text-slate-700" htmlFor="drawer-counted">
                {t('app:pos.countedCash')}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="drawer-counted"
                  data-testid="drawer-counted"
                  value={counted}
                  onChange={event => setCounted(event.target.value)}
                  disabled={busy}
                  inputMode="decimal"
                  className="h-11 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm tabular-nums outline-none focus:border-slate-800"
                />
                <span className="text-xs font-semibold uppercase text-slate-500">{currency}</span>
              </div>
              {previewOverShort !== null && (
                <p data-testid="drawer-over-short-preview" className="text-xs font-bold text-slate-700">
                  {previewOverShort === 0
                    ? t('app:pos.overShortExact')
                    : previewOverShort > 0
                      ? t('app:pos.overShortOver', { amount: money(previewOverShort) })
                      : t('app:pos.overShortShort', { amount: money(-previewOverShort) })}
                </p>
              )}
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  data-testid="drawer-blind-count"
                  checked={blindCount}
                  onChange={event => setBlindCount(event.target.checked)}
                  className="h-4 w-4 accent-red-700"
                />
                {t('app:pos.blindCountField')}
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setIsCounting(false)}
                  disabled={busy}
                  className="h-11 flex-1 rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700"
                >
                  {t('app:pos.cancel')}
                </button>
                <button
                  type="button"
                  data-testid="confirm-close-register"
                  disabled={busy}
                  onClick={() => void submitClose()}
                  className="h-11 flex-[2] rounded-xl bg-red-700 text-sm font-bold text-white disabled:opacity-50"
                >
                  {busy ? t('app:pos.closingRegister') : t('app:pos.confirmCloseRegister')}
                </button>
              </div>
            </section>
          )}
          <p className="text-[10px] text-slate-400">{formatDateTime(new Date().toISOString())}</p>
        </div>
      </section>
    </div>
  );
};

export default PosCashDrawerPanel;
