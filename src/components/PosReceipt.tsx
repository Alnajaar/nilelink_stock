import React, { useMemo } from 'react';
import { Download, Printer } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { useI18n } from '../i18n/I18nProvider';
import { printDocument } from '../services/printTarget';
import type { ReceiptPaper, ReceiptRefund, ReceiptSnapshot } from '../types/pos';
import { isSafeItemImageUrl } from '../../shared/itemImage';

export const RECEIPT_PAPERS: ReceiptPaper[] = ['58mm', '80mm', 'a4'];

const PAPER_WIDTH: Record<ReceiptPaper, string> = {
  '58mm': '58mm',
  '80mm': '80mm',
  a4: '210mm'
};

const PAPER_PAGE: Record<ReceiptPaper, string> = {
  '58mm': '58mm auto',
  '80mm': '80mm auto',
  a4: 'A4'
};

const PAPER_MM: Record<ReceiptPaper, number> = { '58mm': 58, '80mm': 80, a4: 210 };

export function receiptPaperLabel(paper: ReceiptPaper): string {
  return paper === 'a4' ? 'A4' : `${PAPER_MM[paper]} mm`;
}

export interface PosReceiptProps {
  receipt: ReceiptSnapshot;
  refund: ReceiptRefund | null;
  /** Paper in use: the device override when set, otherwise the store setting. */
  paper: ReceiptPaper;
  /** Paper configured for the store, shown on the "store default" option. */
  storePaper?: ReceiptPaper;
  /** True when this till overrides the store paper. */
  paperOverride?: boolean;
  branchName: string;
  cashierName: string;
  businessName?: string;
  businessAddress?: string;
  businessPhone?: string;
  businessEmail?: string;
  businessLogoUrl?: string;
  /** Tenant tax number; the tax invoice heading only appears when it is set. */
  taxNumber?: string;
  footer?: string;
  onPaperChange?: (paper: ReceiptPaper) => void;
  onUseStoreDefault?: () => void;
}

/**
 * Printable receipt. Only `.pos-receipt` is visible when printing, and the
 * @page rule below follows the selected paper roll (58 mm, 80 mm or A4).
 */
