// Aggregates coverage/coverage-summary.json (json-summary reporter) per module and for all services.
import { readFileSync } from 'node:fs';

const summary = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf8'));
const groups = new Map();
const add = (name, lines) => {
  const g = groups.get(name) ?? { total: 0, covered: 0 };
  g.total += lines.total;
  g.covered += lines.covered;
  groups.set(name, g);
};

for (const [file, data] of Object.entries(summary)) {
  if (file === 'total') continue;
  const rel = file.slice(file.indexOf('/src/') + 5);
  const [top, second] = rel.split('/');
  add(top === 'modules' ? `modules/${second}` : top, data.lines);
  if (rel.endsWith('.service.ts')) add('ALL SERVICES (*.service.ts)', data.lines);
}

const pct = ({ total, covered }) => (total === 0 ? 100 : (covered / total) * 100);
console.log('\nLine coverage by module');
for (const [name, g] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`  ${name.padEnd(32)} ${pct(g).toFixed(1).padStart(6)}%  (${g.covered}/${g.total})`);
}
console.log(`  ${'TOTAL'.padEnd(32)} ${summary.total.lines.pct.toFixed(1).padStart(6)}%`);
