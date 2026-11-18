import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  'src/components/BranchTransferScreen.tsx',
  'src/components/DashboardScreen.tsx',
  'src/components/ExcelTemplateHub.tsx',
  'src/components/PrintLabelsModal.tsx',
  'src/components/StockLevelsScreen.tsx',
  'src/components/TakeItemsScreen.tsx',
  'src/components/WasteScreen.tsx'
];

for (const file of files) {
  let source = readFileSync(file, 'utf8');
  const needed = new Set<string>();
  if (source.includes('translateUnit(')) needed.add('translateUnit');
  if (source.includes('translateEnum(')) needed.add('translateEnum');
  if (source.includes('translateCategory(')) needed.add('translateCategory');
  if (!needed.size) continue;

  const match = source.match(/import \{([^}]*)\} from '\.\.\/i18n\/lookup';/);
  if (match) {
    const existing = new Set(
      match[1]
        .split(',')
        .map(name => name.trim())
        .filter(Boolean)
    );
    for (const name of needed) existing.add(name);
    const merged = [...existing].sort().join(', ');
    source = source.replace(match[0], `import { ${merged} } from '../i18n/lookup';`);
  } else {
    const importLine = `import { ${[...needed].sort().join(', ')} } from '../i18n/lookup';\n`;
    const lastImport = source.lastIndexOf('\nimport ');
    const end = source.indexOf('\n', lastImport + 1);
    source = `${source.slice(0, end + 1)}${importLine}${source.slice(end + 1)}`;
  }
  writeFileSync(file, source, 'utf8');
  console.log(`${file}: import fixed (${[...needed].sort().join(', ')})`);
}
