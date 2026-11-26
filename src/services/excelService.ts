import * as XLSX from '@e965/xlsx';
import {
  StockItem,
  StockOutLog,
  StockInLog,
  WasteLog,
  StockCountRecord,
  Employee,
  Supplier,
  CafeTenant
} from '../types/stock';
import { i18next } from '../i18n/i18n';
import { getActivePreferences } from '../i18n/preferences';
import type { PosSalesHistoryExport, PosSalesHistoryRow } from '../types/pos';

/** Translates a document template key in the active language. */
function t(key: string, values?: Record<string, unknown>): string {
  return i18next.t(`documents:${key}`, values as never) as unknown as string;
}

/** The same template rendered in a fixed language, used for column matching. */
function fixedT(language: 'en' | 'ar', key: string): string {
  if (!i18next.isInitialized) return key;
  return i18next.getFixedT(language, 'documents')(key, {}) as unknown as string;
}

/**
 * Every logical column has an English and an Arabic header. The importer
 * accepts both so an Arabic export can be re-imported unchanged.
 */
const COLUMN_KEYS = {
  index: 'excel.column.index',
  itemName: 'excel.column.itemName',
  category: 'excel.column.category',
  unit: 'excel.column.unit',
  openingStock: 'excel.column.openingStock',
  totalIn: 'excel.column.totalIn',
  totalOut: 'excel.column.totalOut',
  totalWaste: 'excel.column.totalWaste',
  currentStock: 'excel.column.currentStock',
  minLevel: 'excel.column.minLevel',
  maxLevel: 'excel.column.maxLevel',
  needOrder: 'excel.column.needOrder',
  qtyToOrder: 'excel.column.qtyToOrder',
  unitCost: 'excel.column.unitCost',
  totalValue: 'excel.column.totalValue',
  barcodeSku: 'excel.column.barcodeSku',
  dateTime: 'excel.column.dateTime',
  qtyTaken: 'excel.column.qtyTaken',
  remainingStock: 'excel.column.remainingStock',
  staff: 'excel.column.staff',
  notes: 'excel.column.notes',
  qtyReceived: 'excel.column.qtyReceived',
  supplierVendor: 'excel.column.supplierVendor',
  invoicePo: 'excel.column.invoicePo',
  receivedBy: 'excel.column.receivedBy',
  qtyWasted: 'excel.column.qtyWasted',
  reasonCode: 'excel.column.reasonCode',
  loggedBy: 'excel.column.loggedBy',
  inStock: 'excel.column.inStock',
  safetyMin: 'excel.column.safetyMin',
  targetMax: 'excel.column.targetMax',
  suggestedOrderQty: 'excel.column.suggestedOrderQty',
  estUnitPrice: 'excel.column.estUnitPrice',
  estLineTotal: 'excel.column.estLineTotal',
  preferredSupplier: 'excel.column.preferredSupplier',
  whatsappPhone: 'excel.column.whatsappPhone',
  vendorName: 'excel.column.vendorName',
  contactPerson: 'excel.column.contactPerson',
  email: 'excel.column.email',
  deliverySchedule: 'excel.column.deliverySchedule',
  paymentTerms: 'excel.column.paymentTerms',
  minOrder: 'excel.column.minOrder',
  type: 'excel.column.type',
  date: 'excel.column.date',
  systemStock: 'excel.column.systemStock',
  physicalCount: 'excel.column.physicalCount',
  variance: 'excel.column.variance',
  auditedBy: 'excel.column.auditedBy'
} as const;

type ColumnKey = keyof typeof COLUMN_KEYS;

/**
 * Every logical column has an English and an Arabic header. The importer
 * accepts both so an Arabic export can be re-imported unchanged.
 *
 * The aliases are built on first use: the translation engine is not ready
 * while this module is still being evaluated.
 */
let columnAliases: Record<ColumnKey, string[]> | null = null;

