import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ShrinkageAuditItem,
  InventoryAuditSummary,
  StockOutLog,
  StockItem,
  PDFReportOptions
} from '../types/stock';
import { i18next } from '../i18n/i18n';
import { getActivePreferences } from '../i18n/preferences';
import { PrintReportService } from './printReportService';
import { getBusinessTypeCopyKey } from '../businessTypes';
import type { PosSalesHistoryExport, PosSalesHistoryRow } from '../types/pos';

function t(key: string, values?: Record<string, unknown>): string {
  return i18next.t(`documents:${key}`, values as never) as unknown as string;
}

function isArabic(): boolean {
  return getActivePreferences().language === 'ar';
}

function formatNumber(value: number, fractionDigits = 2): string {
  const preferences = getActivePreferences();
  return new Intl.NumberFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
    numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(value);
}

function formatCurrency(value: number, currency = 'USD', fractionDigits = 2): string {
  const preferences = getActivePreferences();
  return new Intl.NumberFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
    style: 'currency',
    currency,
    numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn',
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(value);
}

function formatDateTime(value: string | number | Date): string {
  const preferences = getActivePreferences();
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    calendar: preferences.calendar
  }).format(date);
}

export class PDFReportService {
  /**
   * Supermarket POS sales history. All rows come from the server-gated export
   * endpoint, so a cashier payload can never be inflated in the browser.
   */
  public static generatePosSalesHistoryPDF(
    exportData: PosSalesHistoryExport,
    storeName: string,
    labels: {
      title: string; generated: string; receiptNo: string; date: string;
      customer: string; cashier: string; register: string; payment: string;
      total: string; status: string; sale: string; refunded: string; voided: string;
    }
  ): void {
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 30, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(15);
    doc.text(labels.title, 12, 13);
    doc.setFontSize(9);
    doc.text(storeName, 12, 20);
    doc.text(`${labels.generated}: ${formatDateTime(exportData.generatedAt)}`, 12, 26);
    doc.setTextColor(15, 23, 42);
    autoTable(doc, {
      startY: 36,
      head: [[
        labels.receiptNo, labels.date, labels.customer, labels.cashier,
        labels.register, labels.payment, labels.total, labels.status
      ]],
      body: exportData.rows.map((row: PosSalesHistoryRow) => [
        row.receiptNo,
        formatDateTime(row.createdAt),
        row.customer || '',
        row.cashierName || row.cashierId,
        row.registerName || row.registerId,
        (row.paymentMethods || '').split(',').join(', '),
        formatCurrency(Number(row.totalMinor) / 100, row.currency),
        row.voided ? labels.voided : row.refundedMinor > 0 ? labels.refunded : labels.sale
      ]),
      styles: { fontSize: 8, cellPadding: 1.5 },
      headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
      margin: { left: 10, right: 10 }
    });
    doc.save(`sales-history-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  /**
   * Generates a formatted branded PDF for Inventory Audit & Loss Prevention
   */
  public static generateAuditPDF(
    auditItems: ShrinkageAuditItem[],
    summary: InventoryAuditSummary,
    options: PDFReportOptions
  ): void {
    // Arabic needs the browser's text shaping, so it is printed from HTML.
    if (isArabic()) {
      PrintReportService.printAuditReport(auditItems, summary, options);
      return;
    }

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const generatedDate = formatDateTime(new Date());

    // 1. BRANDED HEADER BANNER
    doc.setFillColor(15, 23, 42); // slate-900
    doc.rect(0, 0, pageWidth, 38, 'F');

    // Accent line
    doc.setFillColor(217, 119, 6); // amber-600
    doc.rect(0, 38, pageWidth, 2.5, 'F');

    // Company Name & Subtitle
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(255, 255, 255);
    doc.text(options.cafeName.toUpperCase(), 14, 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225); // slate-300
    doc.text(
      t('pdf.audit.title', { branch: options.branchName || t('pdf.audit.centralBranch') }),
      14,
      23
    );

    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184); // slate-400
    doc.text(
      t('pdf.audit.docRef', { ref: Date.now().toString().slice(-6), date: generatedDate }),
      14,
      30
    );

    if (options.taxRegistrationNumber) {
      doc.text(t('pdf.audit.taxRegNo', { value: options.taxRegistrationNumber }), pageWidth - 14, 30, {
        align: 'right'
      });
    }

    // 2. EXECUTIVE KPI SUMMARY CARDS
    let yPos = 48;
    const cardWidth = (pageWidth - 28 - 9) / 4;
    const cardHeight = 18;

    // Card 1: Total Audited
    this.drawMetricCard(
      doc,
      14,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.audit.metric.itemsAudited'),
      formatNumber(summary.totalItemsAudited, 0),
      [15, 23, 42]
    );

    // Card 2: Accuracy Rate
    const accColor = summary.inventoryAccuracyRate >= 95 ? [16, 185, 129] : [239, 68, 68];
    this.drawMetricCard(
      doc,
      14 + cardWidth + 3,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.audit.metric.accuracyRate'),
      `${formatNumber(summary.inventoryAccuracyRate, 1)}%`,
      accColor
    );

    // Card 3: Potential Shrinkage
    this.drawMetricCard(
      doc,
      14 + (cardWidth + 3) * 2,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.audit.metric.shrinkageLoss'),
      `-${formatCurrency(summary.totalShrinkageLoss, options.currency)}`,
      [220, 38, 38]
    );

    // Card 4: Discrepancies
    this.drawMetricCard(
      doc,
      14 + (cardWidth + 3) * 3,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.audit.metric.discrepancies'),
      t('pdf.audit.metric.itemsValue', { count: summary.flaggedItemsCount }),
      summary.flaggedItemsCount > 0 ? [217, 119, 6] : [16, 185, 129]
    );

    yPos += cardHeight + 8;

    // 3. AUDIT ITEMS TABLE
    const tableBody = auditItems.map(item => [
      item.itemName,
      item.category,
      `${formatNumber(item.expectedStock)} ${item.unit}`,
      `${formatNumber(item.currentStock)} ${item.unit}`,
      item.varianceUnits === 0 ? '0' : `${item.varianceUnits > 0 ? '+' : ''}${formatNumber(item.varianceUnits, 0)}`,
      formatCurrency(item.unitCost, options.currency),
      item.varianceUnits < 0
        ? `-${formatCurrency(item.dollarImpact, options.currency)}`
        : item.varianceUnits > 0
          ? `+${formatCurrency(item.dollarImpact, options.currency)}`
          : formatCurrency(0, options.currency),
      t(`enums:severity.${item.severity}`).toUpperCase(),
      item.suspectedTheft ? t('pdf.audit.flaggedYes') : t('excel.value.no')
    ]);

    autoTable(doc, {
      startY: yPos,
      head: [
        [
          t('pdf.audit.column.itemName'),
          t('pdf.audit.column.category'),
          t('pdf.audit.column.expected'),
          t('pdf.audit.column.physical'),
          t('pdf.audit.column.variance'),
          t('pdf.audit.column.unitCost'),
          t('pdf.audit.column.dollarImpact'),
          t('pdf.audit.column.severity'),
          t('pdf.audit.column.theftAlert')
        ]
      ],
      body: tableBody,
      theme: 'grid',
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center'
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [51, 65, 85]
      },
      columnStyles: {
        0: { fontStyle: 'bold', halign: 'left' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right' },
        6: { halign: 'right', fontStyle: 'bold' },
        7: { halign: 'center' },
        8: { halign: 'center' }
      },
      didParseCell: data => {
        if (data.section === 'body' && data.column.index === 6) {
          const text = String(data.cell.raw);
          if (text.startsWith('-')) {
            data.cell.styles.textColor = [220, 38, 38];
          } else if (text.startsWith('+')) {
            data.cell.styles.textColor = [16, 185, 129];
          }
        }
        if (data.section === 'body' && data.column.index === 8) {
          if (String(data.cell.raw).includes(t('pdf.audit.flaggedYes'))) {
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
      margin: { left: 14, right: 14 }
    });

    // 4. SIGNATURE AND CERTIFICATION BLOCK
    const finalY = (doc as any).lastAutoTable.finalY || yPos + 60;
    const signY = Math.min(finalY + 14, 250);

    // If near bottom of page, add page
    if (finalY > 245) {
      doc.addPage();
      this.drawSignatures(doc, 30, options);
    } else {
      this.drawSignatures(doc, signY, options);
    }

    // 5. FOOTER
    const pageCount = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(
        t('pdf.audit.footer', { page: i, total: pageCount }),
        pageWidth / 2,
        290,
        { align: 'center' }
      );
    }

    doc.save(`${options.cafeName.replace(/\s+/g, '_')}_Audit_Report_${Date.now()}.pdf`);
  }

  /**
   * Generates a formatted branded PDF for History & Payroll Shift Replenishment
   */
  public static generateHistoryPDF(
    logs: StockOutLog[],
    items: StockItem[],
    options: PDFReportOptions
  ): void {
    if (isArabic()) {
      PrintReportService.printShiftReport(logs, items, options);
      return;
    }

    const doc = new jsPDF('p', 'mm', 'a4');
    const pageWidth = doc.internal.pageSize.getWidth();
    const generatedDate = formatDateTime(new Date());
    const businessText = (key: string) => i18next.t(getBusinessTypeCopyKey(options.businessType, key)) as string;

    // 1. BRANDED HEADER
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 38, 'F');
    doc.setFillColor(217, 119, 6);
    doc.rect(0, 38, pageWidth, 2.5, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.setTextColor(255, 255, 255);
    doc.text(options.cafeName.toUpperCase(), 14, 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    doc.text(t('pdf.shift.title'), 14, 23);

    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      t('pdf.shift.auditorLine', { name: options.auditorName, role: options.auditorRole, date: generatedDate }),
      14,
      30
    );

    if (options.taxRegistrationNumber) {
      doc.text(t('pdf.shift.taxId', { value: options.taxRegistrationNumber }), pageWidth - 14, 30, { align: 'right' });
    }

    // 2. METRIC CARDS
    const totalTransactions = logs.length;
    const totalQty = logs.reduce((sum, l) => sum + l.qtyTaken, 0);
    const uniqueStaff = Array.from(new Set(logs.map(l => l.takenBy))).length;

    let yPos = 48;
    const cardWidth = (pageWidth - 28 - 6) / 3;
    const cardHeight = 18;

    this.drawMetricCard(
      doc,
      14,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.shift.metric.totalReplenishments'),
      t('pdf.shift.metric.totalEvents', { count: totalTransactions }),
      [15, 23, 42]
    );

    this.drawMetricCard(
      doc,
      14 + cardWidth + 3,
      yPos,
      cardWidth,
      cardHeight,
      businessText('pdf.history.unitsRemoved'),
      t('pdf.shift.metric.unitsValue', { count: totalQty }),
      [217, 119, 6]
    );

    this.drawMetricCard(
      doc,
      14 + (cardWidth + 3) * 2,
      yPos,
      cardWidth,
      cardHeight,
      t('pdf.shift.metric.activeStaff'),
      t('pdf.shift.metric.activeStaffValue', { count: uniqueStaff }),
      [16, 185, 129]
    );

    yPos += cardHeight + 8;

    // 3. TABLE BODY
    const tableBody = logs.map(l => {
      const match = items.find(i => i.name === l.itemName);
      const estCost = match?.unitCost ? formatCurrency(match.unitCost * l.qtyTaken, options.currency) : '—';
      return [
        formatDateTime(l.timestamp),
        l.itemName,
        l.category,
        l.takenBy,
        `-${formatNumber(l.qtyTaken, 0)}`,
        formatNumber(l.remainingAfter, 0),
        estCost
      ];
    });

    autoTable(doc, {
      startY: yPos,
      head: [
        [
          t('pdf.shift.column.timestamp'),
          t('pdf.shift.column.productName'),
          t('pdf.shift.column.category'),
          businessText('pdf.history.staffColumn'),
          t('pdf.shift.column.qtyTaken'),
          t('pdf.shift.column.shelfBalance'),
          t('pdf.shift.column.estValue')
        ]
      ],
      body: tableBody,
      theme: 'grid',
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontSize: 8,
        fontStyle: 'bold',
        halign: 'center'
      },
      bodyStyles: {
        fontSize: 7.5,
        textColor: [51, 65, 85]
      },
      columnStyles: {
        0: { halign: 'left' },
        1: { fontStyle: 'bold', halign: 'left' },
        4: { halign: 'right', fontStyle: 'bold', textColor: [180, 83, 9] },
        5: { halign: 'right' },
        6: { halign: 'right' }
      },
      margin: { left: 14, right: 14 }
    });

    // 4. SIGNATURES
    const finalY = (doc as any).lastAutoTable.finalY || yPos + 60;
    const signY = Math.min(finalY + 14, 250);

    if (finalY > 245) {
      doc.addPage();
      this.drawSignatures(doc, 30, options);
    } else {
      this.drawSignatures(doc, signY, options);
    }

    // 5. FOOTER
    const pageCount = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(148, 163, 184);
      doc.text(
        t('pdf.shift.footer', { page: i, total: pageCount }),
        pageWidth / 2,
        290,
        { align: 'center' }
      );
    }

    doc.save(`${options.cafeName.replace(/\s+/g, '_')}_Shift_History_${Date.now()}.pdf`);
  }

  private static drawMetricCard(
    doc: jsPDF,
    x: number,
    y: number,
    width: number,
    height: number,
    title: string,
    value: string,
    color: number[]
  ): void {
    doc.setFillColor(248, 250, 252); // slate-50
    doc.setDrawColor(226, 232, 240); // slate-200
    doc.roundedRect(x, y, width, height, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139); // slate-500
    doc.text(title, x + 3.5, y + 5.5);

    doc.setFontSize(10.5);
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(value, x + 3.5, y + 13.5);
  }

  private static drawSignatures(doc: jsPDF, y: number, options: PDFReportOptions): void {
    const pageWidth = doc.internal.pageSize.getWidth();

    // Box outline
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(14, y, pageWidth - 28, 30, 2, 2, 'FD');

    // Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(t('pdf.shift.signature.title'), 18, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(t('pdf.shift.signature.statement'), 18, y + 11);

    // Signature 1
    doc.setDrawColor(148, 163, 184);
    doc.line(18, y + 24, 75, y + 24);
    doc.setFontSize(7);
    doc.text(t('pdf.shift.signature.manager', { name: options.auditorName }), 18, y + 28);

    // Signature 2
    doc.line(85, y + 24, 140, y + 24);
    doc.text(t('pdf.shift.signature.supervisor'), 85, y + 28);

    // Official Stamp
    doc.setDrawColor(217, 119, 6);
    doc.roundedRect(pageWidth - 55, y + 5, 37, 20, 1.5, 1.5, 'D');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(217, 119, 6);
    doc.text(t('pdf.shift.stamp.audited'), pageWidth - 53, y + 11);
    doc.setFontSize(5.5);
    doc.text(t('pdf.shift.stamp.engine'), pageWidth - 53, y + 15);
    doc.text(t('pdf.shift.stamp.date', { date: new Date().toISOString().slice(0, 10) }), pageWidth - 53, y + 20);
  }
}
