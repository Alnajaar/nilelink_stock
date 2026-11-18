import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

const additions: Record<string, Record<string, { en: string; ar: string }>> = {
  admin: {
    'autoOrder.po.contactEmail': { en: 'orders@{cafe}.com', ar: 'orders@{cafe}.com' },
    'autoOrder.supplier.unassigned': { en: 'Unassigned', ar: 'غير محدد' },
    'autoOrder.supplier.categoryMiscellaneous': { en: 'Miscellaneous', ar: 'متنوّع' },
    'autoOrder.supplier.contactPersonDefault': { en: 'Accounts Payable', ar: 'الحسابات الدائنة' },
    'autoOrder.supplier.paymentTermsCod': { en: 'Cash on delivery', ar: 'الدفع عند الاستلام' },
    'autoOrder.supplier.deliveryDaysStandard': { en: 'Standard delivery', ar: 'توصيل عادي' }
  },
  people: {
    'invite.error.loadFailed': {
      en: 'The invitations could not be loaded.',
      ar: 'تعذّر تحميل الدعوات.'
    }
  },
  sales: {
    'addItem.option.customCategory': { en: 'Custom', ar: 'مخصص' }
  }
};

for (const [namespace, entries] of Object.entries(additions)) {
  for (const language of ['en', 'ar'] as const) {
    const path = join(ROOT, 'locales', language, `${namespace}.json`);
    const bundle = JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>;
    for (const [key, value] of Object.entries(entries)) {
      bundle[key] = value[language];
    }
    const sorted = Object.fromEntries(
      Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))
    );
    writeFileSync(path, `${JSON.stringify(sorted, null, 2)}\n`, 'utf8');
    console.log(`${language}/${namespace}.json: ${Object.keys(entries).length} key(s) added`);
  }
}
