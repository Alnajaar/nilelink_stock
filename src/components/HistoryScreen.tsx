import React, { useState } from 'react';
import { useI18n } from '../i18n/I18nProvider';
import { Clock, Coffee, Calendar, Download, FileText, Filter, Users, CheckCircle2 } from 'lucide-react';
import { StockOutLog, StockItem, UserRole } from '../types/stock';
import { PDFReportService } from '../services/pdfReportService';
import { translateCategory } from '../i18n/lookup';
import { getBusinessType, getBusinessTypeCopyKey } from '../businessTypes';
import { SupermarketSalesHistory } from './SupermarketSalesHistory';

interface HistoryScreenProps {
  logs: StockOutLog[];
  staffName: string;
  items?: StockItem[];
  cafeName?: string;
  currency: string;
  businessType?: string | null;
  userRole?: UserRole;
  tenantId?: string;
  branchId?: string;
  userId?: string | null;
  onRefund?: (saleId: string) => void;
  onShowToast?: (msg: string, type?: 'ok' | 'err') => void;
}

export const HistoryScreen: React.FC<HistoryScreenProps> = ({
  logs,
  staffName,
  items = [],
  cafeName = 'Store',
  currency,
  businessType = 'coffee_shop',
  userRole = 'staff',
  tenantId,
  branchId,
  userId,
  onRefund,
  onShowToast
}) => {
  const { t, formatDate, formatNumber } = useI18n();
  const [filterStaff, setFilterStaff] = useState<'me' | 'all'>(userRole === 'admin' || userRole === 'manager' ? 'all' : 'me');
  const [isExporting, setIsExporting] = useState(false);

  const displayedLogs = logs.filter(l => {
    if (filterStaff === 'me' && staffName) {
      return l.takenBy.toLowerCase() === staffName.toLowerCase();
    }
    return true;
  });

  const handleExportPDF = () => {
    setIsExporting(true);
    try {
      PDFReportService.generateHistoryPDF(displayedLogs, items, {
        reportType: 'PAYROLL_USAGE',
        cafeName,
        businessType: getBusinessType(businessType),
        currency,
        taxRegistrationNumber: 'CR-9042-881',
        auditorName: staffName || 'Store Manager',
        auditorRole: userRole.toUpperCase(),
        includeSignatures: true
      });
      if (onShowToast) onShowToast(t('sales:history.toast.exported'), 'ok');
    } catch (err: any) {
      if (onShowToast) onShowToast(t('sales:history.toast.exportFailed', { message: err?.message }), 'err');
    } finally {
      setIsExporting(false);
    }
  };

  // Supermarket history is the server-backed POS ledger. Cafe and restaurant
  // tenants keep the stock-replenishment view below, unchanged.
  if (tenantId && branchId && getBusinessType(businessType) === 'supermarket') {
    return (
      <SupermarketSalesHistory
        tenantId={tenantId}
        branchId={branchId}
        businessType={businessType}
        userRole={userRole}
        userId={userId}
        storeName={cafeName}
        onRefund={onRefund}
        onShowToast={onShowToast}
      />
    );
  }

  return (
    <div className="max-w-4xl mx-auto pb-20 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Clock className="w-5 h-5 text-amber-600" />
            <span>{t('sales:history.screen.title')}</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {t(getBusinessTypeCopyKey(businessType, 'history.subtitle'))}
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          {(userRole === 'admin' || userRole === 'manager') && (
            <div className="flex items-center p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <button
                onClick={() => setFilterStaff('me')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                  filterStaff === 'me' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                {t('sales:history.button.myTakes')}
              </button>
              <button
                onClick={() => setFilterStaff('all')}
                className={`px-3 py-1.5 rounded-lg font-semibold transition-all ${
                  filterStaff === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                }`}
              >
                {t('sales:history.button.allTeam', { count: logs.length })}
              </button>
            </div>
          )}

          <button
            onClick={handleExportPDF}
            disabled={isExporting || displayedLogs.length === 0}
            className="h-9 px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors shadow-xs"
            title={t('sales:history.button.exportTitle')}
          >
            <FileText className="w-3.5 h-3.5 text-amber-400" />
            <span>{isExporting ? t('sales:history.button.exporting') : t('sales:history.button.export')}</span>
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
        {displayedLogs.length === 0 ? (
          <div className="p-12 text-center text-slate-400 text-xs">
            <Coffee className="w-8 h-8 mx-auto mb-2 opacity-40 text-slate-400" />
            <p>{t('sales:history.empty')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-xs font-mono">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-sans">
                <th className="py-3 px-4 font-semibold">{t('sales:history.table.timestamp')}</th>
                <th className="py-3 px-3 font-semibold">{t('sales:history.table.product')}</th>
                <th className="py-3 px-3 font-semibold">{t('sales:history.table.destination')}</th>
                <th className="py-3 px-3 font-semibold">{t('sales:history.table.staff')}</th>
                <th className="py-3 px-3 font-semibold text-end">{t('sales:history.table.qtyTaken')}</th>
                <th className="py-3 px-4 font-semibold text-end">{t('sales:history.table.leftOnShelf')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedLogs.slice(0, 50).map(l => (
                  <tr key={l.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 text-slate-500 font-sans text-[11px] whitespace-nowrap">
                      {formatDate(new Date(l.timestamp), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </td>
                    <td className="py-2.5 px-3 font-sans font-semibold text-slate-900">
                      {l.itemName}
                      <span className="text-[11px] text-slate-400 font-normal ms-1">
                        ({translateCategory(t, l.category)})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-sans text-xs">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                        {l.destination || t(getBusinessTypeCopyKey(businessType, 'history.destination'))}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-sans text-slate-600 font-medium">
                      {l.takenBy}
                    </td>
                    <td className="py-2.5 px-3 text-end font-bold text-amber-700 tabular-nums">
                      -{formatNumber(l.qtyTaken)}
                    </td>
                    <td className="py-2.5 px-4 text-end text-slate-700 font-medium tabular-nums">
                      {formatNumber(l.remainingAfter)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
