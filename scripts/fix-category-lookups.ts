import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  'src/components/BranchTransferScreen.tsx',
  'src/components/DashboardScreen.tsx',
  'src/components/ExcelTemplateHub.tsx',
  'src/components/HistoryScreen.tsx',
  'src/components/PrintLabelsModal.tsx',
  'src/components/StockLevelsScreen.tsx',
  'src/components/TakeItemsScreen.tsx',
  'src/components/WasteScreen.tsx'
];

const patterns: [RegExp, string][] = [
  [
    /t\('enums:category\.' \+ item\.category\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| item\.category/g,
    "translateCategory(t, item.category)"
  ],
  [
    /t\('enums:category\.' \+ it\.category\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| it\.category/g,
    "translateCategory(t, it.category)"
  ],
  [
    /t\('enums:category\.' \+ cat\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| cat/g,
    "translateCategory(t, cat)"
  ],
  [
    /t\('enums:category\.' \+ l\.category\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| l\.category/g,
    "translateCategory(t, l.category)"
  ],
  [
    /t\('enums:category\.' \+ log\.category\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| log\.category/g,
    "translateCategory(t, log.category)"
  ],
  [
    /t\('enums:category\.' \+ \(it\.category \|\| 'general'\)\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| t\('enums:category\.general'\)/g,
    "translateCategory(t, it.category)"
  ],
  [
    /t\('enums:category\.' \+ \(item\.category \|\| 'general'\)\.replace\(\/\\s\/g, '_'\)\.toLowerCase\(\)\) \|\| t\('enums:category\.general'\)/g,
    "translateCategory(t, item.category)"
  ]
];

for (const file of files) {
  let source = readFileSync(file, 'utf8');
  const before = source;
  let count = 0;
  for (const [pattern, replacement] of patterns) {
    source = source.replace(pattern, () => {
      count += 1;
      return replacement;
    });
  }
  if (source === before) continue;

  if (!source.includes("from '../i18n/lookup'")) {
    const importLine = "import { translateCategory } from '../i18n/lookup';\n";
    const lastImport = source.lastIndexOf('\nimport ');
    const end = source.indexOf('\n', lastImport + 1);
    source = `${source.slice(0, end + 1)}${importLine}${source.slice(end + 1)}`;
  }
  writeFileSync(file, source, 'utf8');
  console.log(`${file}: ${count} call site(s) updated`);
}
