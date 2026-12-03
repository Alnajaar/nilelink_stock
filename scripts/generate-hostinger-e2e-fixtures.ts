/**
 * Deterministic fixtures for the local-only Hostinger dev router.
 *
 * The PHP router must exercise the same seeded browser data as
 * `server.ts` in E2E_MODE. These fixtures stay under `hostinger/tests/`
 * and are deliberately excluded from the deploy bundle.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  DEFAULT_SUBSCRIPTION_PLANS,
  INITIAL_EMPLOYEES,
  INITIAL_STOCK_ITEMS,
  INITIAL_SUPPLIERS,
  INITIAL_TENANTS
} from '../src/data/initialData.ts';
import { DEFAULT_PUBLIC_SITE_CONTENT } from '../src/types/content.ts';

const outputDirectory = join(process.cwd(), 'hostinger', 'tests', 'fixtures');
mkdirSync(outputDirectory, { recursive: true });

// INITIAL_STOCK_ITEMS stamps `lastUpdated` at module load time. Pin it so the
// generated fixture is byte-stable and regenerating it never creates a diff.
const FIXTURE_TIMESTAMP = '2026-01-01T00:00:00.000Z';

// Public local-E2E values mirrored from scripts/e2e-pos-backend.ts. They are
// test-only constants, never production secrets.
const posFixtures = {
  tenantId: 'nile-flagship',
  branchId: 'nile-flagship',
  secondBranchId: 'nile-branch-2',
  otherTenantId: 'other-tenant',
  registerOpen: true,
  pins: {
    owner: '654321',
    manager: '789012',
    teamlead: '567890',
    employee: '123456',
    employeeB: '223344'
  },
  products: [
    {
      id: 'juice-01',
      name: 'Citrus Juice',
      sellPriceMinor: 250,
      taxRateBps: 500,
      taxInclusive: false,
      costMinor: 100,
      currentStockMilli: 500000,
      category: 'Drinks',
      unit: 'bottle',
      imageUrl: '/item-images/citrus.svg'
    },
    {
      id: 'bread-01',
      name: 'Sourdough Bread',
      sellPriceMinor: 100,
      taxRateBps: 0,
      taxInclusive: false,
      costMinor: 40,
      currentStockMilli: 500000,
      category: 'Bakery',
      unit: 'loaf'
    },
    {
      id: 'milk-01',
      name: 'Whole Milk',
      sellPriceMinor: 300,
      taxRateBps: 500,
      taxInclusive: false,
      costMinor: 120,
      currentStockMilli: 500000,
      category: 'Dairy',
      unit: 'bottle'
    },
    {
      id: 'arabic-juice-01',
      name: 'Arabic Juice',
      nameAr: 'عصير عربي',
      sellPriceMinor: 150,
      taxRateBps: 0,
      taxInclusive: false,
      costMinor: 60,
      currentStockMilli: 500000,
      category: 'Drinks',
      unit: 'bottle'
    }
  ]
} as const;

const users = {
  owner: { id: 'e2e-owner', email: 'owner@nilelink.test', name: 'Yousef Al Amri', role: 'owner' },
  manager: { id: 'e2e-manager', email: 'manager@nilelink.test', name: 'Layla Haddad', role: 'manager' },
  teamlead: { id: 'e2e-teamlead', email: 'teamlead@nilelink.test', name: 'Supervisor Lane', role: 'teamlead' },
  // The E2E label is "employee"; the application role is "staff".
  employee: { id: 'e2e-employee', email: 'staff@nilelink.test', name: 'Omar Nasser', role: 'staff' },
  platform_admin: {
    id: 'e2e-platform',
    email: 'platform@nilelink.test',
    name: 'Platform Administrator',
    role: 'platform_admin'
  }
} as const;

const fixtures = {
  users,
  tenants: INITIAL_TENANTS,
  inventory: [
    ...INITIAL_STOCK_ITEMS.map((item) => ({
      ...item,
      lastUpdated: FIXTURE_TIMESTAMP,
      barcode: item.barcode ?? `NL-SKU-${item.id.replace('item-', '')}`,
      sku: item.sku ?? `NL-SKU-${item.id.replace('item-', '')}`
    })),
    // The local POS backend seeds these products into inventory_items too, so
    // the supermarket catalog can search and resolve the same SKUs.
    ...posFixtures.products.map((product, index) => {
      const barcode = `69000000${String(index + 1).padStart(5, '0')}`;
      return {
        id: product.id,
        name: product.name,
        nameEn: product.name,
        ...(product.nameAr ? { nameAr: product.nameAr } : {}),
        category: product.category,
        unit: product.unit,
        sku: product.id.toUpperCase(),
        barcode,
        barcodes: [barcode],
        sellPriceMinor: product.sellPriceMinor,
        taxRateBps: product.taxRateBps,
        taxInclusive: product.taxInclusive,
        costMinor: product.costMinor,
        currentStock: product.currentStockMilli / 1000,
        archived: false,
        lastUpdated: FIXTURE_TIMESTAMP,
        ...(product.imageUrl ? { imageUrl: product.imageUrl } : {})
      };
    })
  ],
  suppliers: INITIAL_SUPPLIERS,
  employees: INITIAL_EMPLOYEES.map((employee) => ({
    ...employee,
    payType: 'hourly',
    payRateMinor: 1500,
    currency: 'USD'
  })),
  plans: DEFAULT_SUBSCRIPTION_PLANS,
  content: DEFAULT_PUBLIC_SITE_CONTENT,
  entitlements: {
    tenantId: 'nile-flagship',
    planId: 'plan-enterprise',
    planName: 'Multi-Branch & Chain Enterprise',
    status: 'ACTIVE',
    billingStatus: 'active',
    mode: 'full',
    trialStart: null,
    trialEnd: null,
    paidUntil: '2026-12-31',
    daysLeft: 240,
    grandfathered: false,
    entitlements: {
      features: {
        barcode_scanning: true,
        reports: true,
        web_push: true,
        ai_forecast: true,
        waste_audit: true,
        auto_order: true,
        pdf_export: true,
        excel_export: true,
        timesheets: true,
        branch_transfer: true,
        api_access: true
      },
      limits: { max_items: 5000, max_employees: 25, max_branches: 10, max_terminals: 25 }
    },
    usage: { items: 42, employees: 6 }
  },
  pos: posFixtures
};

const target = join(outputDirectory, 'e2e-fixtures.json');
writeFileSync(target, `${JSON.stringify(fixtures, null, 2)}\n`);
console.log(`wrote ${target}`);
