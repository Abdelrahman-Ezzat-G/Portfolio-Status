// Adds one row of checks to a history file and keeps every older value under its own service.
// Use: node scripts/append-history.mjs <file.csv> <header of this run> <row of this run> [services.json]
// Columns are matched by name: a service that moved keeps its column, a new one gets columns at the end (older rows stay
// empty there, which the page reads as "no data"), and the columns of a removed service stay where they are.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ofService = name => name.replace(/_(result|http|time)$/, '');

export function appendRow(text, header, row, services = []) {
  const now = header.split(','), values = row.split(',');
  if (now.length !== values.length) throw new Error(`the row has ${values.length} values for ${now.length} columns`);
  const lines = text.trim() ? text.trim().split('\n') : [header];
  const columns = lines[0].split(',');
  // A service whose id changed: `history_slot` in services.json says which group of three columns holds its older rows.
  const ids = new Set(now.map(ofService));
  for (const { id, history_slot: slot } of services) {
    const at = 1 + 3 * (slot - 1);
    if (!slot || columns.includes(id + '_result') || !columns[at] || ids.has(ofService(columns[at]))) continue;
    ['result', 'http', 'time'].forEach((part, i) => { columns[at + i] = `${id}_${part}`; });
  }
  for (const name of now) if (!columns.includes(name)) columns.push(name);
  const older = lines.slice(1).map(line => { const cells = line.split(','); return [...cells, ...Array(Math.max(0, columns.length - cells.length)).fill('')].join(','); });
  const added = columns.map(name => values[now.indexOf(name)] ?? '').join(',');
  return [columns.join(','), ...older, added].join('\n') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [file, header, row, config] = process.argv.slice(2);
  const services = config ? JSON.parse(readFileSync(config, 'utf8')).services : [];
  const text = appendRow(existsSync(file) ? readFileSync(file, 'utf8') : '', header, row, services);
  writeFileSync(file + '.tmp', text);
  renameSync(file + '.tmp', file);
}
