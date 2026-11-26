import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Printer,
  ReceiptText,
  RotateCcw,
  Search,
  Users
} from 'lucide-react';
import { ApiService } from '../services/apiService';
import { ExcelService } from '../services/excelService';
import { PDFReportService } from '../services/pdfReportService';
import { printDocument } from '../services/printTarget';
import { normalizeRole } from '../services/permissions';
import { getBusinessTypeCopyKey } from '../businessTypes';
import { useI18n } from '../i18n/I18nProvider';
import type {
  PosSalesHistoryData,
  PosSalesHistoryDetail,
  PosSalesHistoryFilters,
  PosSalesHistoryOptions,
  PosSalesHistoryRow
} from '../types/pos';
import { PosReceipt } from './PosReceipt';

interface SupermarketSalesHistoryProps {
  tenantId: string;
  branchId: string;
  businessType?: string | null;
  userRole?: string | null;
  userId?: string | null;
  storeName?: string;
  onRefund?: (saleId: string) => void;
  onShowToast?: (message: string, type?: 'ok' | 'err') => void;
}

const PAGE_SIZE = 25;

function defaultFrom(): string {
  return new Date(Date.now() - 30 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10);
}

export const SupermarketSalesHistory: React.FC<SupermarketSalesHistoryProps> = ({
  tenantId,
  branchId,
  businessType = 'supermarket',
  userRole,
  userId,
  storeName = 'Store',
  onRefund,
  onShowToast
}) => {
  const { t, formatCurrencyMinor, formatDate } = useI18n();
  const copy = useCallback(
    (key: string, values?: Record<string, unknown>) =>
      t(getBusinessTypeCopyKey(businessType, `history.sales.${key}`), values as never) as unknown as string,
    [businessType, t]
  );
  const role = normalizeRole(userRole);
  const canSeeAll = role === 'owner' || role === 'admin' || role === 'manager' || role === 'platform_admin';
  const canExport = canSeeAll;

  const [from, setFrom] = useState(defaultFrom);
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState('');
  const [cashierId, setCashierId] = useState('');
  const [registerId, setRegisterId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('');
  const [refunded, setRefunded] = useState(false);
  const [voided, setVoided] = useState(false);
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<PosSalesHistoryData | null>(null);
  const [options, setOptions] = useState<PosSalesHistoryOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<PosSalesHistoryDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);
  const [printRequested, setPrintRequested] = useState(false);
  const [exporting, setExporting] = useState(false);

  const filters = useMemo<PosSalesHistoryFilters>(() => ({
    from, to, search, cashierId: cashierId || undefined, registerId: registerId || undefined,
    paymentMethod: paymentMethod || undefined, refunded, voided, page, pageSize: PAGE_SIZE
  }), [from, to, search, cashierId, registerId, paymentMethod, refunded, voided, page]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    ApiService.getPosSalesHistory(tenantId, branchId, filters)
      .then(data => {
        if (active) {
          setHistory(data);
          setError('');
        }
      })
      .catch(() => {
        if (active) setError(copy('error'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [tenantId, branchId, filters, copy]);

  useEffect(() => {
    let active = true;
    ApiService.getPosSalesHistoryOptions(tenantId, branchId)
      .then(data => { if (active) setOptions(data); })
      .catch(() => { if (active) setOptions({ registers: [], cashiers: [] }); });
    return () => { active = false; };
  }, [tenantId, branchId]);

  const resetFilters = () => {
    setFrom(defaultFrom());
    setTo(new Date().toISOString().slice(0, 10));
    setSearch('');
    setCashierId('');
    setRegisterId('');
    setPaymentMethod('');
    setRefunded(false);
    setVoided(false);
    setPage(1);
  };

  // A reprint is a print action first and a detail view second. Wait for the
  // receipt to mount, then hand it to the printer; the detail stays open.
  useEffect(() => {
    if (!printRequested || !detail) return;
    const timer = window.setTimeout(() => {
      printDocument('receipt');
      setPrintRequested(false);
    }, 50);
    return () => window.clearTimeout(timer);
  }, [printRequested, detail]);

  const openDetail = async (saleId: string, reprint = false) => {
    setDetailBusy(true);
    try {
      const data = reprint
        ? await ApiService.postPosSalesHistoryReprint(tenantId, branchId, saleId)
        : await ApiService.getPosSalesHistoryDetail(tenantId, branchId, saleId);
      setDetail(data);
      if (reprint) {
        onShowToast?.(copy('reprintLogged'), 'ok');
        setPrintRequested(true);
      }
    } catch {
      onShowToast?.(copy(reprint ? 'reprintFailed' : 'error'), 'err');
    } finally {
      setDetailBusy(false);
    }
  };

  const exportData = async (format: 'excel' | 'pdf') => {
    if (!canExport) return;
    setExporting(true);
    try {
      const data = await ApiService.getPosSalesHistoryExport(tenantId, branchId, {
        ...filters, page: undefined, pageSize: undefined
      });
      const labels = {
        title: copy('export.title'),
        generated: copy('export.generated'),
        receiptNo: copy('table.receipt'),
        date: copy('table.date'),
        customer: copy('table.customer'),
        cashier: copy('table.cashier'),
        register: copy('table.register'),
        payment: copy('table.payment'),
        total: copy('table.total'),
        status: copy('table.status'),
        sale: copy('status.sale'),
        refunded: copy('status.refunded'),
        voided: copy('status.voided')
      };
      if (format === 'excel') {
        ExcelService.exportPosSalesHistory(
          data, labels, `sales-history-${tenantId}-${new Date().toISOString().slice(0, 10)}.xlsx`
        );
      } else {
        PDFReportService.generatePosSalesHistoryPDF(data, storeName, labels);
      }
      onShowToast?.(copy('exported'), 'ok');
    } catch {
      onShowToast?.(copy('exportFailed'), 'err');
    } finally {
      setExporting(false);
    }
  };

  const statusLabel = (row: PosSalesHistoryRow) =>
    row.voided ? copy('status.voided') : row.refundedMinor > 0
      ? copy('status.refunded') : copy('status.sale');

  const money = (row: PosSalesHistoryRow) => formatCurrencyMinor(row.totalMinor, row.currency || 'USD');
  const dateLabel = (value: string) => formatDate(new Date(value), {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
  });

  const rows = history?.rows ?? [];
  const totals = history?.total ?? 0;
  const pages = history?.pages ?? 1;

  return (
    <div className="mx-auto max-w-6xl space-y-4 pb-20" data-testid="pos-sales-history">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold tracking-tight text-slate-900">
            <ReceiptText className="h-5 w-5 text-emerald-600" />
            <span>{copy('title')}</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">{copy('subtitle')}</p>
          {!canSeeAll && <p className="mt-1 text-xs font-semibold text-amber-700">{copy('limited')}</p>}
        </div>
        {canExport && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="sales-history-export-excel"
              disabled={exporting}
              onClick={() => void exportData('excel')}
              className="retail-primary inline-flex items-center gap-1.5 px-3 text-xs disabled:opacity-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-300" />{copy('exportExcel')}
            </button>
            <button
              type="button"
              data-testid="sales-history-export-pdf"
              disabled={exporting}
              onClick={() => void exportData('pdf')}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              <FileText className="h-4 w-4 text-rose-500" />{copy('exportPdf')}
            </button>
          </div>
        )}
      </div>

      <form
        onSubmit={event => { event.preventDefault(); setPage(1); }}
        className="grid grid-cols-1 gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-xs sm:grid-cols-2 lg:grid-cols-4"
      >
        <label className="lg:col-span-2">
          <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <Search className="h-3.5 w-3.5" />{copy('search')}
          </span>
          <input
            data-testid="sales-history-search"
            value={search}
            onChange={event => { setSearch(event.target.value); setPage(1); }}
            className="retail-input w-full px-3 text-sm"
          />
        </label>
        <label>
          <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" />{copy('from')}
          </span>
          <input type="date" value={from} onChange={event => { setFrom(event.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm" />
        </label>
        <label>
          <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <CalendarDays className="h-3.5 w-3.5" />{copy('to')}
          </span>
          <input type="date" value={to} onChange={event => { setTo(event.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm" />
        </label>
        <label>
          <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
            <Users className="h-3.5 w-3.5" />{copy('cashier')}
          </span>
          <select value={cashierId} onChange={event => { setCashierId(event.target.value); setPage(1); }}
            disabled={!canSeeAll} className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm disabled:opacity-60">
            <option value="">{copy('allCashiers')}</option>
            {(options?.cashiers ?? []).map(entry => (
              <option key={entry.id} value={entry.id}>{entry.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-[11px] font-semibold text-slate-500">{copy('register')}</span>
          <select value={registerId} onChange={event => { setRegisterId(event.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm">
            <option value="">{copy('allRegisters')}</option>
            {(options?.registers ?? []).map(entry => (
              <option key={entry.id} value={entry.id}>{entry.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-[11px] font-semibold text-slate-500">{copy('payment')}</span>
          <select value={paymentMethod} onChange={event => { setPaymentMethod(event.target.value); setPage(1); }}
            className="h-10 w-full rounded-lg border border-slate-300 px-2 text-sm">
            <option value="">{copy('allPayments')}</option>
            {['cash', 'card', 'other', 'store_credit'].map(method => (
              <option key={method} value={method}>{method}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end gap-3 pb-1">
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={refunded} onChange={event => { setRefunded(event.target.checked); setPage(1); }} />
            {copy('refunded')}
          </label>
          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={voided} onChange={event => { setVoided(event.target.checked); setPage(1); }} />
            {copy('voided')}
          </label>
        </div>
        <div className="flex items-end gap-2">
          <button type="submit" data-testid="sales-history-apply" className="retail-primary flex-1 px-3 text-sm">
            {copy('apply')}
          </button>
          <button type="button" onClick={resetFilters} className="h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-600">
            {copy('clear')}
          </button>
        </div>
      </form>

      <div className="flex items-center justify-between px-1 text-xs text-slate-500">
        <span>{copy('results', { count: totals })}</span>
        <span data-testid="sales-history-page">{copy('page', { page, pages })}</span>
      </div>
      {error && <p className="rounded-lg bg-rose-50 p-3 text-xs font-semibold text-rose-700">{error}</p>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        {loading && !history ? (
          <p className="p-10 text-center text-xs text-slate-400">{copy('loading')}</p>
        ) : rows.length === 0 ? (
          <p data-testid="sales-history-empty" className="p-10 text-center text-xs text-slate-400">{copy('empty')}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    {['table.receipt', 'table.date', 'table.customer', 'table.cashier', 'table.register',
                      'table.payment', 'table.total', 'table.status'].map(key => (
                      <th key={key} className="px-3 py-3 text-start font-semibold">{copy(key)}</th>
                    ))}
                    <th className="px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map(row => (
                    <tr key={row.id} data-testid="sales-history-row" className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-slate-800">{row.receiptNo.slice(0, 8)}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-500">{dateLabel(row.createdAt)}</td>
                      <td className="px-3 py-2.5">{row.customer || '—'}</td>
                      <td className="px-3 py-2.5">{row.cashierName || row.cashierId}</td>
                      <td className="px-3 py-2.5">{row.registerName || row.registerId}</td>
                      <td className="px-3 py-2.5 uppercase">{row.paymentMethods || '—'}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-bold tabular-nums text-slate-900">{money(row)}</td>
                      <td className="px-3 py-2.5">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                          {statusLabel(row)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-end">
                        <button type="button" data-testid="sales-history-reprint" disabled={detailBusy}
                          onClick={() => void openDetail(row.receiptNo, true)}
                          className="min-h-9 rounded-lg border border-slate-300 px-2 text-[11px] font-semibold text-slate-700">
                          <Printer className="mr-1 inline h-3.5 w-3.5" />{copy('reprint')}
                        </button>
                        <button type="button" data-testid="sales-history-refund"
                          onClick={() => onRefund?.(row.receiptNo)}
                          className="ms-1 min-h-9 rounded-lg border border-amber-300 px-2 text-[11px] font-semibold text-amber-800">
                          <RotateCcw className="mr-1 inline h-3.5 w-3.5" />{copy('refund')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="divide-y divide-slate-100 md:hidden">
              {rows.map(row => (
                <div key={row.id} data-testid="sales-history-row" className="space-y-2 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-slate-800">{row.receiptNo.slice(0, 8)}</span>
                    <span className="text-sm font-bold tabular-nums">{money(row)}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">{dateLabel(row.createdAt)} · {row.cashierName || row.cashierId}</p>
                  <p className="text-[11px] text-slate-500">{row.customer || '—'} · {row.registerName || row.registerId}</p>
                  <div className="flex gap-2">
                    <button type="button" data-testid="sales-history-reprint" disabled={detailBusy}
                      onClick={() => void openDetail(row.receiptNo, true)}
                      className="min-h-9 flex-1 rounded-lg border border-slate-300 px-2 text-[11px] font-semibold">
                      {copy('reprint')}
                    </button>
                    <button type="button" data-testid="sales-history-refund"
                      onClick={() => onRefund?.(row.receiptNo)}
                      className="min-h-9 flex-1 rounded-lg border border-amber-300 px-2 text-[11px] font-semibold text-amber-800">
                      {copy('refund')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="flex items-center justify-center gap-2">
        <button type="button" disabled={page <= 1} onClick={() => setPage(value => value - 1)}
          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40">
          <ChevronLeft className="h-4 w-4" />{copy('prev')}
        </button>
        <button type="button" disabled={page >= pages} onClick={() => setPage(value => value + 1)}
          className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-40">
          {copy('next')}<ChevronRight className="h-4 w-4" />
        </button>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/60 p-3 sm:p-6" role="dialog" aria-modal="true">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-xl">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <ReceiptText className="h-4 w-4 text-emerald-600" />{copy('detail.title')}
              </h3>
              <button type="button" data-testid="sales-history-detail-close" onClick={() => setDetail(null)}
                className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold">
                {copy('detail.close')}
              </button>
            </div>
            <div data-testid="sales-history-detail">
              <PosReceipt
                receipt={detail.receipt}
                refund={null}
                paper="80mm"
                branchName={storeName}
                cashierName={detail.cashierName || detail.cashierId}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" data-testid="sales-history-detail-print"
                onClick={() => printDocument('receipt')}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white">
                <Printer className="h-4 w-4" />{copy('detail.print')}
              </button>
              <button type="button" data-testid="sales-history-detail-refund" disabled={!userId || detailBusy}
                onClick={() => { onRefund?.(detail.receiptNo); setDetail(null); }}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-amber-300 px-3 text-xs font-semibold text-amber-800">
                <Ban className="h-4 w-4" />{copy('refund')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
