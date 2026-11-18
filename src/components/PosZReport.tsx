import React, { useMemo } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { printDocument } from '../services/printTarget';
import type { ZReport, ZReportPaper } from '../types/pos';

export const Z_REPORT_PAPERS: ZReportPaper[] = ['a4', '80mm'];

const PAPER_WIDTH: Record<ZReportPaper, string> = { a4: '210mm', '80mm': '80mm' };
const PAPER_PAGE: Record<ZReportPaper, string> = { a4: 'A4', '80mm': '80mm auto' };
const PAPER_MM: Record<ZReportPaper, number> = { a4: 210, '80mm': 80 };

export function zReportPaperLabel(paper: ZReportPaper): string {
  return paper === 'a4' ? 'A4' : '80 mm';
}

const PERMISSION_LABEL_KEY: Record<string, string> = {
  'pos.refund': 'app:pos.refund',
  'pos.discount': 'app:pos.cartDiscount',
  'pos.price.override': 'app:pos.lineDiscount',
  'pos.cash.manage': 'app:pos.cashDrawer',
  'pos.register.manage': 'app:pos.closeRegister'
};

export interface PosZReportProps {
  report: ZReport;
  currency: string;
  paper: ZReportPaper;
  onPaperChange: (paper: ZReportPaper) => void;
  onClose: () => void;
}

/**
 * The closing report as a printable document, not a modal of numbers.
 *
 * It owns `.pos-zreport` and a print block that only applies while
 * `html[data-print-target="zreport"]` is set, so it can never fight the receipt
 * stylesheet. A4 and 80 mm are the two real outputs: an office file and a
 * receipt-printer roll.
 */
