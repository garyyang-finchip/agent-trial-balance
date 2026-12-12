#!/usr/bin/env node
'use strict';
// Validates the profiles, the acceptance-case journals and the generated period-close documents against the
// JSON Schemas of the ERC assets, and replays each journal to check that no posting breaks the posting rules.
const fs = require('fs');
const path = require('path');
const Ajv = require('ajv/dist/2020');
const addFormats = require('ajv-formats');
const atb = require('./lib/atb');

const ASSETS = path.join(__dirname, '..', 'assets', 'erc-8548');
const schemasDir = path.join(ASSETS, 'schemas');
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
for (const f of fs.readdirSync(schemasDir)) ajv.addSchema(JSON.parse(fs.readFileSync(path.join(schemasDir, f), 'utf8')));
const validate = (id, doc, label) => {
  const v = ajv.getSchema(`https://finchtech.ai/schemas/atb/${id}`);
  if (!v(doc)) {
    console.error(`INVALID ${label}:`, JSON.stringify(v.errors, null, 1));
    return false;
  }
  return true;
};

let ok = true;
const { chart, policies } = atb.loadProfiles(path.join(ASSETS, 'profiles'));
ok = validate('chart.schema.json', chart, 'base-chart-v1.json') && ok;
const loaded = atb.loadChart(chart);
for (const policy of policies.values()) {
  ok = validate('accounting-policy.schema.json', policy, policy.id) && ok;
  const cashScope = new Set(policy.cashScope.accounts);
  for (const a of loaded.accounts) {
    const flagged = (a.flags & atb.FLAG['cash-scope']) !== 0;
    if (flagged !== cashScope.has(a.code)) { console.error(`${policy.id}: cash scope of ${a.code} differs between chart flags and policy`); ok = false; }
  }
  for (const code of policy.lots.accounts) {
    const a = loaded.byCode.get(code);
    if (!a || a.class !== atb.CLASS.asset || (a.flags & atb.FLAG['cash-scope'])) { console.error(`${policy.id}: lot account ${code} must be an asset outside the cash scope`); ok = false; }
  }
}
const casesDir = path.join(ASSETS, 'vectors', 'cases');
let closes = 0;
for (const f of fs.readdirSync(casesDir).filter((x) => x.endsWith('.journal.json')).sort()) {
  const journal = JSON.parse(fs.readFileSync(path.join(casesDir, f), 'utf8'));
  ok = validate('journal.schema.json', journal, f) && ok;
  const res = atb.resolveJournal(journal, { chart, policy: atb.policyOf(journal, policies) });
  if (res.violations.length) { console.error(`${f}: posting rule violations`, JSON.stringify(res.violations)); ok = false; }
  for (const c of res.closes) {
    const doc = JSON.parse(JSON.stringify(c.document, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
    ok = validate('period-close.schema.json', doc, `${f} close p${c.periodIndex}v${c.version}`) && ok;
    if (atb.canonicalHash(doc) !== c.documentHash) { console.error(`${f}: document hash not reproducible`); ok = false; }
    closes++;
  }
}
const examplesDir = path.join(ASSETS, 'examples');
if (fs.existsSync(examplesDir)) {
  for (const f of fs.readdirSync(examplesDir).filter((x) => x.endsWith('.json'))) {
    const doc = JSON.parse(fs.readFileSync(path.join(examplesDir, f), 'utf8'));
    const schema = doc.kind === 'review' ? 'review.schema.json' : doc.kind === 'reporting-authorization' ? 'authorization.schema.json' : null;
    if (schema) ok = validate(schema, doc, f) && ok;
  }
}
if (!ok) process.exit(1);
console.log(`validate: OK (chart, ${policies.size} policies, journals, ${closes} close documents)`);
