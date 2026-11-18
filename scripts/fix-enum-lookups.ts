import { readFileSync, writeFileSync } from 'node:fs';

/**
 * Replaces the dynamic enumeration lookups with the helper that really falls
 * back when the bundle does not know the value.
 */
const files = [
  'src/components/BranchTransferScreen.tsx',
  'src/components/DashboardScreen.tsx',
  'src/components/ExcelTemplateHub.tsx',
  'src/components/PrintLabelsModal.tsx',
  'src/components/StockInScreen.tsx',
  'src/components/StockLevelsScreen.tsx',
  'src/components/TakeItemsScreen.tsx',
  'src/components/WasteScreen.tsx',
  'src/components/InviteScreen.tsx',
  'src/components/InvitesPanel.tsx',
  'src/components/AutoOrderScreen.tsx',
  'src/components/StockCountScreen.tsx',
  'src/components/SuperAdminPortal.tsx'
];

const UNIT_NORMALISED = "t('enums:unit.' + %s.replace(/\\s/g, '_').toLowerCase()) || %s";
const rules: [RegExp, string][] = [
  [
    /t\('enums:unit\.' \+ ([A-Za-z0-9_.]+)\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| \1/g,
    'translateUnit(t, $1)'
  ],
  [
    /t\('enums:unit\.' \+ \(([A-Za-z0-9_.]+) \|\| 'general'\)\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| t\('enums:category\.general'\)/g,
    'translateUnit(t, $1)'
  ],
  [
    /t\('enums:orderStatus\.' \+ ([A-Za-z0-9_.]+)\.replace\(' ', '_'\)/g,
    "translateEnum(t, 'orderStatus', $1)"
  ],
  [
    /t\('enums:orderStatus\.' \+ ([A-Za-z0-9_.]+)\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| \1/g,
    "translateEnum(t, 'orderStatus', $1)"
  ],
  [
    /t\('enums:role\.' \+ ([A-Za-z0-9_.]+)/g,
    "translateEnum(t, 'role', $1)"
  ],
  [
    /t\('enums:countType\.' \+ ([A-Za-z0-9_.]+)/g,
    "translateEnum(t, 'countType', $1)"
  ],
  [
    /t\('enums:tenantStatus\.' \+ ([A-Za-z0-9_.]+)/g,
    "translateEnum(t, 'tenantStatus', $1)"
  ]
];

for (const file of files) {
  let source = readFileSync(file, 'utf8');
  const before = source;
  let count = 0;
  for (const [pattern, replacement] of rules) {
    source = source.replace(pattern, (_match, group: string) => {
      count += 1;
      return replacement.replace('$1', group);
    });
  }
  if (source === before) continue;

  const needed = new Set<string>();
  if (source.includes('translateUnit(')) needed.add('translateUnit');
  if (source.includes('translateEnum(')) needed.add('translateEnum');
  if (needed.size && !source.includes("from '../i18n/lookup'")) {
    const importLine = `import { ${[...needed].join(', ')} } from '../i18n/lookup';\n`;
    const lastImport = source.lastIndexOf('\nimport ');
    const end = source.indexOf('\n', lastImport + 1);
    source = `${source.slice(0, end + 1)}${importLine}${source.slice(end + 1)}`;
  }
  writeFileSync(file, source, 'utf8');
  console.log(`${file}: ${count} lookup(s) replaced`);
}
