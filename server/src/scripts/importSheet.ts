// Usage: npm run import:sheet -- path/to/Agents_Data.xlsx [SheetName]
import { importWorkbook, duplicateGroups } from '../services/importer.js';
import { audit } from '../lib/http.js';

const [file, sheet] = process.argv.slice(2);
if (!file) {
  console.error('Usage: npm run import:sheet -- <file.xlsx> [SheetName]');
  process.exit(1);
}
const report = await importWorkbook(file, sheet ?? 'Agents');
audit(null, 'import', 'consultants', null, { file, inserted: report.inserted, updated: report.updated });

console.log(`Sheet "${report.sheet}": ${report.rowsRead} rows read, ${report.inserted} inserted, ${report.updated} updated, ${report.skipped.length} skipped`);
console.log('Column mapping:');
for (const [f, h] of Object.entries(report.columnMapping)) console.log(`  ${f.padEnd(20)} <- ${h ?? '(not in sheet)'}`);
if (report.unmappedColumns.length) console.log('Ignored columns:', report.unmappedColumns.join(', '));
for (const s of report.skipped) console.log(`  Skipped row ${s.row}: ${s.reason}`);
console.log(`Records with data issues: ${report.issues.length}`);
console.log('Company groups with several records:');
for (const g of duplicateGroups()) console.log(`  ${g.company_group}: ${g.ids}`);
console.log('Other tabs:', report.otherTabs.map((t) => `${t.name} (${t.dataRows} rows)`).join(', '));
