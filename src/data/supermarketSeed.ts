import type { StockItem } from '../types/stock';
import { getBusinessType } from '../businessTypes';

export const SUPERMARKET_CATEGORIES = [
  'Dairy',
  'Bakery',
  'Beverages',
  'Produce',
  'Meat',
  'Frozen',
  'Snacks',
  'Cleaning',
  'Personal Care',
  'Household'
] as const;

const CAFE_CATEGORIES = [
  'Dairy', 'Coffee Beans', 'Syrups', 'Packaging', 'Tea & Powder',
  'Condiments', 'Bakery', 'Cleaning', 'Beverages'
] as const;

const CATALOG_CATEGORIES = {
  coffee_shop: CAFE_CATEGORIES,
  restaurant: CAFE_CATEGORIES,
  supermarket: SUPERMARKET_CATEGORIES
};

export function getCatalogCategories(businessType?: string | null): readonly string[] {
  return CATALOG_CATEGORIES[getBusinessType(businessType)];
}

interface SupermarketProductSeed {
  nameEn: string;
  nameAr: string;
  category: typeof SUPERMARKET_CATEGORIES[number];
  unit: string;
  stock: number;
  priceMinor: number;
  unitCost: number;
}

const PRODUCTS: SupermarketProductSeed[] = [
  { nameEn: 'Whole Milk 1 L', nameAr: 'حليب كامل الدسم ١ لتر', category: 'Dairy', unit: 'carton', stock: 48, priceMinor: 349, unitCost: 2.2 },
  { nameEn: 'Greek Yogurt 500 g', nameAr: 'زبادي يوناني ٥٠٠ غ', category: 'Dairy', unit: 'tub', stock: 32, priceMinor: 425, unitCost: 2.75 },
  { nameEn: 'Cheddar Cheese 400 g', nameAr: 'جبنة شيدر ٤٠٠ غ', category: 'Dairy', unit: 'pack', stock: 24, priceMinor: 599, unitCost: 4.1 },
  { nameEn: 'Large Eggs 12 Pack', nameAr: 'بيض كبير ١٢ حبة', category: 'Dairy', unit: 'pack', stock: 40, priceMinor: 389, unitCost: 2.45 },
  { nameEn: 'Salted Butter 250 g', nameAr: 'زبدة مملحة ٢٥٠ غ', category: 'Dairy', unit: 'pack', stock: 28, priceMinor: 279, unitCost: 1.8 },
  { nameEn: 'White Bread Loaf', nameAr: 'رغيف خبز أبيض', category: 'Bakery', unit: 'loaf', stock: 30, priceMinor: 199, unitCost: 1.1 },
  { nameEn: 'Whole Wheat Bread Loaf', nameAr: 'رغيف خبز قمح كامل', category: 'Bakery', unit: 'loaf', stock: 22, priceMinor: 229, unitCost: 1.3 },
  { nameEn: 'Butter Croissants 4 Pack', nameAr: 'كرواسون بالزبدة ٤ حبات', category: 'Bakery', unit: 'pack', stock: 18, priceMinor: 449, unitCost: 2.9 },
  { nameEn: 'Pita Bread 6 Pack', nameAr: 'خبز بيتا ٦ حبات', category: 'Bakery', unit: 'pack', stock: 26, priceMinor: 179, unitCost: 0.95 },
  { nameEn: 'Still Water 1.5 L', nameAr: 'مياه شرب ١٫٥ لتر', category: 'Beverages', unit: 'bottle', stock: 72, priceMinor: 99, unitCost: 0.38 },
  { nameEn: 'Orange Juice 1 L', nameAr: 'عصير برتقال ١ لتر', category: 'Beverages', unit: 'carton', stock: 36, priceMinor: 299, unitCost: 1.85 },
  { nameEn: 'Cola 330 ml 6 Pack', nameAr: 'مشروب كولا ٣٣٠ مل ٦ علب', category: 'Beverages', unit: 'pack', stock: 25, priceMinor: 399, unitCost: 2.5 },
  { nameEn: 'Sparkling Water 750 ml', nameAr: 'مياه غازية ٧٥٠ مل', category: 'Beverages', unit: 'bottle', stock: 30, priceMinor: 229, unitCost: 1.25 },
  { nameEn: 'Lemonade 1 L', nameAr: 'ليمونادة ١ لتر', category: 'Beverages', unit: 'bottle', stock: 20, priceMinor: 249, unitCost: 1.5 },
  { nameEn: 'Bananas 1 kg', nameAr: 'موز ١ كغ', category: 'Produce', unit: 'kg', stock: 35, priceMinor: 189, unitCost: 0.9 },
  { nameEn: 'Red Apples 1 kg', nameAr: 'تفاح أحمر ١ كغ', category: 'Produce', unit: 'kg', stock: 28, priceMinor: 329, unitCost: 1.75 },
  { nameEn: 'Tomatoes 1 kg', nameAr: 'طماطم ١ كغ', category: 'Produce', unit: 'kg', stock: 32, priceMinor: 219, unitCost: 1.1 },
  { nameEn: 'Cucumbers 1 kg', nameAr: 'خيار ١ كغ', category: 'Produce', unit: 'kg', stock: 24, priceMinor: 159, unitCost: 0.72 },
  { nameEn: 'Yellow Onions 1 kg', nameAr: 'بصل أصفر ١ كغ', category: 'Produce', unit: 'kg', stock: 40, priceMinor: 129, unitCost: 0.55 },
  { nameEn: 'Potatoes 2 kg', nameAr: 'بطاطس ٢ كغ', category: 'Produce', unit: 'bag', stock: 26, priceMinor: 279, unitCost: 1.35 },
  { nameEn: 'Chicken Breast 1 kg', nameAr: 'صدور دجاج ١ كغ', category: 'Meat', unit: 'kg', stock: 18, priceMinor: 899, unitCost: 6.1 },
  { nameEn: 'Ground Beef 500 g', nameAr: 'لحم بقري مفروم ٥٠٠ غ', category: 'Meat', unit: 'pack', stock: 16, priceMinor: 749, unitCost: 5.2 },
  { nameEn: 'Lamb Chops 500 g', nameAr: 'ريش غنم ٥٠٠ غ', category: 'Meat', unit: 'pack', stock: 12, priceMinor: 1199, unitCost: 8.5 },
  { nameEn: 'Turkey Slices 200 g', nameAr: 'شرائح ديك رومي ٢٠٠ غ', category: 'Meat', unit: 'pack', stock: 20, priceMinor: 429, unitCost: 2.8 },
  { nameEn: 'Frozen Green Peas 1 kg', nameAr: 'بازلاء خضراء مجمدة ١ كغ', category: 'Frozen', unit: 'bag', stock: 20, priceMinor: 299, unitCost: 1.85 },
  { nameEn: 'Straight Cut Fries 1 kg', nameAr: 'بطاطس مقلية مجمدة ١ كغ', category: 'Frozen', unit: 'bag', stock: 22, priceMinor: 349, unitCost: 2.15 },
  { nameEn: 'Vanilla Ice Cream 1 L', nameAr: 'آيس كريم فانيليا ١ لتر', category: 'Frozen', unit: 'tub', stock: 14, priceMinor: 599, unitCost: 4.0 },
  { nameEn: 'Mixed Berries 500 g', nameAr: 'توت مشكل مجمد ٥٠٠ غ', category: 'Frozen', unit: 'bag', stock: 16, priceMinor: 649, unitCost: 4.4 },
  { nameEn: 'Sea Salt Potato Crisps 150 g', nameAr: 'رقائق بطاطس بملح البحر ١٥٠ غ', category: 'Snacks', unit: 'bag', stock: 30, priceMinor: 179, unitCost: 0.95 },
  { nameEn: 'Roasted Almonds 200 g', nameAr: 'لوز محمص ٢٠٠ غ', category: 'Snacks', unit: 'bag', stock: 18, priceMinor: 499, unitCost: 3.2 },
  { nameEn: 'Milk Chocolate Bar 100 g', nameAr: 'لوح شوكولاتة بالحليب ١٠٠ غ', category: 'Snacks', unit: 'bar', stock: 42, priceMinor: 149, unitCost: 0.7 },
  { nameEn: 'Wholegrain Crackers 250 g', nameAr: 'مقرمشات حبوب كاملة ٢٥٠ غ', category: 'Snacks', unit: 'box', stock: 24, priceMinor: 239, unitCost: 1.4 },
  { nameEn: 'Dishwashing Liquid 750 ml', nameAr: 'سائل غسل الأطباق ٧٥٠ مل', category: 'Cleaning', unit: 'bottle', stock: 20, priceMinor: 329, unitCost: 2.1 },
  { nameEn: 'Laundry Detergent 2 L', nameAr: 'منظف ملابس ٢ لتر', category: 'Cleaning', unit: 'bottle', stock: 16, priceMinor: 899, unitCost: 6.3 },
  { nameEn: 'Multi-Surface Cleaner 1 L', nameAr: 'منظف متعدد الاستخدامات ١ لتر', category: 'Cleaning', unit: 'bottle', stock: 18, priceMinor: 429, unitCost: 2.8 },
  { nameEn: 'Daily Shampoo 400 ml', nameAr: 'شامبو يومي ٤٠٠ مل', category: 'Personal Care', unit: 'bottle', stock: 16, priceMinor: 549, unitCost: 3.6 },
  { nameEn: 'Fluoride Toothpaste 120 ml', nameAr: 'معجون أسنان بالفلورايد ١٢٠ مل', category: 'Personal Care', unit: 'tube', stock: 24, priceMinor: 299, unitCost: 1.8 },
  { nameEn: 'Unscented Hand Soap 300 ml', nameAr: 'صابون يدين غير معطر ٣٠٠ مل', category: 'Personal Care', unit: 'bottle', stock: 20, priceMinor: 249, unitCost: 1.5 },
  { nameEn: 'Paper Towels 2 Roll Pack', nameAr: 'مناشف ورقية لفتان', category: 'Household', unit: 'pack', stock: 18, priceMinor: 399, unitCost: 2.4 },
  { nameEn: 'Kitchen Trash Bags 30 Pack', nameAr: 'أكياس نفايات للمطبخ ٣٠ كيسًا', category: 'Household', unit: 'roll', stock: 22, priceMinor: 279, unitCost: 1.65 }
];

function makeEan13(sequence: number): string {
  const body = `200000000${String(sequence).padStart(3, '0')}`;
  const weightedSum = [...body].reduce(
    (sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0
  );
  return `${body}${(10 - weightedSum % 10) % 10}`;
}

export function createSupermarketDemoProducts(now = new Date()): StockItem[] {
  return PRODUCTS.map((product, index) => {
    const sequence = index + 1;
    const barcode = makeEan13(sequence);
    return {
      id: `market-demo-${String(sequence).padStart(3, '0')}`,
      name: product.nameEn,
      nameEn: product.nameEn,
      nameAr: product.nameAr,
      category: product.category,
      unit: product.unit,
      openingStock: product.stock,
      currentStock: product.stock,
      minLevel: Math.max(3, Math.floor(product.stock / 4)),
      maxLevel: product.stock * 3,
      totalIn: 0,
      totalOut: 0,
      totalWaste: 0,
      unitCost: product.unitCost,
      sellPriceMinor: product.priceMinor,
      taxRateBps: 0,
      taxInclusive: true,
      barcode,
      barcodes: [barcode],
      sku: `SM-${String(sequence).padStart(3, '0')}`,
      lastUpdated: now.toISOString()
    };
  });
}