function getColumnAliases(): Record<ColumnKey, string[]> {
  if (columnAliases) return columnAliases;
  columnAliases = Object.fromEntries(
    (Object.keys(COLUMN_KEYS) as ColumnKey[]).map(key => [
      key,
      [fixedT('en', COLUMN_KEYS[key]), fixedT('ar', COLUMN_KEYS[key])].filter(Boolean)
    ])
  ) as Record<ColumnKey, string[]>;
  return columnAliases;
}

function header(key: ColumnKey): string {
  return t(COLUMN_KEYS[key]);
}

/** Finds a column by its English or Arabic header. */
function findColumn(row: Record<string, unknown>, candidates: ColumnKey[]): string | undefined {
  const normalised = new Map<string, string>();
  for (const [name, value] of Object.entries(row)) {
    normalised.set(String(name).trim().toLowerCase(), String(name));
  }
  const aliases = getColumnAliases();
  for (const candidate of candidates) {
    for (const alias of aliases[candidate]) {
      const match = normalised.get(alias.trim().toLowerCase());
      if (match) return match;
    }
  }
  return undefined;
}

function numberFormat(language: string, numerals: 'latn' | 'arab'): Intl.NumberFormat {
  return new Intl.NumberFormat(language, {
    numberingSystem: numerals === 'arab' ? 'arab' : 'latn',
    maximumFractionDigits: 2
  });
}

