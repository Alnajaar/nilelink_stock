import React, { useState } from 'react';
import * as XLSX from '@e965/xlsx';
import {
  FileSpreadsheet,
  Download,
  Upload,
  CheckCircle2,
  AlertCircle,
  FileText,
  Sparkles,
  Layers,
  ArrowRight,
  Database
} from 'lucide-react';
import { StockItem, CafeTenant, Supplier } from '../types/stock';
import { useI18n } from '../i18n/I18nProvider';
import { ExcelService } from '../services/excelService';
import { translateCategory, translateUnit } from '../i18n/lookup';

interface ExcelTemplateHubProps {
  cafe: CafeTenant;
  items: StockItem[];
  suppliers: Supplier[];
  onImportItems: (items: StockItem[]) => void;
  onShowToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const ExcelTemplateHub: React.FC<ExcelTemplateHubProps> = ({
  cafe,
  items,
  suppliers,
  onImportItems,
  onShowToast
}) => {
  const { t, formatCurrency } = useI18n();
  const [isParsing, setIsParsing] = useState(false);
  const [parsedPreview, setParsedPreview] = useState<StockItem[] | null>(null);

  // 1. Download Blank Cafe Stock Template (.xlsx)
  const handleDownloadBlankTemplate = () => {
    const wb = XLSX.utils.book_new();

    const templateData = [
      {
        'Item Name': 'Full Fat Fresh Milk (Example)',
        'Category': 'Dairy',
        'Unit': 'Liters',
        'Opening Stock': 50,
        'Min Level': 30,
        'Max Level': 100,
        'Unit Cost ($)': 1.65,
        'Barcode / SKU': 'NL-MILK-01'
      },
      {
        'Item Name': 'House Espresso Beans 1kg (Example)',
        'Category': 'Coffee Beans',
        'Unit': 'kg',
        'Opening Stock': 20,
        'Min Level': 10,
        'Max Level': 40,
        'Unit Cost ($)': 22.0,
        'Barcode / SKU': 'NL-BEAN-02'
      },
      {
        'Item Name': 'Vanilla Syrup 750ml (Example)',
        'Category': 'Syrups',
        'Unit': 'Bottles',
        'Opening Stock': 6,
        'Min Level': 3,
        'Max Level': 12,
        'Unit Cost ($)': 9.5,
        'Barcode / SKU': 'NL-VAN-03'
      },
      {
        'Item Name': 'Hot Takeaway Cups 12oz (Example)',
        'Category': 'Packaging',
        'Unit': 'Sleeves',
        'Opening Stock': 25,
        'Min Level': 10,
        'Max Level': 50,
        'Unit Cost ($)': 4.8,
        'Barcode / SKU': 'NL-CUP-04'
      }
    ];

    const ws = XLSX.utils.json_to_sheet(templateData);
    XLSX.utils.book_append_sheet(wb, ws, 'ITEMS_TEMPLATE');

    XLSX.writeFile(wb, 'NileLink_Cafe_Inventory_Template.xlsx');
    onShowToast(t('admin:templates.toast.blankDownloaded'), 'ok');
  };

  // 2. Download Pre-Filled Ready Catalog (34 items)
  const handleDownloadPreFilledCatalog = () => {
    ExcelService.exportCompleteWorkbook(cafe.name, items);
    onShowToast(t('admin:templates.toast.catalogExported'), 'ok');
  };

  // 3. File Upload & Parse
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setIsParsing(true);
    const result = await ExcelService.parseUploadedFile(file);
    setIsParsing(false);

    if (result.success && result.items) {
      setParsedPreview(result.items);
      onShowToast(t('admin:templates.toast.parsed', { count: result.items.length }), 'ok');
    } else {
      onShowToast(result.message || t('admin:templates.error.readFailed'), 'err');
    }
    e.target.value = '';
  };

  // 4. Confirm Import
  const handleConfirmImport = () => {
    if (!parsedPreview || !parsedPreview.length) return;
    onImportItems(parsedPreview);
    setParsedPreview(null);
    onShowToast(t('admin:templates.toast.imported', { count: parsedPreview.length, cafeName: cafe.name }), 'ok');
  };