export const PosReceipt: React.FC<PosReceiptProps> = ({
  receipt,
  refund,
  paper,
  storePaper = '80mm',
  paperOverride = false,
  branchName,
  cashierName,
  businessName = branchName,
  businessAddress = '',
  businessPhone = '',
  businessEmail = '',
  businessLogoUrl = '',
  taxNumber,
  footer,
  onPaperChange,
  onUseStoreDefault
}) => {
  const { t, language, formatCurrencyMinor, formatDateTime } = useI18n();
  const money = (minor: number) => formatCurrencyMinor(minor, receipt.currency ?? 'USD');

  const taxByRate = useMemo(() => {
    const buckets = new Map<number, number>();
    for (const line of receipt.lines) {
      buckets.set(line.taxRateBps, (buckets.get(line.taxRateBps) ?? 0) + line.taxMinor);
    }
    return Array.from(buckets.entries())
      .filter(([, amount]) => amount > 0)
      .sort((left, right) => left[0] - right[0]);
  }, [receipt.lines]);

  const width = PAPER_WIDTH[paper];
  const isRoll = paper !== 'a4';

  const downloadPdf = async (): Promise<void> => {
    const { jsPDF } = await import('jspdf');
    const autoTable = (await import('jspdf-autotable')).default;
    const doc = new jsPDF({
      unit: 'mm',
      format: paper === 'a4' ? 'a4' : [PAPER_MM[paper], 297],
      orientation: 'portrait'
    });
    const margin = isRoll ? 4 : 12;
    let cursor = margin + 4;
    if (businessLogoUrl.startsWith('data:image/jpeg;base64,') && isSafeItemImageUrl(businessLogoUrl)) {
      doc.addImage(businessLogoUrl, 'JPEG', margin, cursor - 3, 10, 10);
      cursor += 9;
    }
    doc.setFontSize(isRoll ? 9 : 14);
    doc.text(businessName, margin, cursor);
    cursor += 5;
    doc.setFontSize(isRoll ? 6 : 9);
    for (const detail of [businessAddress, businessPhone, businessEmail].filter(Boolean)) {
      const lines = doc.splitTextToSize(detail, PAPER_MM[paper] - margin * 2);
      doc.text(lines, margin, cursor);
      cursor += lines.length * 3.5;
    }
    doc.text(`Receipt ${receipt.saleId}`, margin, cursor);
    cursor += 4;
    doc.text(`${formatDateTime(receipt.createdAt)}  |  ${cashierName}`, margin, cursor);

    autoTable(doc, {
      startY: cursor + 3,
      head: [['Item', 'Qty', 'Total']],
      body: receipt.lines.map(line => [
        line.name,
        String(line.quantityMilli / 1000),
        money(line.totalMinor)
      ]),
      styles: { fontSize: isRoll ? 6 : 9, cellPadding: 1 },
      headStyles: { fontSize: isRoll ? 6 : 9 },
      margin: { left: margin, right: margin }
    });

    const table = doc as unknown as { lastAutoTable?: { finalY?: number } };
    let y = (table.lastAutoTable?.finalY ?? cursor + 10) + 4;
    doc.setFontSize(isRoll ? 6 : 9);
    doc.text(`Subtotal: ${money(receipt.subtotalMinor)}`, margin, y); y += 4;
    if (receipt.discountMinor > 0) {
      doc.text(`Discount: -${money(receipt.discountMinor)}`, margin, y); y += 4;
    }
    doc.text(`Tax: ${money(receipt.taxMinor)}`, margin, y); y += 4;
    doc.setFontSize(isRoll ? 8 : 11);
    doc.text(`Total: ${money(receipt.totalMinor)}`, margin, y); y += 5;
    doc.setFontSize(isRoll ? 6 : 9);
    for (const payment of receipt.payments) {
      doc.text(`${payment.method}: ${money(payment.amountMinor)}`, margin, y); y += 4;
    }
    if (receipt.changeMinor > 0) {
      doc.text(`Change: ${money(receipt.changeMinor)}`, margin, y); y += 4;
    }
    if (refund) {
      doc.setTextColor(180, 30, 30);
      doc.text(`REFUNDED: -${money(refund.amountMinor)}`, margin, y);
      doc.setTextColor(0, 0, 0);
    }
    if (taxNumber) {
      y += 4;
      doc.text(`Tax number: ${taxNumber}`, margin, y);
    }
    if (footer?.trim()) {
      y += 4;
      const footerLines = doc.splitTextToSize(footer.trim(), PAPER_MM[paper] - margin * 2);
      doc.text(footerLines, margin, y);
    }
    doc.save(`receipt-${receipt.saleId.slice(0, 8)}-${paper}.pdf`);
  };

  return (
    <section
      data-testid="pos-receipt"
      aria-label={t('app:pos.receiptPreview')}
      aria-live="polite"
      className="pos-receipt mt-4 rounded-xl border border-emerald-200 bg-white p-3 text-slate-800"
      style={{ width: `min(100%, ${width})` }}
      dir={language === 'ar' ? 'rtl' : 'ltr'}
    >
      <style>{`
        @media print {
          /* The receipt owns the page unless the Z-report declared itself. */
          html:not([data-print-target="zreport"]) body * { visibility: hidden !important; }
          html:not([data-print-target="zreport"]) .pos-receipt,
          html:not([data-print-target="zreport"]) .pos-receipt * { visibility: visible !important; }
          html:not([data-print-target="zreport"]) .pos-receipt {
            position: fixed !important;
            inset-block-start: 0;
            inset-inline-start: 0;
            width: ${paper === 'a4' ? '204mm' : width} !important;
            max-width: none !important;
            border: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            padding: 0 !important;
            background: #fff !important;
            page: receiptpage;
          }
          .pos-receipt-actions { display: none !important; }
          @page receiptpage { size: ${PAPER_PAGE[paper]}; margin: 3mm; }
        }
      `}</style>

      <div className="pos-receipt-actions mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-900">
          {t('app:pos.receiptPreview')}
        </h3>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
          {onPaperChange && (
            <select
              aria-label={t('app:pos.devicePaperOverride')}
              title={t('app:pos.devicePaperHint')}
              data-testid="receipt-paper"
              value={paperOverride ? paper : 'store'}
              onChange={event => {
                if (event.target.value === 'store') onUseStoreDefault?.();
                else onPaperChange(event.target.value as ReceiptPaper);
              }}
              className="h-11 min-w-0 basis-full rounded-lg border border-slate-300 px-2 text-[11px]"
            >
              <option value="store">{t('app:pos.useStorePaper', { paper: receiptPaperLabel(storePaper) })}</option>
              {RECEIPT_PAPERS.map(option => (
                <option key={option} value={option}>{receiptPaperLabel(option)}</option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => printDocument('receipt')}
            data-testid="print-receipt"
            className="inline-flex h-11 min-w-11 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 px-2 text-[11px] font-semibold"
            title={t('app:pos.print')}
            aria-label={t('app:pos.print')}
          >
            <Printer className="h-3 w-3" />
            <span>{t('app:pos.print')}</span>
          </button>
          <button
            type="button"
            onClick={() => void downloadPdf()}
            data-testid="download-receipt-pdf"
            className="inline-flex h-11 min-w-11 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 px-2 text-[11px] font-semibold"
            title={t('app:pos.downloadPdf')}
            aria-label={t('app:pos.downloadPdf')}
          >
            <Download className="h-3 w-3" />
            <span>{t('app:pos.downloadPdf')}</span>
          </button>
        </div>
      </div>

      <header className="border-b border-dashed border-slate-300 pb-2 text-center">
        {businessLogoUrl && isSafeItemImageUrl(businessLogoUrl)
          ? <img data-testid="receipt-business-logo" src={businessLogoUrl} alt="" width={56} height={40} className="mx-auto max-h-10 max-w-14 object-contain" />
          : <img src="/icon.svg" alt="" width={24} height={24} className="mx-auto" />}
        <p data-testid="receipt-business-name" className="mt-1 text-sm font-bold">{businessName}</p>
        {businessAddress && <p data-testid="receipt-business-address" className="text-[10px] text-slate-600">{businessAddress}</p>}
        {businessPhone && <p data-testid="receipt-business-phone" className="text-[10px] text-slate-600" dir="ltr">{businessPhone}</p>}
        {businessEmail && <p data-testid="receipt-business-email" className="break-all text-[10px] text-slate-600">{businessEmail}</p>}
        <p className="text-[10px] text-slate-600">{branchName}</p>
        {taxNumber ? (
          <>
            <p data-testid="receipt-tax-invoice" className="text-[10px] uppercase tracking-wide text-slate-500">
              {t('app:pos.taxInvoice')}
            </p>
            <p data-testid="receipt-tax-number" className="text-[10px] text-slate-500" dir="ltr">
              {t('app:pos.taxNumber')}: {taxNumber}
            </p>
          </>
        ) : null}
        <p className="mt-1 break-all font-mono text-[9px] text-slate-600" data-testid="receipt-number">
          {receipt.saleId}
        </p>
        <p className="text-[10px] text-slate-500">{formatDateTime(receipt.createdAt)}</p>
        <p className="text-[10px] text-slate-500">{t('app:pos.cashier')}: {cashierName}</p>
      </header>

      <ul className="mt-2 space-y-1 text-[11px]">
        {receipt.lines.map((line, index) => (
          <li key={`${receipt.saleId}-${index}`} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">
              {String(line.quantityMilli / 1000)} × {line.name}
            </span>
            <span className="shrink-0 tabular-nums" dir="ltr">{money(line.totalMinor)}</span>
          </li>
        ))}
      </ul>

      <dl className="mt-2 space-y-1 border-t border-dashed border-slate-300 pt-2 text-[11px]">
        <div className="flex justify-between">
          <dt>{t('app:pos.subtotal')}</dt>
          <dd className="tabular-nums" dir="ltr">{money(receipt.subtotalMinor)}</dd>
        </div>
        {receipt.discountMinor > 0 && (
          <div className="flex justify-between font-semibold text-emerald-800">
            <dt>{t('app:pos.cartDiscount')}</dt>
            <dd className="tabular-nums" dir="ltr" data-testid="receipt-discount">
              -{money(receipt.discountMinor)}
            </dd>
          </div>
        )}
        {receipt.discount && (
          <p className="text-[9px] leading-tight text-slate-500">
            {t('app:pos.discountReasonLine', { reason: receipt.discount.reason })}
          </p>
        )}
        <div className="flex justify-between">
          <dt>{t('app:pos.tax')}</dt>
          <dd className="tabular-nums" dir="ltr">{money(receipt.taxMinor)}</dd>
        </div>
        {taxByRate.length > 1 && (
          <div className="rounded bg-slate-50 px-1 py-0.5 text-[9px] text-slate-600">
            <p className="font-semibold">{t('app:pos.taxBreakdown')}</p>
            {taxByRate.map(([rate, amount]) => (
              <p key={rate} className="flex justify-between">
                <span>{rate / 100}%</span>
                <span dir="ltr">{money(amount)}</span>
              </p>
            ))}
          </div>
        )}
        <div className="flex justify-between border-t border-slate-300 pt-1 text-sm font-bold">
          <dt>{t('app:pos.total')}</dt>
          <dd className="tabular-nums" dir="ltr" data-testid="receipt-total">{money(receipt.totalMinor)}</dd>
        </div>
      </dl>

      <ul className="mt-2 space-y-1 border-t border-dashed border-slate-300 pt-2 text-[10px] text-slate-600">
        {receipt.payments.map((payment, index) => (
          <li key={`${receipt.saleId}-payment-${index}`} className="flex justify-between">
            <span>{payment.method}</span>
            <span className="tabular-nums" dir="ltr">{money(payment.amountMinor)}</span>
          </li>
        ))}
      </ul>

      {receipt.changeMinor > 0 && (
        <p className="mt-2 flex justify-between rounded bg-slate-100 px-2 py-1 text-[11px] font-semibold" data-testid="change-due">
          <span>{t('app:pos.changeDue')}</span>
          <span className="tabular-nums" dir="ltr">{money(receipt.changeMinor)}</span>
        </p>
      )}

      {receipt.voidedLines.length > 0 && (
        <p className="mt-1 text-[9px] text-slate-500">
          {t('app:pos.voidedCount', { count: receipt.voidedLines.length })}
        </p>
      )}

      {refund && (
        <div
          data-testid="refund-marker"
          className="mt-2 border-y border-dashed border-red-300 py-1 text-[10px] text-red-700"
        >
          <p className="flex justify-between font-bold">
            <span>{t('app:pos.refundMarker')}</span>
            <span className="tabular-nums" dir="ltr">-{money(refund.amountMinor)}</span>
          </p>
          <p>{t('app:pos.refundTaxLine', { amount: money(refund.taxMinor) })}</p>
          <p className="break-all font-mono text-[8px]">{refund.id}</p>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-dashed border-slate-300 pt-2">
        <p data-testid="receipt-footer" className="max-w-[70%] text-[9px] leading-tight text-slate-500">
          {footer && footer.trim() ? footer : t('app:pos.receiptFooter')}
        </p>
        <QRCodeSVG
          value={new URL(`/?receipt=${encodeURIComponent(receipt.saleId)}`, window.location.origin).toString()}
          size={paper === '58mm' ? 44 : 56}
          level="M"
          aria-label={t('app:pos.scanReceiptToViewItems')}
          data-testid="receipt-qr"
        />
      </div>
    </section>
  );
};

export default PosReceipt;
