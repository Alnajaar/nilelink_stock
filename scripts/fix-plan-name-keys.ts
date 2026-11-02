import { readFileSync, writeFileSync } from 'node:fs';

const files = [
  'src/components/ManageScreen.tsx',
  'src/components/PlanScreen.tsx',
  'src/components/UpgradeModal.tsx'
];

for (const file of files) {
  let source = readFileSync(file, 'utf8');
  const before = source;
  source = source.replace(/'plan\.name\./g, "'admin:plan.name.");
  if (source === before) continue;
  writeFileSync(file, source, 'utf8');
  console.log(`${file}: plan name keys namespaced`);
}