  return (
    <div className="max-w-4xl mx-auto pb-24 space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
          <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
          <span>{t('admin:templates.screen.title')}</span>
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          {t('admin:templates.screen.subtitle')}
        </p>
      </div>

      {/* Action Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card 1: Blank Template */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-2">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {t('admin:templates.card.blankTitle')}
                </h3>
                <span className="text-[11px] text-slate-500">{t('admin:templates.card.blankHint')}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 my-3 leading-relaxed">
              {t('admin:templates.card.blankDescription')}
            </p>
          </div>

          <button
            onClick={handleDownloadBlankTemplate}
            className="w-full h-10 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-xs"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>{t('admin:templates.button.downloadBlank')}</span>
          </button>
        </div>

        {/* Card 2: Ready Pre-Filled Catalog */}
        <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-2">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {t('admin:templates.card.catalogTitle')}
                </h3>
                <span className="text-[11px] text-slate-500">{t('admin:templates.card.catalogHint')}</span>
              </div>
            </div>

            <p className="text-xs text-slate-600 my-3 leading-relaxed">
              {t('admin:templates.card.catalogDescription')}
            </p>
          </div>

          <button
            onClick={handleDownloadPreFilledCatalog}
            className="w-full h-10 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs rounded-xl transition-all flex items-center justify-center gap-2 shadow-xs"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>{t('admin:templates.button.exportCatalog')}</span>
          </button>
        </div>
      </div>

      {/* Card 3: Import File Area */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Upload className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              {t('admin:templates.card.importTitle')}
            </h3>
            <span className="text-[11px] text-slate-500">
              {t('admin:templates.card.importHint', { cafeName: cafe.name })}
            </span>
          </div>
        </div>

        <div className="p-8 border-2 border-dashed border-slate-200 hover:border-slate-300 rounded-2xl bg-slate-50/60 text-center transition-colors">
          <FileSpreadsheet className="w-10 h-10 text-slate-400 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-800">
            {isParsing ? t('admin:templates.parsing') : t('admin:templates.dropHint')}
          </p>
          <p className="text-[11px] text-slate-400 mt-1">
            {t('admin:templates.dropCompatibility')}
          </p>

          <label className="inline-flex mt-4">
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileUpload}
              disabled={isParsing}
              className="hidden"
            />
            <span className="h-10 px-5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer shadow-xs active:scale-95 transition-all">
              <Upload className="w-4 h-4 text-amber-400" />
              <span>{t('admin:templates.button.selectFile')}</span>
            </span>
          </label>
        </div>

        {/* Parsed Preview Table */}
        {parsedPreview && (
          <div className="pt-4 border-t border-slate-100 space-y-3 animate-in fade-in-50 duration-150">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span className="text-xs font-bold text-slate-900">
                  {t('admin:templates.preview.title', { count: parsedPreview.length })}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setParsedPreview(null)}
                  className="h-8 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-xs font-medium"
                >
                  {t('admin:templates.button.cancel')}
                </button>
                <button
                  onClick={handleConfirmImport}
                  className="h-8 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
                >
                  <span>{t('admin:templates.button.apply')}</span>
                  <ArrowRight className="w-3.5 h-3.5 rtl-flip" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto max-h-60 border border-slate-200 rounded-xl">
              <table className="w-full text-start text-xs font-mono">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 font-sans">
                    <th className="py-2 px-3 font-semibold">{t('admin:templates.table.itemName')}</th>
                    <th className="py-2 px-2.5 font-semibold">{t('admin:templates.table.category')}</th>
                    <th className="py-2 px-2 font-semibold text-center">{t('admin:templates.table.unit')}</th>
                    <th className="py-2 px-2.5 font-semibold text-end">{t('admin:templates.table.opening')}</th>
                    <th className="py-2 px-2.5 font-semibold text-end">{t('admin:templates.table.min')}</th>
                    <th className="py-2 px-2.5 font-semibold text-end">{t('admin:templates.table.max')}</th>
                    <th className="py-2 px-2.5 font-semibold text-end">{t('admin:templates.table.cost')}</th>
                    <th className="py-2 px-3 font-semibold">{t('admin:templates.table.barcode')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {parsedPreview.map((it, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-sans font-semibold text-slate-900 truncate max-w-[160px]">
                        {it.name}
                      </td>
                      <td className="py-2 px-2.5 font-sans text-slate-600 truncate">{translateCategory(t, it.category)}</td>
                      <td className="py-2 px-2 text-center text-slate-500 font-sans">{translateUnit(t, it.unit)}</td>
                      <td className="py-2 px-2.5 text-end text-slate-700 tabular-nums">{it.openingStock}</td>
                      <td className="py-2 px-2.5 text-end text-slate-500 tabular-nums">{it.minLevel}</td>
                      <td className="py-2 px-2.5 text-end text-slate-500 tabular-nums">{it.maxLevel}</td>
                      <td className="py-2 px-2.5 text-end text-slate-700 tabular-nums">{formatCurrency(it.unitCost || 0, cafe.currency || 'USD')}</td>
                      <td className="py-2 px-3 text-slate-500 text-[11px]">{it.barcode || t('admin:templates.table.autoBarcode')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