export class ExcelService {
  /**
   * Generates a complete, multi-tab Microsoft Excel (.xlsx) workbook
   */
  public static exportCompleteWorkbook(
    cafeName: string,
    items: StockItem[],
    stockOutLogs: StockOutLog[] = [],
    stockInLogs: StockInLog[] = [],
    wasteLogs: WasteLog[] = [],
    employees: Employee[] = [],
    suppliers: Supplier[] = [],
    stockCounts: StockCountRecord[] = [],
    tenants: CafeTenant[] = []
  ): void {
    const wb = XLSX.utils.book_new();
    const preferences = getActivePreferences();
    const isRtl = preferences.language === 'ar';
    const format = numberFormat(isRtl ? 'ar' : 'en-US', preferences.numerals);

    // Excel renders the sheet right-to-left for Arabic users.
    wb.Workbook = { Views: [{ RTL: isRtl }] } as XLSX.WorkBook['Workbook'];

    // 1. MASTER STOCK SHEET
    const masterData = items.map((it, idx) => {
      const need = it.currentStock <= it.minLevel;
      const toOrder = need ? Math.max(0, it.maxLevel - it.currentStock) : 0;
      const val = (it.unitCost || 0) * it.currentStock;

      return {
        [header('index')]: idx + 1,
        [header('itemName')]: it.name,
        [header('category')]: it.category || t('excel.value.general'),
        [header('unit')]: it.unit,
        [header('openingStock')]: it.openingStock,
        [header('totalIn')]: it.totalIn || 0,
        [header('totalOut')]: it.totalOut || 0,
        [header('totalWaste')]: it.totalWaste || 0,
        [header('currentStock')]: it.currentStock,
        [header('minLevel')]: it.minLevel,
        [header('maxLevel')]: it.maxLevel,
        [header('needOrder')]: need ? t('excel.value.yes') : t('excel.value.no'),
        [header('qtyToOrder')]: toOrder,
        [header('unitCost')]: it.unitCost ? Number(it.unitCost.toFixed(2)) : 0,
        [header('totalValue')]: Number(val.toFixed(2)),
        [header('barcodeSku')]: it.barcode || it.sku || ''
      };
    });
    const wsMaster = XLSX.utils.json_to_sheet(masterData);
    XLSX.utils.book_append_sheet(wb, wsMaster, t('excel.sheet.masterStock'));

    // 2. STOCK OUT LOG SHEET
    const outData = stockOutLogs.map((log, idx) => ({
      [header('index')]: idx + 1,
      [header('dateTime')]: log.timestamp,
      [header('itemName')]: log.itemName,
      [header('category')]: log.category,
      [header('qtyTaken')]: log.qtyTaken,
      [header('remainingStock')]: log.remainingAfter,
      [header('staff')]: log.takenBy,
      [header('notes')]: log.notes || ''
    }));
    const wsOut = XLSX.utils.json_to_sheet(
      outData.length ? outData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.noStockOut') }]
    );
    XLSX.utils.book_append_sheet(wb, wsOut, t('excel.sheet.stockOut'));

    // 3. STOCK IN LOG SHEET
    const inData = stockInLogs.map((log, idx) => ({
      [header('index')]: idx + 1,
      [header('dateTime')]: log.timestamp,
      [header('itemName')]: log.itemName,
      [header('category')]: log.category,
      [header('qtyReceived')]: log.qtyReceived,
      [header('supplierVendor')]: log.supplier,
      [header('invoicePo')]: log.invoiceNo || '',
      [header('receivedBy')]: log.receivedBy
    }));
    const wsIn = XLSX.utils.json_to_sheet(
      inData.length ? inData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.noDeliveries') }]
    );
    XLSX.utils.book_append_sheet(wb, wsIn, t('excel.sheet.stockIn'));

    // 4. WASTE LOG SHEET
    const wasteData = wasteLogs.map((log, idx) => ({
      [header('index')]: idx + 1,
      [header('dateTime')]: log.timestamp,
      [header('itemName')]: log.itemName,
      [header('category')]: log.category,
      [header('qtyWasted')]: log.qtyWasted,
      [header('reasonCode')]: log.reason,
      [header('loggedBy')]: log.recordedBy,
      [header('estLineTotal')]: log.estimatedLoss ? Number(log.estimatedLoss.toFixed(2)) : 0
    }));
    const wsWaste = XLSX.utils.json_to_sheet(
      wasteData.length ? wasteData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.noWaste') }]
    );
    XLSX.utils.book_append_sheet(wb, wsWaste, t('excel.sheet.wasteLog'));

    // 5. AUTO ORDER REORDER SHEET
    const reorderData = items
      .filter(it => it.currentStock <= it.minLevel)
      .map((it, idx) => {
        const toOrder = Math.max(0, it.maxLevel - it.currentStock);
        const cost = (it.unitCost || 0) * toOrder;
        const sup = suppliers.find(s => s.id === it.supplierId);
        return {
          [header('index')]: idx + 1,
          [header('itemName')]: it.name,
          [header('category')]: it.category,
          [header('inStock')]: it.currentStock,
          [header('safetyMin')]: it.minLevel,
          [header('targetMax')]: it.maxLevel,
          [header('suggestedOrderQty')]: `${format.format(toOrder)} ${it.unit}`,
          [header('estUnitPrice')]: it.unitCost ? Number(it.unitCost.toFixed(2)) : 0,
          [header('estLineTotal')]: Number(cost.toFixed(2)),
          [header('preferredSupplier')]: sup ? sup.name : t('excel.value.unassigned'),
          [header('whatsappPhone')]: sup ? sup.phone : ''
        };
      });
    const wsReorder = XLSX.utils.json_to_sheet(
      reorderData.length ? reorderData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.allHealthy') }]
    );
    XLSX.utils.book_append_sheet(wb, wsReorder, t('excel.sheet.autoReorder'));

    // 6. SUPPLIERS DIRECTORY
    const supData = suppliers.map((s, idx) => ({
      [header('index')]: idx + 1,
      [header('vendorName')]: s.name,
      [header('category')]: s.category,
      [header('contactPerson')]: s.contactPerson,
      [header('whatsappPhone')]: s.phone,
      [header('email')]: s.email,
      [header('deliverySchedule')]: s.deliveryDays,
      [header('paymentTerms')]: s.paymentTerms,
      [header('minOrder')]: s.minimumOrder || t('excel.value.none')
    }));
    const wsSup = XLSX.utils.json_to_sheet(
      supData.length ? supData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.noSuppliers') }]
    );
    XLSX.utils.book_append_sheet(wb, wsSup, t('excel.sheet.suppliers'));

    // 7. AUDIT COUNTS
    const countData = stockCounts.map((c, idx) => ({
      [header('index')]: idx + 1,
      [header('type')]: c.type === 'night' ? t('enums:countType.night') : t('enums:countType.week'),
      [header('date')]: c.date,
      [header('itemName')]: c.itemName,
      [header('systemStock')]: c.systemQty,
      [header('physicalCount')]: c.physicalQty,
      [header('variance')]: c.difference,
      [header('auditedBy')]: c.countedBy,
      [header('notes')]: c.notes || ''
    }));
    const wsCount = XLSX.utils.json_to_sheet(
      countData.length ? countData : [{ [header('index')]: '-', [header('notes')]: t('excel.empty.noAudits') }]
    );
    XLSX.utils.book_append_sheet(wb, wsCount, t('excel.sheet.stockAudits'));

    // Trigger File Download
    const cleanFileName = `NileLink_Stock_${cafeName.replace(/[^a-zA-Z0-9؀-ۿ]/g, '_')}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, cleanFileName);
  }

  /**
   * Supermarket POS sales history. The rows come from the server-gated export
   * endpoint; this method only formats the authorised payload for download.
   */
  public static exportPosSalesHistory(
    exportData: PosSalesHistoryExport,
    labels: {
      receiptNo: string; date: string; customer: string; cashier: string;
      register: string; payment: string; total: string; status: string;
      sale: string; refunded: string; voided: string;
    },
    fileName: string
  ): void {
    const preferences = getActivePreferences();
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: preferences.language === 'ar' }] } as XLSX.WorkBook['Workbook'];
    const data = exportData.rows.map((row: PosSalesHistoryRow) => {
      const status = row.voided ? labels.voided : row.refundedMinor > 0 ? labels.refunded : labels.sale;
      return {
        [labels.receiptNo]: row.receiptNo,
        [labels.date]: row.createdAt,
        [labels.customer]: row.customer || '',
        [labels.cashier]: row.cashierName || row.cashierId,
        [labels.register]: row.registerName || row.registerId,
        [labels.payment]: (row.paymentMethods || '').split(',').join(', '),
        [labels.total]: Number(row.totalMinor) / 100,
        [labels.status]: status
      };
    });
    const ws = XLSX.utils.json_to_sheet(data.length ? data : [{ [labels.receiptNo]: '' }]);
    XLSX.utils.book_append_sheet(wb, ws, labels.receiptNo.slice(0, 28) || 'POS');
    XLSX.writeFile(wb, fileName);
  }

  /**
   * Generates CSV for direct Master Stock export
   */
  public static exportMasterStockCsv(items: StockItem[]): string {
    const headers = [
      header('itemName'),
      header('category'),
      header('unit'),
      header('openingStock'),
      header('totalIn'),
      header('totalOut'),
      header('totalWaste'),
      header('currentStock'),
      header('minLevel'),
      header('maxLevel'),
      header('needOrder'),
      header('qtyToOrder'),
      header('unitCost'),
      header('barcodeSku')
    ];

    const rows = items.map(it => {
      const need = it.currentStock <= it.minLevel;
      const toOrder = need ? Math.max(0, it.maxLevel - it.currentStock) : 0;
      return [
        `"${it.name.replace(/"/g, '""')}"`,
        `"${(it.category || '').replace(/"/g, '""')}"`,
        `"${it.unit}"`,
        it.openingStock,
        it.totalIn,
        it.totalOut,
        it.totalWaste,
        it.currentStock,
        it.minLevel,
        it.maxLevel,
        need ? t('excel.value.yes') : t('excel.value.no'),
        toOrder,
        it.unitCost || 0,
        `"${(it.barcode || it.sku || '').replace(/"/g, '""')}"`
      ].join(',');
    });

    return [headers.join(','), ...rows].join('\n');
  }

  /**
   * Parses an uploaded .xlsx, .xls, or .csv file and converts rows into NileLink StockItem format
   */
  public static async parseUploadedFile(
    file: File
  ): Promise<{ success: boolean; items?: StockItem[]; message?: string }> {
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });

      // Find best matching sheet
      const sheetNames = workbook.SheetNames;
      if (!sheetNames || sheetNames.length === 0) {
        return { success: false, message: t('excel.error.noReadableSheets') };
      }

      const targetSheetName =
        sheetNames.find(s => {
          const upper = s.toUpperCase();
          return upper.includes('ITEM') || upper.includes('STOCK') || s.includes('صنف') || s.includes('المخزون');
        }) || sheetNames[0];

      const worksheet = workbook.Sheets[targetSheetName];
      const rawRows: any[] = XLSX.utils.sheet_to_json(worksheet, { defval: '' });

      if (!rawRows || rawRows.length === 0) {
        return { success: false, message: t('excel.error.emptySheet') };
      }

      // Map raw rows to StockItem
      const items: StockItem[] = [];
      const now = new Date().toISOString();

      rawRows.forEach((row, index) => {
        // Find item name: the English or the Arabic column header.
        const nameKey = findColumn(row, ['itemName', 'vendorName']);
        const itemName = nameKey && row[nameKey] ? String(row[nameKey]).trim() : '';
        if (!itemName) return;

        // Category
        const catKey = findColumn(row, ['category']);
        const category = catKey && row[catKey] ? String(row[catKey]).trim() : t('excel.value.general');

        // Unit
        const unitKey = findColumn(row, ['unit']);
        const unit = unitKey && row[unitKey] ? String(row[unitKey]).trim() : t('excel.value.units');

        // Numbers
        const openingStock = this.parseNumericField(row, ['opening', 'initial', 'start', 'افتتاح'], 0);
        const currentStock = this.parseNumericField(
          row,
          ['current', 'qty', 'on hand', 'stock', 'balance', 'الحالي', 'الرصيد'],
          openingStock
        );
        const minLevel = this.parseNumericField(row, ['min', 'safety', 'threshold', 'الأدنى'], 5);
        const maxLevel = this.parseNumericField(row, ['max', 'target', 'par', 'ceiling', 'الأقصى'], Math.max(minLevel * 2, 20));
        const unitCost = this.parseNumericField(row, ['cost', 'price', 'rate', 'تكلفة', 'سعر'], 0);

        // Barcode / SKU
        const barcodeKey = findColumn(row, ['barcodeSku']);
        const barcode =
          barcodeKey && row[barcodeKey]
            ? String(row[barcodeKey]).trim()
            : `NL-ITEM-${String(index + 1).padStart(3, '0')}`;

        items.push({
          id: `item-${Date.now()}-${index}`,
          name: itemName,
          category,
          unit,
          openingStock,
          currentStock,
          minLevel,
          maxLevel,
          totalIn: 0,
          totalOut: 0,
          totalWaste: 0,
          unitCost: unitCost > 0 ? unitCost : undefined,
          barcode,
          sku: barcode,
          lastUpdated: now
        });
      });

      if (items.length === 0) {
        return {
          success: false,
          message: t('excel.error.noValidProducts')
        };
      }

      return {
        success: true,
        items,
        message: t('excel.success.parsed', { count: items.length, file: file.name })
      };
    } catch (err: any) {
      return {
        success: false,
        message: t('excel.error.parseFailed', { details: err?.message || t('excel.error.invalidFormat') })
      };
    }
  }

  private static parseNumericField(row: any, keywords: string[], defaultValue = 0): number {
    for (const key of Object.keys(row)) {
      const lower = key.toLowerCase();
      if (keywords.some(kw => lower.includes(kw))) {
        const val = row[key];
        if (typeof val === 'number') return val;
        if (typeof val === 'string') {
          const parsed = parseFloat(val.replace(/[^0-9.-]/g, ''));
          if (!isNaN(parsed)) return parsed;
        }
      }
    }
    return defaultValue;
  }

  /**
   * Helper to trigger CSV file download in the browser
   */
  public static downloadCsv(csvContent: string, fileName: string): void {
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.setAttribute('href', url);
    link.setAttribute('download', fileName);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}