export const PosZReport: React.FC<PosZReportProps> = ({
  report,
  currency,
  paper,
  onPaperChange,
  onClose
}) => {
  const { t, language, formatCurrencyMinor, formatDateTime, formatTime } = useI18n();
  const money = (minor: number) => formatCurrencyMinor(minor, currency);

  const isRoll = paper === '80mm';
  const width = PAPER_WIDTH[paper];
  const expectedHidden = report.expectedCashMinor === null;

  // The drawer preview and the report must use the same three sentences.
  const overShortLabel = report.overShortMinor === 0
    ? t('app:pos.overShortExact')
    : report.overShortMinor > 0
      ? t('app:pos.overShortOver', { amount: money(report.overShortMinor) })
      : t('app:pos.overShortShort', { amount: money(-report.overShortMinor) });

  const sectionClass = isRoll ? 'mt-2 border-t border-dashed border-slate-300 pt-1.5' : 'mt-4 border-t border-slate-200 pt-3';
  const labelClass = isRoll ? 'text-[9px] font-semibold uppercase tracking-wide text-slate-500' : 'text-[11px] font-semibold uppercase tracking-wide text-slate-500';

  const downloadPdf = async (): Promise<void> => {
    const { jsPDF } = await import('jspdf');
    const autoTable = (await import('jspdf-autotable')).default;
    const doc = new jsPDF({
      unit: 'mm',
      format: paper === 'a4' ? 'a4' : [PAPER_MM[paper], 297],
      orientation: 'portrait'
    });
    const margin = isRoll ? 4 : 12;
    const baseSize = isRoll ? 6 : 9;
    let y = margin + 4;

    doc.setFontSize(isRoll ? 9 : 14);
    doc.text(`${report.branchName} - Z-Report`, margin, y);
    y += isRoll ? 4 : 6;
    doc.setFontSize(baseSize);
    const meta = [
      `Register: ${report.registerName}`,
      `Opened by: ${report.openedByName}  |  Closed by: ${report.closedByName || '-'}`,
      `Opened: ${formatDateTime(report.openedAt)}`,
      `Closed: ${report.closedAt ? formatDateTime(report.closedAt) : '-'}`,
      `Report: ${report.registerSessionId}`
    ];
    for (const line of meta) {
      doc.text(line, margin, y);
      y += isRoll ? 3 : 4.5;
    }

    autoTable(doc, {
      startY: y + 2,
      head: [[t('app:pos.zr.sales'), 'Amount']],
      body: [
        [t('app:pos.salesCount'), String(report.saleCount)],
        [t('app:pos.zr.gross'), money(report.salesTotalMinor)],
        [t('app:pos.zr.discounts'), `-${money(report.discountMinor)}`],
        [t('app:pos.tax'), money(report.salesTaxMinor)],
        [t('app:pos.netSales'), money(report.netSalesMinor)],
        [t('app:pos.zr.refundCount'), String(report.refundCount)],
        [t('app:pos.zr.refundAmount'), `-${money(report.refundTotalMinor)}`],
        [t('app:pos.zr.refundTax'), money(report.refundTaxMinor)],
        [t('app:pos.card'), money(report.cardSalesMinor)],
        [t('app:pos.zr.otherSales'), money(report.otherSalesMinor)]
      ],
      styles: { fontSize: baseSize, cellPadding: 1 },
      headStyles: { fontSize: baseSize },
      margin: { left: margin, right: margin }
    });

    const table = doc as unknown as { lastAutoTable?: { finalY?: number } };
    let cashY = (table.lastAutoTable?.finalY ?? y) + 4;
    // The PDF keeps Latin labels (the Arabic PDF is a separate task), but the
    // blind-count wording still reflects reality rather than a fake 0.00.
    const cashRows: Array<[string, string]> = [
      ['Opening float', money(report.openingFloatMinor)],
      ['Cash sales', money(report.cashSalesMinor)],
      ['Cash refunds', `-${money(report.cashRefundsMinor)}`],
      ['Paid in', money(report.payInTotalMinor)],
      ['Paid out', `-${money(report.payOutTotalMinor)}`],
      [
        'Expected in drawer',
        expectedHidden ? 'hidden until count is confirmed' : money(report.expectedCashMinor ?? 0)
      ],
      ['Counted cash', money(report.countedCashMinor)],
      ['Over / short', money(report.overShortMinor)]
    ];
    autoTable(doc, {
      startY: cashY,
      head: [[t('app:pos.zr.cash'), 'Amount']],
      body: cashRows,
      styles: { fontSize: baseSize, cellPadding: 1 },
      headStyles: { fontSize: baseSize },
      margin: { left: margin, right: margin }
    });
    cashY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cashY;

    if (report.taxByRate.length > 0) {
      autoTable(doc, {
        startY: cashY + 4,
        head: [[t('app:pos.zr.rate'), t('app:pos.zr.taxable'), t('app:pos.zr.tax')]],
        body: report.taxByRate.map(row => [
          `${row.rateBps / 100}%`, money(row.netMinor), money(row.taxMinor)
        ]),
        styles: { fontSize: baseSize, cellPadding: 1 },
        headStyles: { fontSize: baseSize },
        margin: { left: margin, right: margin }
      });
    }

    if (report.movements.length > 0) {
      const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cashY;
      autoTable(doc, {
        startY: lastY + 4,
        head: [[t('app:pos.zr.movements'), t('app:pos.reason'), 'Amount']],
        body: report.movements.map(row => [
          `${row.type === 'pay_in' ? '+' : '-'} ${formatTime(row.createdAt)}`,
          `${row.reason} (${row.actorName})`,
          money(row.amountMinor)
        ]),
        styles: { fontSize: baseSize, cellPadding: 1 },
        headStyles: { fontSize: baseSize },
        margin: { left: margin, right: margin }
      });
    }

    if (report.approvals.length > 0) {
      const lastY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? cashY;
      autoTable(doc, {
        startY: lastY + 4,
        head: [[t('app:pos.zr.approver'), t('app:pos.reason')]],
        body: report.approvals.map(row => [row.approverName, row.reason]),
        styles: { fontSize: baseSize, cellPadding: 1 },
        headStyles: { fontSize: baseSize },
        margin: { left: margin, right: margin }
      });
    }

    doc.save(`z-report-${report.registerSessionId.slice(0, 8)}-${paper}.pdf`);
  };

  const rows = useMemo(() => ({
    sales: [
      { key: 'count', label: t('app:pos.salesCount'), value: String(report.saleCount) },
      { key: 'gross', label: t('app:pos.zr.gross'), value: money(report.salesTotalMinor) },
      { key: 'discount', label: t('app:pos.zr.discounts'), value: `-${money(report.discountMinor)}` },
      { key: 'tax', label: t('app:pos.tax'), value: money(report.salesTaxMinor) },
      { key: 'net', label: t('app:pos.netSales'), value: money(report.netSalesMinor), strong: true }
    ],
    tenders: [
      { key: 'cash', label: t('app:pos.cashSales'), value: money(report.cashSalesMinor) },
      { key: 'card', label: t('app:pos.card'), value: money(report.cardSalesMinor) },
      { key: 'other', label: t('app:pos.zr.otherSales'), value: money(report.otherSalesMinor) }
    ],
    refunds: [
      { key: 'count', label: t('app:pos.zr.refundCount'), value: String(report.refundCount) },
      { key: 'amount', label: t('app:pos.zr.refundAmount'), value: `-${money(report.refundTotalMinor)}` },
      { key: 'tax', label: t('app:pos.zr.refundTax'), value: money(report.refundTaxMinor) }
    ],
    cash: [
      { key: 'float', label: t('app:pos.zr.openingFloat'), value: money(report.openingFloatMinor) },
      { key: 'sales', label: t('app:pos.cashSales'), value: money(report.cashSalesMinor) },
      { key: 'refunds', label: t('app:pos.zr.cashRefunded'), value: `-${money(report.cashRefundsMinor)}` },
      { key: 'in', label: t('app:pos.paidIn'), value: money(report.payInTotalMinor) },
      { key: 'out', label: t('app:pos.paidOut'), value: `-${money(report.payOutTotalMinor)}` },
      {
        key: 'expected',
        label: t('app:pos.zr.expected'),
        value: expectedHidden ? t('app:pos.zr.hidden') : money(report.expectedCashMinor ?? 0),
        strong: true
      },
      { key: 'counted', label: t('app:pos.zr.counted'), value: money(report.countedCashMinor) },
      { key: 'overShort', label: t('app:pos.overShort'), value: money(report.overShortMinor), strong: true }
    ]
  }), [currency, expectedHidden, language, report]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-zreport-title"
      dir={language === 'ar' ? 'rtl' : 'ltr'}
      data-testid="z-report"
      className="pos-zreport-overlay fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 p-3 sm:p-6"
    >
      <style>{`
        .pos-zreport-overlay { max-height: 100vh; }
        @media print {
          html[data-print-target="zreport"] body * { visibility: hidden !important; }
          html[data-print-target="zreport"] .pos-zreport,
          html[data-print-target="zreport"] .pos-zreport * { visibility: visible !important; }
          html[data-print-target="zreport"] .pos-zreport-overlay {
            position: static !important;
            max-height: none !important;
            overflow: visible !important;
            background: none !important;
            padding: 0 !important;
            display: block !important;
          }
          html[data-print-target="zreport"] .pos-zreport {
            position: absolute !important;
            inset-block-start: 0;
            inset-inline-start: 0;
            width: ${width} !important;
            max-width: none !important;
            min-height: 0 !important;
            margin: 0 !important;
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 0 !important;
          }
          .pos-zreport-actions { display: none !important; }
          @page { size: ${PAPER_PAGE[paper]}; margin: 4mm; }
        }
      `}</style>

      <article
        data-testid="z-report-sheet"
        className="pos-zreport mx-auto w-full rounded-2xl bg-white p-4 text-slate-900 shadow-2xl sm:p-6"
        style={{ maxWidth: width }}
      >
        <header className="pos-zreport-actions mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <select
              aria-label={t('app:pos.zr.paper')}
              data-testid="z-report-paper"
              value={paper}
              onChange={event => onPaperChange(event.target.value as ZReportPaper)}
              className="h-9 rounded-lg border border-slate-300 px-2 text-xs font-semibold"
            >
              {Z_REPORT_PAPERS.map(option => (
                <option key={option} value={option}>{zReportPaperLabel(option)}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => printDocument('zreport')}
              data-testid="print-z-report"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold"
            >
              <Printer className="h-3.5 w-3.5" />{t('app:pos.zr.print')}
            </button>
            <button
              type="button"
              onClick={() => void downloadPdf()}
              data-testid="download-z-report-pdf"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 px-3 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />{t('app:pos.zr.downloadPdf')}
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            data-testid="z-done"
            aria-label={t('app:pos.done')}
            className="grid h-9 w-9 place-items-center rounded-lg border border-slate-300 text-slate-600"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="text-center">
          <p className={`${labelClass} text-amber-700`}>{report.branchName}</p>
          <h2 id="pos-zreport-title" className={isRoll ? 'text-sm font-bold' : 'text-2xl font-bold'}>
            {t('app:pos.zr.title')}
          </h2>
          <p className={isRoll ? 'text-[9px] text-slate-500' : 'text-xs text-slate-500'}>
            {t('app:pos.zr.report')}: <span className="font-mono" data-testid="zr-session-id">{report.registerSessionId}</span>
          </p>
        </div>

        <dl className={`mt-2 grid gap-x-4 ${isRoll ? 'text-[9px]' : 'grid-cols-2 text-xs'}`}>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.register')}</dt>
            <dd className="font-semibold" data-testid="zr-register">{report.registerName}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.cashier')}</dt>
            <dd className="font-semibold" data-testid="zr-cashier">{report.openedByName}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.closedBy')}</dt>
            <dd className="font-semibold" data-testid="zr-closed-by">{report.closedByName || t('app:pos.zr.none')}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.currency')}</dt>
            <dd className="font-semibold" dir="ltr">{currency}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.openedAt')}</dt>
            <dd className="font-semibold" data-testid="zr-opened-at">{formatDateTime(report.openedAt)}</dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-slate-500">{t('app:pos.zr.closedAt')}</dt>
            <dd className="font-semibold" data-testid="zr-closed-at">
              {report.closedAt ? formatDateTime(report.closedAt) : t('app:pos.zr.none')}
            </dd>
          </div>
        </dl>

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.sales')}</h3>
          <dl className={`mt-1 space-y-1 ${isRoll ? 'text-[10px]' : 'text-sm'}`}>
            {rows.sales.map(row => (
              <div key={row.key} className={`flex justify-between gap-2 ${row.strong ? 'font-bold' : ''}`}>
                <dt>{row.label}</dt>
                <dd className="tabular-nums" dir="ltr" data-testid={`zr-${row.key}`}>{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.tenders')}</h3>
          <dl className={`mt-1 space-y-1 ${isRoll ? 'text-[10px]' : 'text-sm'}`}>
            {rows.tenders.map(row => (
              <div key={row.key} className="flex justify-between gap-2">
                <dt>{row.label}</dt>
                <dd className="tabular-nums" dir="ltr" data-testid={`zr-tender-${row.key}`}>{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.refunds')}</h3>
          <dl className={`mt-1 space-y-1 ${isRoll ? 'text-[10px]' : 'text-sm'}`}>
            {rows.refunds.map(row => (
              <div key={row.key} className="flex justify-between gap-2 text-red-800">
                <dt>{row.label}</dt>
                <dd className="tabular-nums" dir="ltr" data-testid={`zr-refund-${row.key}`}>{row.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.cash')}</h3>
          <dl className={`mt-1 space-y-1 ${isRoll ? 'text-[10px]' : 'text-sm'}`}>
            {rows.cash.map(row => (
              <div key={row.key} className={`flex justify-between gap-2 ${row.strong ? 'border-t border-slate-200 pt-1 font-bold' : ''}`}>
                <dt>{row.label}</dt>
                <dd
                  className="tabular-nums"
                  dir={row.key === 'expected' && expectedHidden ? undefined : 'ltr'}
                  data-testid={`zr-${row.key}`}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
          <p data-testid="zr-over-short-label" className="pt-1 text-[11px] font-semibold text-slate-600">
            {overShortLabel}
          </p>
        </section>

        {report.taxByRate.length > 0 && (
          <section className={sectionClass}>
            <h3 className={labelClass}>{t('app:pos.zr.taxByRate')}</h3>
            <table className={`mt-1 w-full ${isRoll ? 'text-[9px]' : 'text-xs'}`}>
              <thead>
                <tr className="text-slate-500">
                  <th className="text-start font-semibold">{t('app:pos.zr.rate')}</th>
                  <th className="text-end font-semibold">{t('app:pos.zr.taxable')}</th>
                  <th className="text-end font-semibold">{t('app:pos.zr.tax')}</th>
                </tr>
              </thead>
              <tbody>
                {report.taxByRate.map(row => (
                  <tr key={row.rateBps}>
                    <td className="tabular-nums">{row.rateBps / 100}%</td>
                    <td className="text-end tabular-nums" dir="ltr">{money(row.netMinor)}</td>
                    <td className="text-end tabular-nums" dir="ltr" data-testid={`zr-tax-${row.rateBps}`}>{money(row.taxMinor)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.movements')}</h3>
          {report.movements.length === 0 ? (
            <p className={`mt-1 ${isRoll ? 'text-[9px]' : 'text-xs'} text-slate-500`} data-testid="zr-no-movements">
              {t('app:pos.zr.none')}
            </p>
          ) : (
            <ul className={`mt-1 space-y-1 ${isRoll ? 'text-[9px]' : 'text-xs'}`} data-testid="zr-movements">
              {report.movements.map((movement, index) => (
                <li key={`${movement.createdAt}-${index}`} className="flex justify-between gap-2">
                  <span className="min-w-0">
                    <span className={`font-semibold ${movement.type === 'pay_in' ? 'text-emerald-800' : 'text-amber-800'}`}>
                      {movement.type === 'pay_in' ? t('app:pos.paidIn') : t('app:pos.paidOut')}
                    </span>
                    <span className="text-slate-600"> — {movement.reason} ({movement.actorName})</span>
                    <span className="block text-[10px] text-slate-400">{formatTime(movement.createdAt)}</span>
                  </span>
                  <span className="shrink-0 tabular-nums" dir="ltr">
                    {movement.type === 'pay_in' ? '+' : '−'}{money(movement.amountMinor)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={sectionClass}>
          <h3 className={labelClass}>{t('app:pos.zr.approvals')}</h3>
          {report.approvals.length === 0 ? (
            <p className={`mt-1 ${isRoll ? 'text-[9px]' : 'text-xs'} text-slate-500`} data-testid="zr-no-approvals">
              {t('app:pos.zr.none')}
            </p>
          ) : (
            <ul className={`mt-1 space-y-1 ${isRoll ? 'text-[9px]' : 'text-xs'}`} data-testid="zr-approvals">
              {report.approvals.map((approval, index) => (
                <li key={`${approval.createdAt}-${index}`} className="flex justify-between gap-2">
                  <span className="min-w-0">
                    <span className="font-semibold">
                      {t(PERMISSION_LABEL_KEY[approval.permission] ?? 'app:pos.zr.approver')}
                    </span>
                    <span className="text-slate-600"> — {approval.reason}</span>
                  </span>
                  <span className="shrink-0 text-slate-700">{approval.approverName}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={`${sectionClass} ${isRoll ? 'text-[9px]' : 'text-xs'}`}>
          <h3 className={labelClass}>{t('app:pos.zr.signatures')}</h3>
          <div className="mt-3 grid grid-cols-2 gap-6">
            <div>
              <div className="h-8 border-b border-slate-400" />
              <p className="mt-1 text-slate-600">{t('app:pos.zr.cashierSignature')}</p>
              <p className="text-[10px] text-slate-500">{report.openedByName}</p>
            </div>
            <div>
              <div className="h-8 border-b border-slate-400" />
              <p className="mt-1 text-slate-600">{t('app:pos.zr.managerSignature')}</p>
              <p className="text-[10px] text-slate-500">{report.closedByName || ''}</p>
            </div>
          </div>
        </section>
      </article>
    </div>
  );
};

export default PosZReport;
