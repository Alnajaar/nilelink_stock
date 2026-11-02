const fs = require('fs');
const file = 'src/components/LandingPage.tsx';
let source = fs.readFileSync(file, 'utf8');

const marker = '  return (\n    <div className="min-h-screen bg-slate-950';
const index = source.indexOf(marker);
if (index === -1) {
  console.error('render marker not found');
  process.exit(1);
}

const head = source.slice(0, index);
const tail = source.slice(index);
const updatedTail = tail.replace(/publicContent\./g, 'content.');
source = head + updatedTail;

source = source.replace('{content.tagline}', '{content.tagline}');

fs.writeFileSync(file, source, 'utf8');
console.log('replaced', (tail.match(/publicContent\./g) || []).length, 'usages');
