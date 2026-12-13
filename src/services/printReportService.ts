import { i18next } from '../i18n/i18n';
import { getActivePreferences } from '../i18n/preferences';
import { getBusinessTypeCopyKey } from '../businessTypes';
import {
  InventoryAuditSummary,
  PDFReportOptions,
  ShrinkageAuditItem,
  StockItem,
  StockOutLog
} from '../types/stock';

/**
 * Arabic PDF output.
 *
 * A PDF file has no complex-text layout, so Arabic text written straight into
 * a PDF stream comes out with disconnected letters in the wrong order. The
 * browser, on the other hand, shapes and orders Arabic perfectly — so for
 * Arabic the report is rendered as an HTML document and printed from there.
 * The result is a real PDF (through the browser's print pipeline) with correct
 * Arabic, correct RTL and the user's digit system.
 */
export class PrintReportService {
  private static t(key: string, values?: Record<string, unknown>): string {
    return i18next.t(`documents:${key}`, values as never) as unknown as string;
  }

  private static formatNumber(value: number, fractionDigits = 2): string {
    const preferences = getActivePreferences();
    return new Intl.NumberFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
      numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits
    }).format(value);
  }

  private static formatCurrency(value: number, currency = 'USD', fractionDigits = 2): string {
    const preferences = getActivePreferences();
    return new Intl.NumberFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
      style: 'currency',
      currency,
      numberingSystem: preferences.numerals === 'arab' ? 'arab' : 'latn',
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits
    }).format(value);
  }

  private static formatDateTime(value: string | number | Date): string {
    const preferences = getActivePreferences();
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(preferences.language === 'ar' ? 'ar' : 'en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      calendar: preferences.calendar
    }).format(date);
  }

  private static escape(value: unknown): string {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** Renders the document in an offscreen iframe and opens the print dialog. */
  private static print(html: string): void {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.position = 'fixed';
    frame.style.insetInlineEnd = '-10000px';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    document.body.appendChild(frame);

    const doc = frame.contentDocument;
    if (!doc) {
      document.body.removeChild(frame);
      return;
    }
    doc.open();
    doc.write(html);
    doc.close();

    const trigger = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
      } finally {
        window.setTimeout(() => frame.remove(), 1000);
      }
    };
    // Wait for the webfont so the Arabic glyphs are shaped with Cairo.
    if (frame.contentWindow?.document?.fonts?.ready) {
      void frame.contentWindow.document.fonts.ready.then(() => trigger());
    } else {
      window.setTimeout(trigger, 300);
    }
  }

  private static styles(direction: 'ltr' | 'rtl'): string {
    return `
      @page { size: A4; margin: 14mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: ${direction === 'rtl'
          ? "'Cairo', 'Tajawal', 'Segoe UI', sans-serif"
          : "'Plus Jakarta Sans', 'Segoe UI', sans-serif"};
        color: #0f172a;
        direction: ${direction};
        text-align: ${direction === 'rtl' ? 'right' : 'left'};
        font-size: 12px;
        line-height: 1.6;
      }
      .banner { background: #0f172a; color: #ffffff; padding: 14px 18px; border-bottom: 3px solid #d97706; }
      .banner h1 { margin: 0 0 4px; font-size: 20px; letter-spacing: 0; }
      .banner h2 { margin: 0 0 6px; font-size: 13px; font-weight: 500; color: #cbd5e1; }
      .banner .meta { font-size: 11px; color: #94a3b8; }
      .cards { display: flex; gap: 10px; margin: 14px 0; flex-wrap: wrap; }
      .card { flex: 1 1 140px; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
      .card .label { font-size: 10px; color: #64748b; text-transform: uppercase; letter-spacing: 0.04em; }
      .card .value { font-size: 18px; font-weight: 700; margin-top: 4px; }
      table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
      th { background: #0f172a; color: #fff; padding: 6px 7px; text-align: ${direction === 'rtl' ? 'right' : 'left'}; }
      td { border: 1px solid #e2e8f0; padding: 5px 7px; }
      tr:nth-child(even) td { background: #f8fafc; }
      .num { text-align: ${direction === 'rtl' ? 'left' : 'right'}; white-space: nowrap; }
      .center { text-align: center; }
      .danger { color: #dc2626; font-weight: 700; }
      .good { color: #059669; font-weight: 700; }
      .warn { color: #b45309; font-weight: 700; }
      .signatures { margin-top: 18px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 14px; background: #f8fafc; }
      .signatures h3 { margin: 0 0 8px; font-size: 12px; }
      .sign-grid { display: flex; gap: 24px; flex-wrap: wrap; margin-top: 18px; }
      .sign { flex: 1 1 220px; }
      .sign .line { border-top: 1px solid #94a3b8; margin-bottom: 4px; }
      .sign .caption { font-size: 10px; color: #64748b; }
      .stamp { border: 2px solid #d97706; color: #d97706; border-radius: 6px; padding: 8px 10px; font-weight: 700; font-size: 11px; }
      .footer { margin-top: 16px; font-size: 9.5px; color: #94a3b8; text-align: center; }
      bdi { unicode-bidi: isolate; }
    `;
  }

  /** Inventory audit & loss prevention report. */
  public static printAuditReport(
    auditItems: ShrinkageAuditItem[],
    summary: InventoryAuditSummary,
    options: PDFReportOptions
  ): void {
    const direction = 'rtl';
    const t = (key: string, values?: Record<string, unknown>) => this.t(key, values);
    const generatedDate = this.formatDateTime(new Date());

    const cards = [
      {
        label: t('pdf.audit.metric.itemsAudited'),
        value: this.formatNumber(summary.totalItemsAudited, 0),
        tone: ''
      },
      {
        label: t('pdf.audit.metric.accuracyRate'),
        value: `${this.formatNumber(summary.inventoryAccuracyRate, 1)}%`,
        tone: summary.inventoryAccuracyRate >= 95 ? 'good' : 'danger'
      },
      {
        label: t('pdf.audit.metric.shrinkageLoss'),
        value: `-${this.formatCurrency(summary.totalShrinkageLoss, options.currency)}`,
        tone: 'danger'
      },
      {
        label: t('pdf.audit.metric.discrepancies'),
        value: t('pdf.audit.metric.itemsValue', { count: summary.flaggedItemsCount }),
        tone: summary.flaggedItemsCount > 0 ? 'warn' : 'good'
      }
    ];

    const rows = auditItems
      .map(item => {
        const variance =
          item.varianceUnits === 0
            ? '0'
            : `${item.varianceUnits > 0 ? '+' : ''}${this.formatNumber(item.varianceUnits, 0)}`;
        const impact =
          item.varianceUnits < 0
            ? `-${this.formatCurrency(item.dollarImpact, options.currency)}`
            : item.varianceUnits > 0
              ? `+${this.formatCurrency(item.dollarImpact, options.currency)}`
              : this.formatCurrency(0, options.currency);
        const severityTone = item.varianceUnits < 0 ? 'danger' : item.varianceUnits > 0 ? 'good' : '';
        return `<tr>
          <td><bdi>${this.escape(item.itemName)}</bdi></td>
          <td>${this.escape(item.category)}</td>
          <td class="num">${this.escape(this.formatNumber(item.expectedStock, 2))} ${this.escape(item.unit)}</td>
          <td class="num">${this.escape(this.formatNumber(item.currentStock, 2))} ${this.escape(item.unit)}</td>
          <td class="num ${severityTone}">${variance}</td>
          <td class="num">${this.escape(this.formatCurrency(item.unitCost, options.currency))}</td>
          <td class="num ${severityTone}">${impact}</td>
          <td class="center">${this.escape(t(`enums:severity.${item.severity}`))}</td>
          <td class="center ${item.suspectedTheft ? 'danger' : ''}">${this.escape(
            item.suspectedTheft ? t('pdf.audit.flaggedYes') : t('excel.value.no')
          )}</td>
        </tr>`;
      })
      .join('');

    const html = `<!doctype html>
<html lang="ar" dir="${direction}">
<head>
  <meta charset="utf-8" />
  <title>${this.escape(t('pdf.audit.title', { branch: options.branchName || t('pdf.audit.centralBranch') }))}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;700&display=swap" rel="stylesheet" />
  <style>${this.styles(direction)}</style>
</head>
<body>
  <div class="banner">
    <h1><bdi>${this.escape(options.cafeName)}</bdi></h1>
    <h2>${this.escape(t('pdf.audit.title', { branch: options.branchName || t('pdf.audit.centralBranch') }))}</h2>
    <div class="meta">${this.escape(
      t('pdf.audit.docRef', { ref: Date.now().toString().slice(-6), date: generatedDate })
    )}</div>
    ${options.taxRegistrationNumber
      ? `<div class="meta">${this.escape(t('pdf.audit.taxRegNo', { value: options.taxRegistrationNumber }))}</div>`
      : ''}
  </div>

  <div class="cards">
    ${cards
      .map(
        card =>
          `<div class="card"><div class="label">${this.escape(card.label)}</div><div class="value ${card.tone}">${this.escape(card.value)}</div></div>`
      )
      .join('')}
  </div>

  <table>
    <thead>
      <tr>
        <th>${this.escape(t('pdf.audit.column.itemName'))}</th>
        <th>${this.escape(t('pdf.audit.column.category'))}</th>
        <th>${this.escape(t('pdf.audit.column.expected'))}</th>
        <th>${this.escape(t('pdf.audit.column.physical'))}</th>
        <th>${this.escape(t('pdf.audit.column.variance'))}</th>
        <th>${this.escape(t('pdf.audit.column.unitCost'))}</th>
        <th>${this.escape(t('pdf.audit.column.dollarImpact'))}</th>
        <th>${this.escape(t('pdf.audit.column.severity'))}</th>
        <th>${this.escape(t('pdf.audit.column.theftAlert'))}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="signatures">
    <h3>${this.escape(t('pdf.shift.signature.title'))}</h3>
    <p>${this.escape(t('pdf.shift.signature.statement'))}</p>
    <div class="sign-grid">
      <div class="sign">
        <div class="line"></div>
        <div class="caption">${this.escape(t('pdf.shift.signature.manager', { name: options.auditorName }))}</div>
      </div>
      <div class="sign">
        <div class="line"></div>
        <div class="caption">${this.escape(t('pdf.shift.signature.supervisor'))}</div>
      </div>
      <div class="sign">
        <div class="stamp">
          ${this.escape(t('pdf.shift.stamp.audited'))}<br />
          <span style="font-weight:400;font-size:9px">${this.escape(t('pdf.shift.stamp.engine'))}</span><br />
          <span style="font-weight:400;font-size:9px">${this.escape(
            t('pdf.shift.stamp.date', { date: new Date().toISOString().slice(0, 10) })
          )}</span>
        </div>
      </div>
    </div>
  </div>

  <div class="footer">${this.escape(t('pdf.audit.footer', { page: 1, total: 1 }))}</div>
</body>
</html>`;

    this.print(html);
  }

  /** Shift replenishment & usage log. */
  public static printShiftReport(
    logs: StockOutLog[],
    items: StockItem[],
    options: PDFReportOptions
  ): void {
    const direction = 'rtl';
    const t = (key: string, values?: Record<string, unknown>) => this.t(key, values);
    const businessText = (key: string) => i18next.t(getBusinessTypeCopyKey(options.businessType, key)) as string;
    const generatedDate = this.formatDateTime(new Date());
    const uniqueStaff = new Set(logs.map(log => log.takenBy)).size;
    const totalQty = logs.reduce((sum, log) => sum + log.qtyTaken, 0);

    const rows = logs
      .map(log => {
        const match = items.find(item => item.name === log.itemName);
        const estCost = match?.unitCost ? this.formatCurrency(match.unitCost * log.qtyTaken, options.currency) : '—';
        return `<tr>
          <td>${this.escape(this.formatDateTime(log.timestamp))}</td>
          <td><bdi>${this.escape(log.itemName)}</bdi></td>
          <td>${this.escape(log.category)}</td>
          <td><bdi>${this.escape(log.takenBy)}</bdi></td>
          <td class="num warn">-${this.escape(this.formatNumber(log.qtyTaken, 0))}</td>
          <td class="num">${this.escape(this.formatNumber(log.remainingAfter, 0))}</td>
          <td class="num">${this.escape(estCost)}</td>
        </tr>`;
      })
      .join('');

    const html = `<!doctype html>
<html lang="ar" dir="${direction}">
<head>
  <meta charset="utf-8" />
  <title>${this.escape(t('pdf.shift.title'))}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;700&display=swap" rel="stylesheet" />
  <style>${this.styles(direction)}</style>
</head>
<body>
  <div class="banner">
    <h1><bdi>${this.escape(options.cafeName)}</bdi></h1>
    <h2>${this.escape(t('pdf.shift.title'))}</h2>
    <div class="meta">${this.escape(
      t('pdf.shift.auditorLine', { name: options.auditorName, role: options.auditorRole, date: generatedDate })
    )}</div>
    ${options.taxRegistrationNumber
      ? `<div class="meta">${this.escape(t('pdf.shift.taxId', { value: options.taxRegistrationNumber }))}</div>`
      : ''}
  </div>

  <div class="cards">
    <div class="card"><div class="label">${this.escape(t('pdf.shift.metric.totalReplenishments'))}</div><div class="value">${this.escape(
      t('pdf.shift.metric.totalEvents', { count: logs.length })
    )}</div></div>
    <div class="card"><div class="label">${this.escape(businessText('pdf.history.unitsRemoved'))}</div><div class="value warn">${this.escape(
      this.formatNumber(totalQty, 0)
    )}</div></div>
    <div class="card"><div class="label">${this.escape(t('pdf.shift.metric.activeStaff'))}</div><div class="value good">${this.escape(
      t('pdf.shift.metric.activeStaffValue', { count: uniqueStaff })
    )}</div></div>
  </div>

  <table>
    <thead>
      <tr>
        <th>${this.escape(t('pdf.shift.column.timestamp'))}</th>
        <th>${this.escape(t('pdf.shift.column.productName'))}</th>
        <th>${this.escape(t('pdf.shift.column.category'))}</th>
        <th>${this.escape(businessText('pdf.history.staffColumn'))}</th>
        <th>${this.escape(t('pdf.shift.column.qtyTaken'))}</th>
        <th>${this.escape(t('pdf.shift.column.shelfBalance'))}</th>
        <th>${this.escape(t('pdf.shift.column.estValue'))}</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="signatures">
    <h3>${this.escape(t('pdf.shift.signature.title'))}</h3>
    <p>${this.escape(t('pdf.shift.signature.statement'))}</p>
    <div class="sign-grid">
      <div class="sign">
        <div class="line"></div>
        <div class="caption">${this.escape(t('pdf.shift.signature.manager', { name: options.auditorName }))}</div>
      </div>
      <div class="sign">
        <div class="line"></div>
        <div class="caption">${this.escape(t('pdf.shift.signature.supervisor'))}</div>
      </div>
      <div class="sign">
        <div class="stamp">
          ${this.escape(t('pdf.shift.stamp.audited'))}<br />
          <span style="font-weight:400;font-size:9px">${this.escape(t('pdf.shift.stamp.engine'))}</span><br />
          <span style="font-weight:400;font-size:9px">${this.escape(
            t('pdf.shift.stamp.date', { date: new Date().toISOString().slice(0, 10) })
          )}</span>
        </div>
      </div>
    </div>
  </div>

  <div class="footer">${this.escape(t('pdf.shift.footer', { page: 1, total: 1 }))}</div>
</body>
</html>`;

    this.print(html);
  }
}
