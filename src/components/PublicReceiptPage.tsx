import React, { useEffect, useState } from 'react';
import { Printer } from 'lucide-react';
import { useI18n } from '../i18n/I18nProvider';
import { ApiService, type PublicPosReceipt } from '../services/apiService';
import { isSafeItemImageUrl } from '../../shared/itemImage';

interface PublicReceiptPageProps {
  saleId: string;
}

export const PublicReceiptPage: React.FC<PublicReceiptPageProps> = ({ saleId }) => {
  const { t, language, formatCurrencyMinor, formatDateTime } = useI18n();
  const [data, setData] = useState<PublicPosReceipt | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    ApiService.getPublicPosReceipt(saleId).then(receipt => {
      if (active) setData(receipt);
    }).catch(() => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [saleId]);

  const money = (minor: number) => formatCurrencyMinor(minor, data?.receipt.currency ?? 'USD');

  if (!data) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-100 p-4" dir={language === 'ar' ? 'rtl' : 'ltr'}>
        <p role={failed ? 'alert' : 'status'} className="rounded-2xl bg-white p-6 text-center text-sm text-slate-700 shadow-sm">
          {failed ? t('app:pos.publicReceiptUnavailable') : t('app:loading.platform')}
        </p>
      </main>
    );
  }

  const { receipt, business } = data;
  return (
    <main className="min-h-screen bg-slate-100 px-3 py-6 text-slate-900 sm:px-6" dir={language === 'ar' ? 'rtl' : 'ltr'}>
      <style>{`@media print { body { background: white !important; } .public-receipt-actions { display: none !important; } }`}</style>
      <article data-testid="public-receipt" className="mx-auto w-full max-w-2xl rounded-2xl bg-white p-4 shadow-sm sm:p-8">
        <div className="public-receipt-actions mb-5 flex justify-end">
          <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold">
            <Printer className="h-4 w-4" />{t('app:pos.print')}
          </button>
        </div>
        <header className="border-b border-dashed border-slate-300 pb-5 text-center">
          {business.logoUrl && isSafeItemImageUrl(business.logoUrl) && (
            <img src={business.logoUrl} alt="" className="mx-auto mb-3 max-h-20 max-w-40 object-contain" />
          )}
          <h1 className="text-xl font-bold">{business.name}</h1>
          {business.address && <p className="mt-1 text-sm text-slate-600">{business.address}</p>}
          {business.phone && <p className="text-sm text-slate-600" dir="ltr">{business.phone}</p>}
          {business.email && <p className="break-all text-sm text-slate-600">{business.email}</p>}
          {business.taxNumber && <p className="mt-2 text-sm text-slate-600">{t('app:pos.taxNumber')}: {business.taxNumber}</p>}
          <p className="mt-3 text-xs text-slate-500">{formatDateTime(receipt.createdAt)}</p>
          <p className="mt-1 break-all font-mono text-xs text-slate-500">{receipt.saleId}</p>
        </header>

        <div className="overflow-x-auto">
          <table className="mt-5 w-full min-w-[22rem] text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                <th className="py-2 font-semibold">{t('app:pos.item')}</th>
                <th className="px-2 py-2 text-right font-semibold">{t('app:pos.quantity')}</th>
                <th className="py-2 text-right font-semibold">{t('app:pos.total')}</th>
              </tr>
            </thead>
            <tbody>
              {receipt.lines.map((line, index) => (
                <tr key={`${receipt.saleId}-${index}`} className="border-b border-slate-100">
                  <td className="max-w-[18rem] break-words py-3">{line.name}</td>
                  <td className="px-2 py-3 text-right tabular-nums" dir="ltr">{line.quantityMilli / 1000}</td>
                  <td className="py-3 text-right tabular-nums" dir="ltr">{money(line.totalMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="ml-auto mt-5 w-full max-w-xs space-y-2 text-sm">
          <div className="flex justify-between gap-4"><dt>{t('app:pos.subtotal')}</dt><dd className="tabular-nums" dir="ltr">{money(receipt.subtotalMinor)}</dd></div>
          {receipt.discountMinor > 0 && (
            <div className="flex justify-between gap-4"><dt>{t('app:pos.cartDiscount')}</dt><dd className="tabular-nums" dir="ltr">-{money(receipt.discountMinor)}</dd></div>
          )}
          <div className="flex justify-between gap-4"><dt>{t('app:pos.tax')}</dt><dd className="tabular-nums" dir="ltr">{money(receipt.taxMinor)}</dd></div>
          <div className="flex justify-between gap-4 border-t border-slate-300 pt-3 text-base font-bold"><dt>{t('app:pos.total')}</dt><dd className="tabular-nums" dir="ltr">{money(receipt.totalMinor)}</dd></div>
        </dl>

        {business.footer && <p className="mt-6 border-t border-dashed border-slate-300 pt-4 text-center text-sm text-slate-600">{business.footer}</p>}
      </article>
    </main>
  );
};

export default PublicReceiptPage;
