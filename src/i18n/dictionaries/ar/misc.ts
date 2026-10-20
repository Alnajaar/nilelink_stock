import type { enMisc } from '../en/misc';

/** Small building blocks reused by many screens. */
export const arMisc: Record<keyof typeof enMisc, string> = {
  'misc.optional': 'اختياري',
  'misc.days': '{count} يوم',
  'misc.hours': '{count} ساعة',
  'misc.minutes': '{count} دقيقة',
  'misc.itemsCount': '{count} صنف',
  'misc.pieces': '{count} قطعة',
  'misc.percent': '{value}%',
  'misc.ofTotal': '{value} من {total}',
  'misc.licenseTier': 'فئة الترخيص',
  'misc.newFeature': 'جديد',
  'misc.beta': 'تجريبي',
  'misc.comingSoon': 'قريبًا',
  'misc.offlineBanner': 'أنت غير متصل. يتم حفظ التغييرات على هذا الجهاز وستتم مزامنتها لاحقًا.',
  'misc.onlineRestored': 'عاد الاتصال. جارٍ مزامنة تغييراتك…'
};
