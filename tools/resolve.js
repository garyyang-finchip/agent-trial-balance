#!/usr/bin/env node
'use strict';
// Resolves one acceptance-case journal (or any journal file) and prints the closes it produces.
//
//   node tools/resolve.js <journal.json> [--chart base-chart-v1.json] [--policy base-policy-usd-accrual.json] [--json]
//
// With --json the full period-close documents are printed; otherwise a readable summary per close.
const fs = require('fs');
const path = require('path');
const atb = require('./lib/atb');

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const file = args.find((a) => !a.startsWith('--') && (args.indexOf(a) === 0 || !args[args.indexOf(a) - 1].startsWith('--')));
if (!file) { console.error('usage: node tools/resolve.js <journal.json> [--json]'); process.exit(2); }
const ASSETS = path.join(__dirname, '..', 'assets', 'erc-8548');
const chart = JSON.parse(fs.readFileSync(arg('--chart', path.join(ASSETS, 'profiles', 'base-chart-v1.json')), 'utf8'));
const policy = JSON.parse(fs.readFileSync(arg('--policy', path.join(ASSETS, 'profiles', 'base-policy-usd-accrual.json')), 'utf8'));
const journal = JSON.parse(fs.readFileSync(file, 'utf8'));
const res = atb.resolveJournal(journal, { chart, policy });
const str = (o) => JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

if (args.includes('--json')) {
  console.log(str({ chartId: res.chart.chartId, policyId: res.policyId, violations: res.violations, closes: res.closes.map((c) => ({ closeHash: c.closeHash, documentHash: c.documentHash, affected: c.affected, document: c.document })) }));
  process.exit(res.violations.length ? 1 : 0);
}
console.log(`${journal.case || file}: stream ${res.streamId}, chart ${res.chart.id} (${res.chart.chartId.slice(0, 10)}...), policy ${policy.id}`);
const dec = res.ctx.decimals;
for (const c of res.closes) {
  const d = c.document;
  console.log(`\nperiod ${c.periodIndex} v${c.version}  [${new Date(c.periodStart * 1000).toISOString()} .. ${new Date(c.periodEnd * 1000).toISOString()})  ${d.period.activity}${c.affected ? '  AFFECTED' : ''}`);
  console.log(`  closeHash ${c.closeHash}`);
  console.log(`  prev ${c.prevCloseHash.slice(0, 18)}...  revises ${c.revises.slice(0, 18)}...  postings ${c.tables.postingCount}  debit=credit ${atb.formatAmount(c.tables.debitTotal, dec)}`);
  if (c.tables.rows.length) {
    console.log('  trial balance (opening | debit | credit | closing):');
    for (const r of [...c.tables.rows].sort((a, b) => a.code.localeCompare(b.code))) if (r.opening || r.debit || r.credit || r.closing) console.log(`    ${r.code}  ${atb.formatAmount(r.opening, dec).padStart(10)} ${atb.formatAmount(r.debit, dec).padStart(10)} ${atb.formatAmount(r.credit, dec).padStart(10)} ${atb.formatAmount(r.closing, dec).padStart(10)}`);
  }
  if (c.tables.qrows.length) {
    console.log('  quantity register (opening | in | out | mint | burn | adjust | internal | closing):');
    for (const q of c.tables.qrows) console.log(`    ${q.seriesId.slice(0, 10)}...@${res.chart.byId.get(q.accountId).code}  ${q.opening} ${q.inQty} ${q.outQty} ${q.mintQty} ${q.burnQty} ${q.adjustQty} ${q.internalNet} ${q.closing}`);
  }
  const s = d.statements;
  console.log(`  position: assets ${s.position.totals.assets}  liabilities ${s.position.totals.liabilities}  net assets ${s.position.totals.netAssets}`);
  console.log(`  result:   income ${s.result.totals.income}  expenses ${s.result.totals.expenses}  net ${s.result.totals.netResult}`);
  console.log(`  flows:    opening ${s.flows.opening}  carried in ${s.flows.carriedIn}  operating ${s.flows.operating}  investing ${s.flows.investing}  financing ${s.flows.financing}  closing ${s.flows.closing}  non-cash support ${s.flows.nonCashSupport}`);
  console.log(`  net assets change: ${Object.entries(s.netAssetsChange).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`  rights/restrictions/commitments: ${JSON.stringify(d.notes.rightsRestrictionsCommitments)}`);
  if (d.notes.measurementGaps.length) console.log(`  measurement gaps: ${d.notes.measurementGaps.map((g) => g.posting).join(', ')}`);
  if (d.notes.consolidation && d.notes.consolidation.reconciliation && d.notes.consolidation.reconciliation.unmatched && d.notes.consolidation.reconciliation.unmatched.length) console.log(`  UNMATCHED intra-group: ${JSON.stringify(d.notes.consolidation.reconciliation.unmatched)}`);
  if (d.openingBridge && d.openingBridge.length) console.log(`  opening bridge: ${JSON.stringify(d.openingBridge)}`);
  console.log(`  indicators: ${JSON.stringify(d.indicators)}`);
}
if (res.violations.length) { console.log('\nVIOLATIONS: ' + str(res.violations)); process.exit(1); }
