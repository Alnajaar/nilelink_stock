import React from 'react';
import {
  Package,
  AlertTriangle,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  Trash2,
  DollarSign,
  ArrowRight,
  Download,
  ShoppingCart,
  Layers,
  Sparkles,
  FileSpreadsheet,
  ShieldAlert,
  PackagePlus,
  Users,
  Truck,
  Settings2
} from 'lucide-react';
import { StockItem, CafeTenant, Employee, ShiftSchedule } from '../types/stock';
import { ExcelService } from '../services/excelService';
import { useI18n } from '../i18n/I18nProvider';
import { translateCategory, translateUnit } from '../i18n/lookup';
import { SchedulePlanner } from './SchedulePlanner';
import { SupermarketDashboard } from './SupermarketDashboard';
import { getBusinessType, getBusinessTypeCopyKey } from '../businessTypes';

interface DashboardScreenProps {
  cafe: CafeTenant;
  items: StockItem[];
  metrics: {
    totalUnits: number;
    totalItems: number;
    needToOrder: number;
    healthyCount: number;
    totalReceived: number;
    totalTaken: number;
    totalWaste: number;
    totalValue: number;
  };
  onNavigateTab: (tab: any) => void;
  onOpenAddItem: () => void;
  canManage: boolean;
  canAudit: boolean;
  isAdmin: boolean;
  schedules: ShiftSchedule[];
  employees: Employee[];
  onSaveSchedules: (schedules: ShiftSchedule[]) => void;
  onShowToast: (msg: string, type?: 'ok' | 'err') => void;
  userRole?: string | null;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  cafe,
  items,
  metrics,
  onNavigateTab,
  onOpenAddItem,
  canManage,
  canAudit,
  isAdmin,
  schedules,
  employees,
  onSaveSchedules,
  onShowToast,
  userRole
}) => {
  const { t, formatNumber, formatCurrency } = useI18n();
  if (getBusinessType(cafe.businessType) === 'supermarket') {
    return <SupermarketDashboard cafe={cafe} userRole={userRole} onNavigateTab={onNavigateTab} />;
  }
  const lowStockItems = items
    .filter(i => i.currentStock <= i.minLevel)
    .sort((a, b) => (a.currentStock - a.minLevel) - (b.currentStock - b.minLevel));

  const welcomeData = cafe.welcome || {};
  const welcome = {
    title: welcomeData.title || '',
    body: welcomeData.body || '',
    imageUrl: welcomeData.imageUrl || '',
    highlights: welcomeData.highlights || [],
    hasContent: Boolean(
      welcomeData.title || welcomeData.body || welcomeData.imageUrl ||
      (welcomeData.highlights && welcomeData.highlights.length)
    )
  };

  const handleExportCsv = () => {
    const csv = ExcelService.exportMasterStockCsv(items);
    ExcelService.downloadCsv(csv, `${cafe.name.replace(/\s+/g, '_')}_Stock_Master.csv`);
    onShowToast(t('dashboard:toast.exportCsvOk'), 'ok');
  };

  const handleExportExcel = () => {
    ExcelService.exportCompleteWorkbook(cafe.name, items);
    onShowToast(t('dashboard:toast.exportExcelOk'), 'ok');
  };

  // Group items by category to calculate category unit totals
  const categorySummary = items.reduce((acc, it) => {
    const cat = it.category || 'General';
    if (!acc[cat]) acc[cat] = { units: 0, itemsCount: 0 };
    acc[cat].units += it.currentStock;
    acc[cat].itemsCount += 1;
    return acc;
  }, {} as { [cat: string]: { units: number; itemsCount: number } });

  const categoryEntries = Object.entries(categorySummary).sort((a, b) => b[1].units - a[1].units);

  return (
    <div className="space-y-6 pb-20">
      {welcome.hasContent && (
        <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white shadow-xs overflow-hidden">
          <div className="flex flex-col sm:flex-row">
            {welcome.imageUrl && (
              <img src={welcome.imageUrl} alt="" className="sm:w-56 h-40 sm:h-auto object-cover shrink-0" />
            )}
            <div className="p-4 sm:p-5 flex-1 min-w-0">
              <div className="flex items-center gap-2 text-amber-700 text-[11px] font-bold uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" /> {t('dashboard:welcome.badge')}
              </div>
              <h3 className="mt-1.5 text-lg font-bold text-slate-900">
                {welcome.title || t('dashboard:welcome.titleFallback', { cafe: cafe.name })}
              </h3>
              {welcome.body && (
                <p className="mt-1 text-sm text-slate-600 whitespace-pre-line">{welcome.body}</p>
              )}
              {welcome.highlights.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {welcome.highlights.map((highlight, index) => (
                    <span key={index} className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-100/80 px-2 py-1 rounded-lg">
                      <CheckCircle2 className="w-3 h-3" /> {highlight}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Title & Quick Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            {t('dashboard:title')}
          </h2>
          <div className="text-xs text-slate-500 mt-0.5">
            {t('dashboard:subtitle', { cafe: cafe.name })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigateTab('excel')}
            className="h-9 px-3.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            <span>{t('dashboard:button.excelHub')}</span>
          </button>
          <button
            onClick={handleExportExcel}
            className="h-9 px-3.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
            title={t('dashboard:button.exportXlsxTitle')}
          >
            <Download className="w-3.5 h-3.5 text-slate-500" />
            <span>{t('dashboard:button.exportXlsx')}</span>
          </button>
          <button
            onClick={() => onNavigateTab('autoorder')}
            className="h-9 px-3.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-xs"
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>{t('dashboard:button.reorderList')}</span>
          </button>
        </div>
      </div>

      {/* Quick Actions */}
      {canManage && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
          <button
            onClick={onOpenAddItem}
            className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-emerald-300 hover:shadow-sm transition-all text-start flex items-center gap-3"
          >
            <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <PackagePlus className="w-4 h-4" />
            </span>
            <span>
              <span className="block text-xs font-bold text-slate-900">{t('dashboard:quick.addStock')}</span>
              <span className="block text-[11px] text-slate-500">{t('dashboard:quick.addStockSub')}</span>
            </span>
          </button>
          <button
            onClick={() => onNavigateTab('suppliers')}
            className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-amber-300 hover:shadow-sm transition-all text-start flex items-center gap-3"
          >
            <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </span>
            <span>
              <span className="block text-xs font-bold text-slate-900">{t('dashboard:quick.addSupplier')}</span>
              <span className="block text-[11px] text-slate-500">{t('dashboard:quick.addSupplierSub')}</span>
            </span>
          </button>
          {isAdmin && (
            <button
              onClick={() => onNavigateTab('team')}
              className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs hover:border-slate-300 hover:shadow-sm transition-all text-start flex items-center gap-3"
            >
              <span className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4" />
              </span>
              <span>
                <span className="block text-xs font-bold text-slate-900">{t('dashboard:quick.addEmployee')}</span>
                <span className="block text-[11px] text-slate-500">{t('dashboard:quick.addEmployeeSub')}</span>
              </span>
            </button>
          )}
          <button
            onClick={() => onNavigateTab('manage')}
            className="bg-slate-900 rounded-2xl border border-slate-900 p-4 shadow-xs hover:bg-slate-800 transition-all text-start flex items-center gap-3 text-white"
          >
            <span className="w-9 h-9 rounded-xl bg-white/10 text-white flex items-center justify-center shrink-0">
              <Settings2 className="w-4 h-4" />
            </span>
            <span>
              <span className="block text-xs font-bold">{t('dashboard:quick.manageEverything')}</span>
              <span className="block text-[11px] text-slate-300">{t('dashboard:quick.manageEverythingSub')}</span>
            </span>
          </button>
        </div>
      )}

      {isAdmin && (
        <SchedulePlanner
          schedules={schedules}
          employees={employees}
          onSaveSchedules={onSaveSchedules}
          onShowToast={onShowToast}
        />
      )}

      {/* Primary KPI Grid (Matching the exact cafe dashboard numbers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Total Units */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>{t('dashboard:kpi.totalUnits')}</span>
            <Package className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {formatNumber(metrics.totalUnits)}
          </div>
          <div className="mt-1 text-xs text-slate-500 flex items-center gap-1">
            {t('dashboard:kpi.totalUnitsSub', { count: metrics.totalItems })}
          </div>
        </div>

        {/* Needs Order */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>{t('dashboard:kpi.needsReorder')}</span>
            <AlertTriangle className="w-4 h-4 text-red-500" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold text-red-600 font-mono tabular-nums tracking-tight">
            {metrics.needToOrder}
          </div>
          <div className="mt-1 text-xs text-slate-500 flex items-center gap-1">
            <span>{t('dashboard:kpi.needsReorderSub')}</span>
          </div>
        </div>

        {/* Healthy OK */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>{t('dashboard:kpi.healthyStock')}</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold text-emerald-600 font-mono tabular-nums tracking-tight">
            {metrics.healthyCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 flex items-center gap-1">
            <span>{t('dashboard:kpi.healthyStockSub')}</span>
          </div>
        </div>

        {/* Estimated Value */}
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium">
            <span>{t('dashboard:kpi.inventoryValue')}</span>
            <DollarSign className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-bold text-slate-900 font-mono tabular-nums tracking-tight">
            {formatCurrency(metrics.totalValue, cafe.currency || 'USD')}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {t('dashboard:kpi.inventoryValueSub')}
          </div>
        </div>
      </div>

      {/* Movement Velocity Strip */}
      <div className="grid grid-cols-3 gap-2.5 sm:gap-4 bg-slate-900 text-white rounded-2xl p-4 sm:p-5 shadow-xs">
        <div>
          <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t('dashboard:movement.totalReceived')}</span>
          </div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-emerald-400 font-mono tabular-nums">
            +{formatNumber(metrics.totalReceived)}
          </div>
          <div className="text-[10px] text-slate-400">{t('dashboard:movement.totalReceivedSub')}</div>
        </div>

        <div>
          <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5 text-amber-400" />
            <span>{t(getBusinessTypeCopyKey(cafe.businessType, 'dashboard.movement.out'))}</span>
          </div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-amber-400 font-mono tabular-nums">
            -{formatNumber(metrics.totalTaken)}
          </div>
          <div className="text-[10px] text-slate-400">{t(getBusinessTypeCopyKey(cafe.businessType, 'dashboard.movement.outSub'))}</div>
        </div>

        <div>
          <div className="text-[11px] text-slate-400 font-medium flex items-center gap-1">
            <Trash2 className="w-3.5 h-3.5 text-red-400" />
            <span>{t('dashboard:movement.totalWaste')}</span>
          </div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-red-400 font-mono tabular-nums">
            {formatNumber(metrics.totalWaste)}
          </div>
          <div className="text-[10px] text-slate-400">{t('dashboard:movement.totalWasteSub')}</div>
        </div>
      </div>

      {/* Smart Inventory Audit & Loss Prevention Banner - Owner only */}
      {canAudit && (
      <div className="bg-gradient-to-r from-red-950/50 via-slate-900 to-slate-900 border border-red-500/30 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-white shadow-xs">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-500/20 border border-red-500/40 flex items-center justify-center text-red-400 shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-bold tracking-tight">{t('dashboard:audit.title')}</h4>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-red-500/20 text-red-300 border border-red-500/30">
                {t('dashboard:audit.badge')}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {t(getBusinessTypeCopyKey(cafe.businessType, 'dashboard.audit.subtitle'))}
            </p>
          </div>
        </div>
        <button
          onClick={() => onNavigateTab('audit')}
          className="h-9 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 transition-colors shrink-0 shadow-sm shadow-red-950/50"
        >
          <span>{t('dashboard:audit.button')}</span>
          <ArrowRight className="w-3.5 h-3.5 rtl-flip" />
        </button>
      </div>
      )}

      {/* Two-Column Layout: Low Stock Warning List + Category Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Critical Low Stock Warning Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600" />
                <h3 className="text-sm font-bold text-slate-900">{t('dashboard:reorder.title')}</h3>
              </div>
              <span className="text-xs font-semibold text-red-600 font-mono tabular-nums">
                {t('dashboard:reorder.countItems', { count: lowStockItems.length })}
              </span>
            </div>

            {lowStockItems.length === 0 ? (
              <div className="text-center py-8 text-slate-400 text-xs">
                {t('dashboard:reorder.empty')}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {lowStockItems.slice(0, 5).map(it => {
                  const toOrder = Math.max(0, it.maxLevel - it.currentStock);
                  return (
                    <div key={it.id} className="py-2.5 flex items-center justify-between text-xs">
                      <div className="min-w-0 pe-3">
                        <div className="font-semibold text-slate-900 truncate">{it.name}</div>
                        <div className="text-slate-500 text-[11px]">
                          <span>{translateCategory(t, it.category)}</span>
                          <span className="mx-1">·</span>
                          <span>{t('dashboard:reorder.minLabel', { min: it.minLevel, unit: translateUnit(t, it.unit) })}</span>
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                          <div className="font-bold text-red-600 font-mono tabular-nums">
                            {formatNumber(it.currentStock)} {translateUnit(t, it.unit)}
                          </div>
                        <div className="text-[11px] font-medium text-slate-600">
                          {t('dashboard:reorder.orderPlus', { toOrder })}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 mt-4">
            <button
              onClick={() => onNavigateTab('autoorder')}
              className="w-full h-10 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs flex items-center justify-center gap-1.5 transition-colors shadow-xs"
            >
              <span>{t('dashboard:reorder.button')}</span>
              <ArrowRight className="w-3.5 h-3.5 rtl-flip" />
            </button>
          </div>
        </div>

        {/* Category Breakdown Card */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-600" />
                <h3 className="text-sm font-bold text-slate-900">{t('dashboard:category.title')}</h3>
              </div>
              <span className="text-xs text-slate-500">
                {t('dashboard:category.departments', { count: categoryEntries.length })}
              </span>
            </div>

            <div className="space-y-3">
              {categoryEntries.slice(0, 6).map(([cat, info]) => {
                const pct = metrics.totalUnits > 0 ? (info.units / metrics.totalUnits) * 100 : 0;
                return (
                  <div key={cat}>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <span className="font-medium text-slate-800">{translateCategory(t, cat)}</span>
                      <span className="font-mono tabular-nums text-slate-600 text-[11px]">
                        {t('dashboard:category.unitsPct', { units: formatNumber(info.units), pct: pct.toFixed(0) })}
                      </span>
                  </div>
                  <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                    <div
                      className="bg-amber-600 h-full rounded-full transition-all duration-300"
                      style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="pt-4 border-t border-slate-100 mt-5 flex items-center justify-between text-xs text-slate-500">
            <span>{t(getBusinessTypeCopyKey(cafe.businessType, 'dashboard.category.fastMoving'))}</span>
            <button
              onClick={() => onNavigateTab('stock')}
              className="text-amber-600 font-semibold hover:underline"
            >
              {t('dashboard:category.inspectTable')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
