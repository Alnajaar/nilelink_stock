import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  'src/components/AutoOrderScreen.tsx',
  'src/components/InviteScreen.tsx',
  'src/components/InvitesPanel.tsx',
  'src/components/StockCountScreen.tsx',
  'src/components/SuperAdminPortal.tsx'
];

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const fixed = source.replace(/(translateEnum\(t, '[a-zA-Z]+', [A-Za-z0-9_.]+)\)\)/g, '$1)');
  if (fixed === source) continue;
  writeFileSync(file, fixed, 'utf8');
  console.log(`${file}: repaired`);
}
