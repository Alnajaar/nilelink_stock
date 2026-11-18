import { readFileSync, writeFileSync } from 'node:fs';

const navigation = 'src/components/Navigation.tsx';
let nav = readFileSync(navigation, 'utf8');
const navCount = (nav.match(/labelKey: 'nav\.label\./g) ?? []).length;
nav = nav.replace(/labelKey: 'nav\.label\./g, "labelKey: 'navigation:label.");
writeFileSync(navigation, nav, 'utf8');
console.log(`Navigation.tsx: ${navCount} label key(s) namespaced`);

const take = 'src/components/TakeItemsScreen.tsx';
let items = readFileSync(take, 'utf8');
const takeCount = (items.match(/Key: 'take\.option\./g) ?? []).length;
items = items.replace(/labelKey: 'take\.option\./g, "labelKey: 'sales:take.option.");
items = items.replace(/descKey: 'take\.option\./g, "descKey: 'sales:take.option.");
writeFileSync(take, items, 'utf8');
console.log(`TakeItemsScreen.tsx: ${takeCount} key(s) namespaced`);
