import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock3,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Store,
  TrendingUp,
  Users,
  Wallet
} from 'lucide-react';
import type { CafeTenant } from '../types/stock';
import type {
  PosDashboardData,
  PosDashboardInventoryAlert,
  PosDashboardOperational,
  PosDashboardSeller
} from '../types/pos';
import { ApiService } from '../services/apiService';
import { normalizeRole } from '../services/permissions';
import { getBusinessTypeCopyKey } from '../businessTypes';
import { useI18n } from '../i18n/I18nProvider';
import type { TranslationValues } from '../i18n/types';

const REFRESH_MS = 60_000;

type DashboardPanel = 'lowStock' | 'expiring' | 'cash' | 'sellers' | null;

interface SupermarketDashboardProps {
  cafe: CafeTenant;
  userRole: string | null | undefined;
  onNavigateTab: (tab: any) => void;
}

interface KpiCardProps {
  label: string;
  value: string;
  sub?: string;
  icon: React.ReactNode;
  tone?: 'default' | 'good' | 'warn' | 'bad';
  featured?: boolean;
  compact?: boolean;
  className?: string;
  testId?: string;
  onClick?: () => void;
}

const KpiCard: React.FC<KpiCardProps> = ({ label, value, sub, icon, tone = 'default', featured = false, compact = false, className: responsiveOrder = '', testId, onClick }) => {
  let valueSizeClass = 'text-2xl sm:text-3xl';
  let cardStyleClass = 'p-4 shadow-xs';
  if (featured) {
    valueSizeClass = 'text-3xl sm:text-4xl';
    cardStyleClass = 'border-emerald-300 bg-emerald-50/60 p-5 shadow-sm';
  } else if (compact) {
    valueSizeClass = 'text-lg sm:text-xl';
    cardStyleClass = 'p-3';
  }
  const toneClass = {
    default: 'text-slate-900',
    good: 'text-emerald-600',
    warn: 'text-amber-600',
    bad: 'text-red-600'
  }[tone];
  const content = (
    <>
      <div className={`flex items-center justify-between gap-2 font-semibold text-slate-500 ${compact ? 'text-[11px]' : 'text-xs'}`}>
        <span>{label}</span>
        <span className={`grid shrink-0 place-items-center rounded-lg ${featured ? 'h-9 w-9 bg-emerald-100 text-emerald-700' : 'h-7 w-7 bg-slate-100'}`}>{icon}</span>
      </div>
      <div className={`mt-2 font-bold font-mono tabular-nums tracking-tight ${valueSizeClass} ${toneClass}`} data-testid={testId}>
        {value}
      </div>
      {sub && <div className={`mt-1 text-slate-500 ${compact ? 'text-[10px]' : 'text-xs'}`}>{sub}</div>}
    </>
  );
  const className = `retail-card min-w-0 text-start transition-colors ${cardStyleClass} ${onClick ? 'min-h-11 hover:border-emerald-300 hover:bg-emerald-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2' : ''} ${responsiveOrder}`;
  if (!onClick) return <div className={className}>{content}</div>;
  return (
    <button type="button" onClick={onClick} className={`${className} retail-card-link`}>
      {content}
    </button>
  );
};

