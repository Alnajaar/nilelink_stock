import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronLeft, Image as ImageIcon, Percent, ReceiptText, Save, ShieldCheck, Upload, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { LocalizedError } from '../i18n/errors';
import { formatMinorAmount, parseMinorAmount, parsePercentToBps } from '../../shared/posMath';
import { isSafeItemImageUrl } from '../../shared/itemImage';
import { createItemImage, ItemImageError } from '../services/itemImage';
import type { PosSettings, PosSettingsUpdate } from '../services/apiService';
import { RECEIPT_PAPERS, receiptPaperLabel } from './PosReceipt';

export type PosSettingsDraft = Omit<PosSettingsUpdate, 'tenantId' | 'branchId'>;

type FieldError = 'maxDiscount' | 'refundLimit' | 'receiptPaper' | 'receiptFooter' | 'taxNumber';

const FOOTER_LIMIT = 240;
const TAX_NUMBER_PATTERN = /^[0-9A-Za-z-]{3,40}$/;

interface FormState {
  maxDiscount: string;
  refundLimit: string;
  taxOnDiscountedBase: boolean;
  allowNegativeStock: boolean;
  receiptPaper: PosSettings['receiptPaper'];
  autoPrintReceipt: boolean;
  receiptFooter: string;
  taxNumber: string;
  receiptCompanyName: string;
  receiptAddress: string;
  receiptPhone: string;
  receiptEmail: string;
  receiptLogoUrl: string;
}