function SellerRows({
  rows,
  title,
  currency,
  quantityLabel,
  totalLabel,
  departmentLabel,
  emptyLabel,
  detailsLabel,
  testId,
  formatNumber,
  formatCurrencyMinor,
  onDetails
}: {
  rows: PosDashboardSeller[];
  title: string;
  currency: string;
  quantityLabel: string;
  totalLabel: string;
  departmentLabel: string;
  emptyLabel: string;
  detailsLabel?: string;
  testId: string;
  formatNumber: (value: number) => string;
  formatCurrencyMinor: (value: number, currency: string) => string;
  onDetails?: () => void;
}) {
  return (
    <section className="retail-card p-4 shadow-xs" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {onDetails && detailsLabel && (
          <button
            type="button"
            data-testid={`${testId}-details`}
            onClick={onDetails}
            className="retail-accent-text min-h-11 rounded-lg border border-slate-200 px-2 text-[11px] font-semibold hover:bg-emerald-50"
          >
            {detailsLabel}
          </button>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">{emptyLabel}</p>
      ) : (
        <div className="mt-3 divide-y divide-slate-100">
          {rows.map(row => (
            <div key={row.itemId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-900">{row.name}</div>
                <div className="text-[11px] text-slate-500">{departmentLabel}</div>
              </div>
              <div className="shrink-0 text-end">
                <div className="font-mono tabular-nums font-semibold text-slate-700">
                  {formatNumber(row.quantityMilli / 1_000)} · {formatCurrencyMinor(row.totalMinor, currency)}
                </div>
                <div className="text-[10px] text-slate-400">{quantityLabel} · {totalLabel}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function AlertRows({
  rows,
  copy,
  formatNumber
}: {
  rows: PosDashboardInventoryAlert[];
  copy: (key: string) => string;
  formatNumber: (value: number) => string;
}) {
  if (rows.length === 0) return <p className="py-5 text-center text-xs text-slate-400">{copy('dashboard.detail.noAlerts')}</p>;
  return (
    <div className="mt-3 divide-y divide-slate-100" data-testid="pos-dashboard-detail-rows">
      {rows.map(row => (
        <div key={row.itemId} className="py-2.5 flex items-start justify-between gap-3 text-xs" data-testid="pos-dashboard-detail-row">
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-900">{row.name}</div>
            <div className="text-[11px] text-slate-500">
              {row.sku ? `${copy('dashboard.detail.sku')}: ${row.sku}` : row.barcode ? `${copy('dashboard.detail.barcode')}: ${row.barcode}` : row.itemId}
            </div>
            {row.expiryDate && (
              <div className="text-[11px] text-amber-700">{copy('dashboard.detail.expiry')}: {row.expiryDate}</div>
            )}
          </div>
          <div className="shrink-0 text-end font-mono tabular-nums text-slate-700">
            <div>{copy('dashboard.detail.stock')}: {formatNumber(row.stock)}</div>
            {row.minLevel !== null && <div className="text-[11px] text-slate-500">{copy('dashboard.detail.minLevel')}: {formatNumber(row.minLevel)}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}

export const SupermarketDashboard: React.FC<SupermarketDashboardProps> = ({ cafe, userRole, onNavigateTab }) => {
  const { t, formatNumber, formatCurrencyMinor, formatDateTime } = useI18n();
  const [data, setData] = useState<PosDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [panel, setPanel] = useState<DashboardPanel>(null);
  const requestId = useRef(0);
  const role = normalizeRole(userRole);
  const tenantId = cafe.id;
  const branchId = cafe.id;
  const currency = cafe.currency || 'USD';

  const copy = useCallback((key: string) => t(getBusinessTypeCopyKey(cafe.businessType, key)), [t, cafe.businessType]);
  const message = useCallback(
    (key: string, values?: TranslationValues) => t(getBusinessTypeCopyKey(cafe.businessType, key), values),
    [t, cafe.businessType]
  );

  // Omitting `date` lets the server choose the tenant's store-local day; the
  // response echoes that date and timezone, so browser and till never disagree.
  const load = useCallback(async (initial: boolean) => {
    const currentRequest = ++requestId.current;
    if (initial) setLoading(true);
    else setRefreshing(true);
    setError(false);
    try {
      const next = await ApiService.getPosDashboard(tenantId, branchId);
      if (currentRequest === requestId.current) setData(next);
    } catch {
      if (currentRequest === requestId.current) setError(true);
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [tenantId, branchId]);

  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(false), REFRESH_MS);
    return () => {
      window.clearInterval(timer);
      requestId.current += 1;
    };
  }, [load]);

  const operationalData = data && data.kind !== 'cashier' ? data as PosDashboardOperational : null;
  const managerRows = data && 'cashierPerformance' in data ? data.cashierPerformance : [];
  const isEmpty = operationalData
    ? operationalData.transactionCountToday === 0 &&
      operationalData.topSellers.length === 0 &&
      operationalData.openRegisters.length === 0
    : data?.kind === 'cashier' && data.mySaleCount === 0;
  const cashNetMinor = operationalData ? operationalData.cashInTodayMinor - operationalData.cashOutTodayMinor : 0;

  const alertRows = operationalData
    ? panel === 'lowStock' ? operationalData.lowStockAlerts
      : panel === 'expiring' ? operationalData.expiringSoonAlerts
      : []
    : [];
  const panelTitle = panel === 'lowStock' ? copy('dashboard.detail.lowStock')
    : panel === 'expiring' ? copy('dashboard.detail.expiring')
    : panel === 'cash' ? copy('dashboard.detail.cash')
    : copy('dashboard.detail.sellers');

  return (
    <div className="space-y-5 pb-20" data-testid="pos-dashboard" data-role={role ?? 'unknown'} aria-busy={loading}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">{copy('dashboard.title')}</h2>
          <div className="text-xs text-slate-500 mt-0.5">
            {message('dashboard.subtitle', { cafe: cafe.name })}
          </div>
          {data && (
            <div className="text-[11px] text-slate-400 mt-0.5">
              {message('dashboard.date', { date: data.date, zone: data.timeZone })} · {message('dashboard.updated', { time: formatDateTime(data.generatedAt) })}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={() => void load(Boolean(!data))}
          disabled={refreshing || loading}
          className="min-h-11 px-3.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1.5 shadow-xs hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {copy('dashboard.refresh')}
        </button>
      </div>

      {error && data && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 flex items-center justify-between gap-2">
          <span>{copy('dashboard.state.error')}</span>
          <button type="button" onClick={() => void load(false)} className="font-bold underline">
            {copy('dashboard.state.retry')}
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" data-testid="pos-dashboard-skeleton">
          <span className="sr-only">{copy('dashboard.state.loading')}</span>
          {[0, 1, 2, 3, 4, 5, 6, 7].map(index => (
            <div key={index} className="h-28 rounded-2xl border border-slate-200 bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : error && !data ? (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center" data-testid="pos-dashboard-error">
          <AlertTriangle className="w-6 h-6 mx-auto text-red-500" />
          <p className="mt-2 text-sm font-semibold text-red-700">{copy('dashboard.state.error')}</p>
          <button
            type="button"
            onClick={() => void load(true)}
            className="mt-3 h-9 px-4 rounded-xl bg-red-600 text-white text-xs font-bold"
          >
            {copy('dashboard.state.retry')}
          </button>
        </div>
      ) : !data ? null : data.kind === 'cashier' ? (
        <div data-testid="pos-dashboard-cashier" className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <KpiCard
              label={copy('dashboard.label.ownSales')}
              value={formatNumber(data.mySaleCount)}
              sub={copy('dashboard.section.myShift')}
              icon={<ShoppingBag className="w-4 h-4 text-emerald-600" />}
              tone="good"
              testId="pos-dashboard-own-sales"
            />
            <KpiCard
              label={copy('dashboard.label.ownTotal')}
              value={formatCurrencyMinor(data.mySaleTotalMinor, currency)}
              sub={copy('dashboard.section.myShift')}
              icon={<TrendingUp className="w-4 h-4 text-slate-400" />}
              testId="pos-dashboard-own-total"
            />
          </div>
          {isEmpty && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-400" data-testid="pos-dashboard-empty">
              {copy('dashboard.state.empty')}
            </div>
          )}
          <button
            type="button"
            onClick={() => onNavigateTab('pos')}
            className="w-full h-11 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-2"
          >
            {copy('dashboard.nav.pos')}
            <ArrowRight className="w-3.5 h-3.5 rtl-flip" />
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {operationalData &&
            (operationalData.lowStockAlerts.length > 0 || operationalData.expiringSoonAlerts.length > 0) && (
              <section className="lg:hidden rounded-xl border border-amber-200 bg-amber-50/70 p-3" data-testid="pos-dashboard-mobile-alerts">
                <h3 className="mb-2 flex items-center gap-2 text-xs font-bold text-amber-950">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  {copy('dashboard.detail.lowStock')}
                </h3>
                <div className="space-y-1.5">
                  {operationalData.lowStockAlerts.slice(0, 2).map(row => (
                    <button
                      key={`low-${row.itemId}`}
                      type="button"
                      onClick={() => setPanel('lowStock')}
                      aria-label={`${copy('dashboard.detail.lowStock')}: ${row.name}`}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                    >
                      <span className="min-w-0 truncate text-xs font-semibold text-slate-900">{row.name}</span>
                      <span className="shrink-0 text-[11px] font-medium text-red-700">
                        {copy('dashboard.detail.stock')}: {formatNumber(row.stock)}
                      </span>
                    </button>
                  ))}
                  {operationalData.expiringSoonAlerts.slice(0, 2).map(row => (
                    <button
                      key={`expiry-${row.itemId}`}
                      type="button"
                      onClick={() => setPanel('expiring')}
                      aria-label={`${copy('dashboard.detail.expiring')}: ${row.name}`}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-700"
                    >
                      <span className="min-w-0 truncate text-xs font-semibold text-slate-900">{row.name}</span>
                      <span className="shrink-0 text-[11px] font-medium text-amber-800">
                        {copy('dashboard.detail.expiry')}: {row.expiryDate}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label={copy('dashboard.kpi.revenue')}
              value={formatCurrencyMinor(data.revenueTodayMinor, currency)}
              sub={copy('dashboard.kpi.revenueSub')}
              icon={<Store className="w-4 h-4 text-slate-400" />}
              featured
              testId="pos-dashboard-revenue"
            />
            <KpiCard
              label={copy('dashboard.kpi.transactions')}
              value={formatNumber(data.transactionCountToday)}
              sub={copy('dashboard.kpi.transactionsSub')}
              icon={<ShoppingCart className="w-4 h-4 text-slate-400" />}
              testId="pos-dashboard-transactions"
            />
            <KpiCard
              label={copy('dashboard.kpi.averageBasket')}
              value={formatCurrencyMinor(data.averageBasketMinor, currency)}
              sub={copy('dashboard.kpi.averageBasketSub')}
              icon={<TrendingUp className="w-4 h-4 text-emerald-500" />}
            />
            <KpiCard
              label={copy('dashboard.kpi.tax')}
              value={formatCurrencyMinor(data.taxCollectedTodayMinor, currency)}
              sub={copy('dashboard.kpi.taxSub')}
              icon={<CalendarClock className="w-4 h-4 text-slate-400" />}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <KpiCard compact className="order-3 sm:order-1" label={copy('dashboard.kpi.yesterday')} value={formatCurrencyMinor(data.revenueYesterdayMinor, currency)} sub={copy('dashboard.kpi.revenueSub')} icon={<Clock3 className="w-3.5 h-3.5 text-slate-400" />} />
            <KpiCard compact className="order-4 sm:order-2" label={copy('dashboard.kpi.refunds')} value={formatCurrencyMinor(data.refundTotalTodayMinor, currency)} sub={formatNumber(data.refundCountToday)} icon={<Ban className="w-3.5 h-3.5 text-amber-500" />} tone="warn" />
            <KpiCard compact className="order-5 sm:order-3" label={copy('dashboard.kpi.voids')} value={formatCurrencyMinor(data.voidTotalTodayMinor, currency)} sub={formatNumber(data.voidCountToday)} icon={<Ban className="w-3.5 h-3.5 text-red-500" />} tone="warn" />
            <KpiCard
              label={copy('dashboard.kpi.lowStock')}
              value={formatNumber(data.lowStockItems)}
              icon={<AlertTriangle className="w-3.5 h-3.5 text-red-500" />}
              compact
              className="order-1 sm:order-4"
              tone="bad"
              testId="pos-dashboard-low-stock"
              onClick={() => setPanel('lowStock')}
            />
            <KpiCard
              label={copy('dashboard.kpi.openRegisters')}
              value={formatNumber(data.openRegisters.length)}
              icon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
              compact
              className="order-6 sm:order-5"
              tone="good"
              onClick={() => onNavigateTab('pos')}
            />
            <KpiCard
              label={copy('dashboard.kpi.cashMovements')}
              value={formatCurrencyMinor(cashNetMinor, currency)}
              sub={message('dashboard.kpi.cashSub', {
                cashIn: formatCurrencyMinor(data.cashInTodayMinor, currency),
                cashOut: formatCurrencyMinor(data.cashOutTodayMinor, currency)
              })}
              icon={<Wallet className="w-3.5 h-3.5 text-slate-400" />}
              compact
              className="order-7 sm:order-6"
              testId="pos-dashboard-cash"
              onClick={() => setPanel('cash')}
            />
            {data.expiringSoonItems !== undefined && (
              <KpiCard
                label={copy('dashboard.kpi.expiring')}
                value={formatNumber(data.expiringSoonItems)}
                icon={<CalendarClock className="w-3.5 h-3.5 text-amber-500" />}
                compact
                className="order-2 sm:order-7"
                tone="warn"
                testId="pos-dashboard-expiring"
                onClick={() => setPanel('expiring')}
              />
            )}
            {data.pendingReviewCount !== undefined && (
              <KpiCard
                label={copy('dashboard.kpi.pendingReview')}
                value={formatNumber(data.pendingReviewCount)}
                icon={<AlertTriangle className="w-3.5 h-3.5 text-amber-500" />}
                compact
                className="order-8 sm:order-8"
                tone="warn"
                testId="pos-dashboard-pending-review"
              />
            )}
          </div>

          {isEmpty && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-400" data-testid="pos-dashboard-empty">
              {copy('dashboard.state.empty')}
            </div>
          )}

          {panel && (
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs" data-testid="pos-dashboard-detail">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold text-slate-900">{panelTitle}</h3>
                <button
                  type="button"
                  onClick={() => setPanel(null)}
                  className="min-h-9 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-semibold text-emerald-800"
                >
                  {copy('dashboard.detail.close')}
                </button>
              </div>
              {panel === 'lowStock' || panel === 'expiring' ? (
                <AlertRows
                  rows={alertRows}
                  copy={copy}
                  formatNumber={formatNumber}
                />
              ) : panel === 'cash' ? (
                <div className="mt-3 grid grid-cols-3 gap-2 text-center" data-testid="pos-dashboard-detail-rows">
                  {[
                    { label: copy('dashboard.detail.cashIn'), value: data.cashInTodayMinor },
                    { label: copy('dashboard.detail.cashOut'), value: data.cashOutTodayMinor },
                    { label: copy('dashboard.detail.cashNet'), value: cashNetMinor }
                  ].map(entry => (
                    <div key={entry.label} className="rounded-xl bg-white p-3" data-testid="pos-dashboard-detail-row">
                      <div className="text-[11px] text-slate-500">{entry.label}</div>
                      <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900">
                        {formatCurrencyMinor(entry.value, currency)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="mt-3 space-y-3" data-testid="pos-dashboard-detail-rows">
                  <p className="text-[11px] text-slate-500">{message('dashboard.detail.window', { days: data.sellerWindowDays })}</p>
                  {[
                    { title: copy('dashboard.section.topSellers'), rows: data.topSellers },
                    { title: copy('dashboard.section.slowSellers'), rows: data.slowSellers }
                  ].map(group => (
                    <div key={group.title}>
                      <h4 className="text-xs font-bold text-slate-800">{group.title}</h4>
                      {group.rows.length === 0 ? (
                        <p className="py-2 text-[11px] text-slate-400">{copy('dashboard.empty.sellers')}</p>
                      ) : (
                        <div className="divide-y divide-emerald-100">
                          {group.rows.map(row => (
                            <div key={`${group.title}-${row.itemId}`} className="py-2 flex justify-between gap-3 text-xs" data-testid="pos-dashboard-detail-row">
                              <span className="truncate font-semibold text-slate-800">{row.name}</span>
                              <span className="shrink-0 font-mono tabular-nums text-slate-700">
                                {formatNumber(row.quantityMilli / 1_000)} · {formatCurrencyMinor(row.totalMinor, currency)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <SellerRows
              rows={data.topSellers}
              title={copy('dashboard.section.topSellers')}
              currency={currency}
              quantityLabel={copy('dashboard.label.quantity')}
              totalLabel={copy('dashboard.label.total')}
              departmentLabel={message('dashboard.detail.window', { days: data.sellerWindowDays })}
              emptyLabel={copy('dashboard.empty.sellers')}
              detailsLabel={copy('dashboard.detail.view')}
              testId="pos-dashboard-top-sellers"
              formatNumber={formatNumber}
              formatCurrencyMinor={formatCurrencyMinor}
              onDetails={() => setPanel('sellers')}
            />
            <SellerRows
              rows={data.slowSellers}
              title={copy('dashboard.section.slowSellers')}
              currency={currency}
              quantityLabel={copy('dashboard.label.quantity')}
              totalLabel={copy('dashboard.label.total')}
              departmentLabel={message('dashboard.detail.window', { days: data.sellerWindowDays })}
              emptyLabel={copy('dashboard.empty.sellers')}
              detailsLabel={copy('dashboard.detail.view')}
              testId="pos-dashboard-slow-sellers"
              formatNumber={formatNumber}
              formatCurrencyMinor={formatCurrencyMinor}
              onDetails={() => setPanel('sellers')}
            />
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs" data-testid="pos-dashboard-hours">
            <h3 className="text-sm font-bold text-slate-900">{copy('dashboard.section.salesByHour')}</h3>
            <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
              {data.salesByHour.map(hour => (
                <div key={hour.hour} className="min-w-14 text-center">
                  <div className="text-[11px] font-mono text-slate-500">{formatNumber(hour.hour)}</div>
                  <div
                    className="mx-auto mt-1 w-8 rounded-t-md bg-emerald-500"
                    style={{ height: `${Math.max(4, Math.min(56, hour.saleCount * 10))}px`, opacity: hour.saleCount > 0 ? 1 : 0.2 }}
                  />
                  <div className="mt-1 text-[10px] font-mono text-slate-500">{formatNumber(hour.saleCount)}</div>
                </div>
              ))}
            </div>
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs" data-testid="pos-dashboard-registers">
              <h3 className="text-sm font-bold text-slate-900">{copy('dashboard.kpi.openRegisters')}</h3>
              {data.openRegisters.length === 0 ? (
                <p className="py-5 text-center text-xs text-slate-400">{copy('dashboard.empty.registers')}</p>
              ) : (
                <div className="mt-3 divide-y divide-slate-100">
                  {data.openRegisters.map(register => (
                    <div key={register.registerId} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{register.registerName}</div>
                        <div className="text-[11px] text-slate-500">{register.openedBy} · {formatDateTime(register.openedAt)}</div>
                      </div>
                      <span className="text-[10px] text-slate-400">{copy('dashboard.label.openedAt')}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {managerRows.length > 0 && (
              <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs" data-testid="pos-dashboard-cashiers">
                <h3 className="text-sm font-bold text-slate-900">{copy('dashboard.section.cashierPerformance')}</h3>
                <div className="mt-3 divide-y divide-slate-100">
                  {managerRows.map(row => (
                    <div key={row.cashierId} className="py-2 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{row.cashierName}</div>
                        <div className="text-[11px] text-slate-500">{formatNumber(row.saleCount)} {copy('dashboard.label.saleCount')}</div>
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-slate-700">
                        {formatCurrencyMinor(row.totalMinor, currency)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <button type="button" onClick={() => onNavigateTab('pos')} className="h-10 rounded-xl bg-emerald-600 text-white text-xs font-bold">
              {copy('dashboard.nav.pos')}
            </button>
            <button type="button" onClick={() => onNavigateTab('stock')} className="h-10 rounded-xl bg-slate-900 text-white text-xs font-bold">
              {copy('dashboard.nav.stock')}
            </button>
            <button type="button" onClick={() => onNavigateTab('workforce')} className="h-10 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold flex items-center justify-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              {copy('dashboard.section.cashierPerformance')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