/** 1_250 -> "12.5", 1_000 -> "10". Basis points, not money. */
function percentText(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = bps % 100;
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}`;
}

function formFromSettings(settings: PosSettings): FormState {
  return {
    maxDiscount: percentText(settings.maxDiscountBps),
    refundLimit: formatMinorAmount(settings.refundManagerLimitMinor),
    taxOnDiscountedBase: settings.taxOnDiscountedBase !== false,
    allowNegativeStock: settings.allowNegativeStock === true,
    receiptPaper: settings.receiptPaper,
    autoPrintReceipt: settings.autoPrintReceipt === true,
    receiptFooter: settings.receiptFooter ?? '',
    taxNumber: settings.taxNumber ?? '',
    receiptCompanyName: settings.receiptCompanyName ?? '',
    receiptAddress: settings.receiptAddress ?? '',
    receiptPhone: settings.receiptPhone ?? '',
    receiptEmail: settings.receiptEmail ?? '',
    receiptLogoUrl: settings.receiptLogoUrl ?? ''
  };
}

function validate(form: FormState): Partial<Record<FieldError, string>> {
  const errors: Partial<Record<FieldError, string>> = {};
  const discount = parsePercentToBps(form.maxDiscount);
  if (discount === null || discount > 10_000) errors.maxDiscount = 'app:pos.validationDiscount';
  if (parseMinorAmount(form.refundLimit) === null) errors.refundLimit = 'app:pos.validationRefundLimit';
  if (!RECEIPT_PAPERS.includes(form.receiptPaper)) errors.receiptPaper = 'app:pos.validationPaper';
  if (form.receiptFooter.trim().length > FOOTER_LIMIT) errors.receiptFooter = 'app:pos.validationFooter';
  const taxNumber = form.taxNumber.trim();
  if (taxNumber && !TAX_NUMBER_PATTERN.test(taxNumber)) errors.taxNumber = 'app:pos.validationTaxNumber';
  return errors;
}

/** Mirrors the codes `PUT /api/pos/settings` returns, so the same sentence shows up. */
const SERVER_ERROR_FIELDS: Record<string, FieldError | 'form'> = {
  pos_settings_discount_invalid: 'maxDiscount',
  pos_settings_refund_limit_invalid: 'refundLimit',
  pos_settings_paper_invalid: 'receiptPaper',
  pos_settings_tax_number_invalid: 'taxNumber',
  pos_settings_forbidden: 'form'
};

export interface PosSettingsPanelProps {
  open: boolean;
  settings: PosSettings;
  canEdit: boolean;
  currency: string;
  onClose: () => void;
  onSave: (draft: PosSettingsDraft) => Promise<void>;
}

/**
 * Owner/admin POS settings. A right-hand sheet on desktop and a full-height
 * sheet on a phone, with integer-only parsing (percent to basis points, money
 * to minor units) so what is typed is exactly what the server stores.
 */
export const PosSettingsPanel: React.FC<PosSettingsPanelProps> = ({
  open,
  settings,
  canEdit,
  currency,
  onClose,
  onSave
}) => {
  const { t, language, formatDateTime } = useI18n();
  const [form, setForm] = useState<FormState>(() => formFromSettings(settings));
  const [errors, setErrors] = useState<Partial<Record<FieldError | 'form', string>>>({});
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [logoError, setLogoError] = useState('');
  const closeRef = useRef<HTMLButtonElement>(null);
  const logoFileRef = useRef<HTMLInputElement | null>(null);

  const saved = useMemo(() => formFromSettings(settings), [settings]);
  const dirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(saved),
    [form, saved]
  );

  useEffect(() => {
    if (!open) return;
    setForm(saved);
    setErrors({});
    setLogoError('');
    setConfirmDiscard(false);
    closeRef.current?.focus();
  }, [open, saved]);

  const requestClose = useCallback(() => {
    if (saving) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  }, [dirty, onClose, saving]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (confirmDiscard) setConfirmDiscard(false);
      else requestClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [confirmDiscard, open, requestClose]);

  // A reload with unsaved limits should not silently throw them away.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const update = <Key extends keyof FormState>(key: Key, value: FormState[Key]) => {
    setForm(previous => ({ ...previous, [key]: value }));
    setErrors(previous => {
      const next = { ...previous };
      delete next[key as FieldError];
      delete next.form;
      return next;
    });
  };

  const handleLogoFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const receiptLogoUrl = await createItemImage(file);
      update('receiptLogoUrl', receiptLogoUrl);
      setLogoError('');
    } catch (error) {
      const code = error instanceof ItemImageError ? error.code : 'process';
      setLogoError(t(`sales:addItem.error.image${code.charAt(0).toUpperCase()}${code.slice(1)}`));
    }
  };

  const submit = async (): Promise<void> => {
    if (!canEdit || saving) return;
    const found = validate(form);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      return;
    }
    setSaving(true);
    setErrors({});
    try {
      await onSave({
        maxDiscountBps: parsePercentToBps(form.maxDiscount) ?? settings.maxDiscountBps,
        refundManagerLimitMinor: parseMinorAmount(form.refundLimit) ?? settings.refundManagerLimitMinor,
        taxOnDiscountedBase: form.taxOnDiscountedBase,
        allowNegativeStock: form.allowNegativeStock,
        receiptPaper: form.receiptPaper,
        autoPrintReceipt: form.autoPrintReceipt,
        receiptFooter: form.receiptFooter.trim(),
        taxNumber: form.taxNumber.trim(),
        receiptCompanyName: form.receiptCompanyName.trim(),
        receiptAddress: form.receiptAddress.trim(),
        receiptPhone: form.receiptPhone.trim(),
        receiptEmail: form.receiptEmail.trim(),
        receiptLogoUrl: form.receiptLogoUrl
      });
      setSaving(false);
      onClose();
    } catch (error) {
      setSaving(false);
      const code = error instanceof LocalizedError ? error.code : '';
      const field = SERVER_ERROR_FIELDS[code];
      if (field && field !== 'form') {
        setErrors({
          [field]: field === 'maxDiscount' ? 'app:pos.validationDiscount'
            : field === 'refundLimit' ? 'app:pos.validationRefundLimit'
            : field === 'receiptPaper' ? 'app:pos.validationPaper'
            : 'app:pos.validationTaxNumber'
        });
      } else {
        setErrors({ form: error instanceof Error && error.message ? error.message : 'app:pos.settingsSaveFailed' });
      }
    }
  };

  if (!open) return null;

  const fieldClass = (invalid: boolean) =>
    `h-11 w-full rounded-xl border bg-white px-3 text-sm tabular-nums outline-none ${
      invalid ? 'border-red-400 focus:border-red-500' : 'border-slate-300 focus:border-slate-800'
    }`;
  const errorText = (key: FieldError) => {
    const message = errors[key];
    if (!message) return null;
    return (
      <p role="alert" data-testid={`settings-error-${key}`} className="mt-1 text-xs font-semibold text-red-700">
        {t(message)}
      </p>
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-hidden">
      <button
        type="button"
        aria-hidden="true"
        onClick={requestClose}
        className="absolute inset-0 bg-slate-950/50"
        tabIndex={-1}
      />
      {/* Pinned with logical insets: right in LTR, left in RTL, and full width
          on a phone so nothing can overflow the viewport. */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="pos-settings-title"
        dir={language === 'ar' ? 'rtl' : 'ltr'}
        data-testid="pos-settings-panel"
        className="absolute inset-y-0 end-0 flex h-full w-full flex-col bg-white shadow-2xl sm:max-w-md"
      >
        <header className="border-b border-slate-200 px-4 py-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">{t('app:pos.title')}</p>
              <h2 id="pos-settings-title" className="text-lg font-bold text-slate-900">{t('app:pos.settings')}</h2>
              <p className="mt-0.5 text-xs text-slate-500">{t('app:pos.settingsIntro')}</p>
            </div>
            <button
              type="button"
              ref={closeRef}
              onClick={requestClose}
              data-testid="close-pos-settings"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
              aria-label={t('app:pos.cancel')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {!canEdit && (
            <p className="mt-2 flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900">
              <ShieldCheck className="h-3.5 w-3.5" />
              {t('app:pos.settingsReadOnly')}
            </p>
          )}
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
          <section className="space-y-3">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <Percent className="h-3.5 w-3.5" />{t('app:pos.settingsLimits')}
            </h3>
            <div>
              <label htmlFor="pos-settings-discount" className="text-sm font-semibold text-slate-700">
                {t('app:pos.maxDiscount')}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id="pos-settings-discount"
                  data-testid="settings-max-discount"
                  value={form.maxDiscount}
                  readOnly={!canEdit}
                  onChange={event => update('maxDiscount', event.target.value)}
                  inputMode="decimal"
                  className={fieldClass(Boolean(errors.maxDiscount))}
                />
                <span className="text-sm font-semibold text-slate-500">%</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{t('app:pos.maxDiscountHint')}</p>
              {errorText('maxDiscount')}
            </div>
            <div>
              <label htmlFor="pos-settings-refund" className="text-sm font-semibold text-slate-700">
                {t('app:pos.refundLimit')}
              </label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  id="pos-settings-refund"
                  data-testid="settings-refund-limit"
                  value={form.refundLimit}
                  readOnly={!canEdit}
                  onChange={event => update('refundLimit', event.target.value)}
                  inputMode="decimal"
                  className={fieldClass(Boolean(errors.refundLimit))}
                />
                <span className="text-xs font-semibold uppercase text-slate-500">{currency}</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{t('app:pos.refundLimitHint')}</p>
              {errorText('refundLimit')}
            </div>
          </section>

          <section className="space-y-2 border-t border-slate-200 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('app:pos.taxSection')}</h3>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 p-3">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-slate-800">{t('app:pos.taxOnDiscountedBaseLabel')}</span>
                <span className="mt-0.5 block text-xs text-slate-500">{t('app:pos.taxOnDiscountedBaseHint')}</span>
              </span>
              <input
                type="checkbox"
                data-testid="settings-tax-discounted"
                checked={form.taxOnDiscountedBase}
                onChange={event => update('taxOnDiscountedBase', event.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 accent-emerald-600"
              />
            </label>
          </section>

          <section className="space-y-2 border-t border-slate-200 pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{t('app:pos.stockSection')}</h3>
            <p className="text-sm font-semibold text-slate-700">{t('app:pos.negativeStock')}</p>
            <div role="radiogroup" aria-label={t('app:pos.negativeStock')} className="grid gap-2">
              {([
                { value: false, label: 'app:pos.negativeStockBlock' },
                { value: true, label: 'app:pos.negativeStockAllow' }
              ] as const).map(option => {
                const selected = form.allowNegativeStock === option.value;
                return (
                  <button
                    key={String(option.value)}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`settings-negative-stock-${option.value ? 'allow' : 'block'}`}
                    disabled={!canEdit}
                    onClick={() => update('allowNegativeStock', option.value)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-start text-sm font-semibold ${
                      selected
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-900'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {t(option.label)}
                    {selected && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="space-y-3 border-t border-slate-200 pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">
              <ReceiptText className="h-3.5 w-3.5" />{t('app:pos.receiptSection')}
            </h3>
            <div>
              <label className="flex min-h-11 cursor-pointer items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-900">
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {t('app:pos.autoPrintReceipt')}
                  </span>
                  <span
                    id="pos-settings-auto-print-hint"
                    className="mt-1 block text-xs leading-5 text-slate-600 dark:text-slate-300"
                  >
                    {t('app:pos.autoPrintReceiptHint')}
                  </span>
                </span>
                <input
                  type="checkbox"
                  data-testid="settings-auto-print-receipt"
                  checked={form.autoPrintReceipt}
                  disabled={!canEdit}
                  aria-describedby="pos-settings-auto-print-hint"
                  onChange={event => update('autoPrintReceipt', event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-amber-600 disabled:cursor-not-allowed disabled:opacity-60"
                />
              </label>
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-700">{t('app:pos.defaultPaper')}</p>
              <div role="radiogroup" aria-label={t('app:pos.defaultPaper')} className="mt-1 grid grid-cols-3 gap-2">
                {RECEIPT_PAPERS.map(paper => {
                  const selected = form.receiptPaper === paper;
                  return (
                    <button
                      key={paper}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      data-testid={`settings-paper-${paper}`}
                      disabled={!canEdit}
                      onClick={() => update('receiptPaper', paper)}
                      className={`h-11 rounded-xl border text-xs font-bold ${
                        selected
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {receiptPaperLabel(paper)}
                    </button>
                  );
                })}
              </div>
              {errorText('receiptPaper')}
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-700">{t('app:pos.receiptBusinessDetails')}</p>
              <p className="mt-1 text-xs text-slate-500">{t('app:pos.receiptBusinessDetailsHint')}</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-semibold text-slate-700">
                  {t('app:pos.receiptBusinessName')}
                  <input
                    data-testid="settings-receipt-business-name"
                    value={form.receiptCompanyName}
                    readOnly={!canEdit}
                    maxLength={120}
                    onChange={event => update('receiptCompanyName', event.target.value)}
                    className={`mt-1 ${fieldClass(false)}`}
                  />
                </label>
                <label className="block text-sm font-semibold text-slate-700">
                  {t('app:pos.receiptPhone')}
                  <input
                    data-testid="settings-receipt-phone"
                    value={form.receiptPhone}
                    readOnly={!canEdit}
                    maxLength={40}
                    onChange={event => update('receiptPhone', event.target.value)}
                    className={`mt-1 ${fieldClass(false)}`}
                  />
                </label>
                <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                  {t('app:pos.receiptAddress')}
                  <textarea
                    data-testid="settings-receipt-address"
                    value={form.receiptAddress}
                    readOnly={!canEdit}
                    maxLength={240}
                    rows={2}
                    onChange={event => update('receiptAddress', event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-slate-800"
                  />
                </label>
                <label className="block text-sm font-semibold text-slate-700 sm:col-span-2">
                  {t('app:pos.receiptEmail')}
                  <input
                    data-testid="settings-receipt-email"
                    type="email"
                    value={form.receiptEmail}
                    readOnly={!canEdit}
                    maxLength={254}
                    onChange={event => update('receiptEmail', event.target.value)}
                    className={`mt-1 ${fieldClass(false)}`}
                  />
                </label>
              </div>
              <div className="mt-3">
                <span className="text-sm font-semibold text-slate-700">{t('app:pos.receiptLogo')}</span>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <div className="grid h-14 w-14 place-items-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-slate-400">
                    {form.receiptLogoUrl && isSafeItemImageUrl(form.receiptLogoUrl)
                      ? <img data-testid="settings-receipt-logo-preview" src={form.receiptLogoUrl} alt="" className="h-full w-full object-contain" />
                      : <ImageIcon className="h-5 w-5" />}
                  </div>
                  <input
                    ref={logoFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
                    data-testid="settings-receipt-logo-file"
                    className="hidden"
                    disabled={!canEdit}
                    onChange={event => void handleLogoFile(event)}
                  />
                  <button
                    type="button"
                    data-testid="settings-receipt-logo-upload"
                    disabled={!canEdit}
                    onClick={() => logoFileRef.current?.click()}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-700 disabled:opacity-50"
                  >
                    <Upload className="h-4 w-4" />{t('app:pos.receiptLogoUpload')}
                  </button>
                  {form.receiptLogoUrl && (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => update('receiptLogoUrl', '')}
                      className="h-10 rounded-xl px-2 text-sm font-semibold text-red-600 disabled:opacity-50"
                    >
                      {t('app:pos.receiptLogoRemove')}
                    </button>
                  )}
                </div>
                {logoError && <p role="alert" className="mt-1 text-xs text-red-700">{logoError}</p>}
              </div>
            </div>
            <div>
              <label htmlFor="pos-settings-footer" className="text-sm font-semibold text-slate-700">
                {t('app:pos.receiptFooterField')}
              </label>
              <textarea
                id="pos-settings-footer"
                data-testid="settings-receipt-footer"
                value={form.receiptFooter}
                readOnly={!canEdit}
                onChange={event => update('receiptFooter', event.target.value.slice(0, FOOTER_LIMIT))}
                rows={3}
                className={`mt-1 w-full rounded-xl border px-3 py-2 text-sm outline-none ${
                  errors.receiptFooter ? 'border-red-400' : 'border-slate-300 focus:border-slate-800'
                }`}
              />
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>{t('app:pos.receiptFooterHint')}</span>
                <span data-testid="settings-footer-count" className="tabular-nums">
                  {form.receiptFooter.trim().length}/{FOOTER_LIMIT}
                </span>
              </div>
              {errorText('receiptFooter')}
            </div>
            <div>
              <label htmlFor="pos-settings-tax-number" className="text-sm font-semibold text-slate-700">
                {t('app:pos.taxNumberField')}
              </label>
              <input
                id="pos-settings-tax-number"
                data-testid="settings-tax-number"
                value={form.taxNumber}
                readOnly={!canEdit}
                onChange={event => update('taxNumber', event.target.value)}
                dir="ltr"
                className={`mt-1 ${fieldClass(Boolean(errors.taxNumber))}`}
              />
              <p className="mt-1 text-xs text-slate-500">{t('app:pos.taxNumberHint')}</p>
              {errorText('taxNumber')}
            </div>
          </section>

          <p data-testid="settings-last-change" className="border-t border-slate-200 pt-3 text-xs text-slate-500">
            {settings.lastChange
              ? t('app:pos.lastChangedBy', {
                  name: settings.lastChange.by,
                  when: formatDateTime(settings.lastChange.at)
                })
              : t('app:pos.lastChangedNever')}
          </p>
          {errors.form && (
            <p role="alert" data-testid="settings-error-form" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              {t(errors.form)}
            </p>
          )}
        </div>

        <footer className="border-t border-slate-200 px-4 py-3">
          {confirmDiscard && (
            <div
              role="alertdialog"
              aria-labelledby="pos-settings-discard-title"
              className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-3"
            >
              <p id="pos-settings-discard-title" className="flex items-center gap-1.5 text-sm font-bold text-amber-900">
                <AlertTriangle className="h-4 w-4" />{t('app:pos.unsavedTitle')}
              </p>
              <p className="mt-1 text-xs text-amber-900">{t('app:pos.unsavedBody')}</p>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  data-testid="discard-pos-settings"
                  onClick={() => { setConfirmDiscard(false); onClose(); }}
                  className="h-9 flex-1 rounded-lg bg-amber-600 text-sm font-bold text-white"
                >
                  {t('app:pos.discardChanges')}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDiscard(false)}
                  className="h-9 flex-1 rounded-lg border border-amber-400 text-sm font-semibold text-amber-900"
                >
                  {t('app:pos.keepEditing')}
                </button>
              </div>
            </div>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={requestClose}
              className="inline-flex h-12 flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700"
            >
              <ChevronLeft className="h-4 w-4" />
              {t('app:pos.cancel')}
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!canEdit || saving || !dirty}
              data-testid="save-pos-settings"
              className="flex h-12 flex-[2] items-center justify-center gap-2 rounded-xl bg-slate-900 text-sm font-bold text-white disabled:opacity-45"
            >
              <Save className="h-4 w-4" />
              {saving ? t('app:pos.savingSettings') : t('app:pos.saveSettings')}
            </button>
          </div>
        </footer>
      </aside>
    </div>
  );
};

export default PosSettingsPanel;
