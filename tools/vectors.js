#!/usr/bin/env node
'use strict';
// Builds the test vectors of the Agent Trial Balance from the acceptance-case journals:
//   assets/erc-8548/vectors/<case>.expected.json   roots, hashes, trial balances and statements per close
//   assets/erc-8548/vectors/ids.json               interface ids, chart id, policy id, account and series ids
//   assets/erc-8548/vectors/merkle.json            ATB Merkle vectors
// and checks the `expected` figures written in each journal against the computed results.
//
//   node tools/vectors.js            write vectors and check
//   node tools/vectors.js --check    check only (fails when a written vector differs)

const fs = require('fs');
const path = require('path');
const { Interface, keccak256, toUtf8Bytes } = require('ethers');
const atb = require('./lib/atb');
const { stringifyRows } = require('./lib/json-layout');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets', 'erc-8548');
const CASES = path.join(ASSETS, 'vectors', 'cases');
const OUT = path.join(ASSETS, 'vectors');
const checkOnly = process.argv.includes('--check');

const { chart, policies } = atb.loadProfiles(path.join(ASSETS, 'profiles'));
const loaded = atb.loadChart(chart);

const str = (v) => (typeof v === 'bigint' ? v.toString() : v);
const deep = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));

function interfaceId(artifactPath) {
  const art = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
  const iface = new Interface(art.abi);
  let x = 0n;
  iface.forEachFunction((f) => { x ^= BigInt(f.selector); });
  return '0x' + x.toString(16).padStart(8, '0');
}

let failures = 0;
const fail = (msg) => { failures++; console.error('  FAIL ' + msg); };
const eq = (what, got, want) => { if (String(got) !== String(want)) fail(`${what}: got ${got}, expected ${want}`); };

function checkExpected(journal, res) {
  const e = journal.expected || {};
  const dec = res.ctx.decimals;
  const fmt = (v) => atb.formatAmount(v, dec);
  const byPeriodVersion = (p, v) => res.closes.find((c) => c.periodIndex === p && c.version === v);
  const checkClose = (c, x) => {
    if (x.trialBalance) for (const [code, want] of Object.entries(x.trialBalance)) {
      const row = c.tables.rows.find((r) => r.code === code);
      eq(`${journal.case} p${c.periodIndex}v${c.version} TB ${code} closing`, fmt(row.closing), want.closing);
    }
    if (x.totals) {
      eq(`${journal.case} debitTotal`, fmt(c.tables.debitTotal), x.totals.debitTotal);
      eq(`${journal.case} creditTotal`, fmt(c.tables.creditTotal), x.totals.creditTotal);
      const dr = c.tables.rows.filter((r) => r.closing > 0n).reduce((a, r) => a + r.closing, 0n);
      const cr = c.tables.rows.filter((r) => r.closing < 0n).reduce((a, r) => a - r.closing, 0n);
      eq(`${journal.case} debit balances`, fmt(dr), x.totals.debitBalances);
      eq(`${journal.case} credit balances`, fmt(cr), x.totals.creditBalances);
    }
    if (x.result) for (const [k, want] of Object.entries(x.result)) eq(`${journal.case} p${c.periodIndex}v${c.version} result.${k}`, c.statements.result.totals[k], want);
    if (x.flows) for (const [k, want] of Object.entries(x.flows)) eq(`${journal.case} p${c.periodIndex}v${c.version} flows.${k}`, c.statements.flows[k], want);
    if (x.position) for (const [k, want] of Object.entries(x.position)) eq(`${journal.case} position.${k}`, c.statements.position.totals[k], want);
    if (x.netAssetsChange) for (const [k, want] of Object.entries(x.netAssetsChange)) eq(`${journal.case} netAssetsChange.${k}`, c.statements.netAssetsChange[k], want);
    if (x.externalSupport) {
      eq(`${journal.case} freeResources`, c.statements.notes.externalSupport.freeResources.length, x.externalSupport.freeResources);
      eq(`${journal.case} obligationsSettled`, c.statements.notes.externalSupport.obligationsSettled.length, x.externalSupport.obligationsSettled);
    }
    if (x.quantity) for (const [alias, want] of Object.entries(x.quantity)) {
      const sid = atb.seriesId(journal.series[alias]);
      const total = c.tables.qrows.filter((q) => q.seriesId === sid).reduce((a, q) => a + q.closing, 0n);
      eq(`${journal.case} quantity ${alias}`, total, want);
    }
    if (x.capacity) for (const [alias, want] of Object.entries(x.capacity)) {
      const sid = atb.seriesId(journal.series[alias]);
      const row = c.statements.notes.capacity.find((r) => r.seriesId === sid);
      eq(`${journal.case} capacity ${alias} acquired`, row.acquired, want.acquired);
      eq(`${journal.case} capacity ${alias} consumed`, row.consumed, want.consumed);
      eq(`${journal.case} capacity ${alias} closing`, row.closing, want.closing);
      eq(`${journal.case} capacity ${alias} carrying`, row.carryingAmountOfAccount, want.carrying);
    }
    if (x.consolidation) {
      const r = c.statements.consolidation;
      if (x.consolidation.unmatched !== undefined) eq(`${journal.case} unmatched`, r.unmatched.length, x.consolidation.unmatched);
      if (x.consolidation.eliminatedIncome !== undefined) eq(`${journal.case} eliminatedIncome`, r.eliminatedIncome, x.consolidation.eliminatedIncome);
      if (x.consolidation.difference !== undefined) eq(`${journal.case} difference`, r.unmatched[0].difference, x.consolidation.difference);
    }
    if (x.measurementGaps !== undefined) eq(`${journal.case} gaps`, c.statements.notes.measurementGaps.length, x.measurementGaps);
    if (x.indicators) for (const [k, want] of Object.entries(x.indicators)) eq(`${journal.case} indicators.${k}`, c.statements.indicators[k], want);
    if (x.authorization) {
      eq(`${journal.case} authorization verified`, c.document.authorization.verified, x.authorization.verified);
      eq(`${journal.case} authorization basis`, c.document.authorization.basis, x.authorization.basis);
    }
    if (x.lots) {
      const lt = c.document.lotTable;
      eq(`${journal.case} lot method`, lt.method, x.lots.method);
      if (x.lots.relievedCost !== undefined) eq(`${journal.case} relieved cost`, fmt(lt.disposals.reduce((a, d) => a + BigInt(d.relievedCost), 0n)), x.lots.relievedCost);
      if (x.lots.ties !== undefined) for (const t of lt.tieOut) eq(`${journal.case} tie-out ${t.account}`, t.ties, x.lots.ties);
      if (x.lots.closing) for (const [label, want] of Object.entries(x.lots.closing)) {
        const row = lt.rows.find((r) => r.lot === label);
        if (!row) { fail(`${journal.case} lot ${label} missing`); continue; }
        eq(`${journal.case} lot ${label} closing quantity`, row.closing.quantity, want.quantity);
        eq(`${journal.case} lot ${label} closing cost`, fmt(BigInt(row.closing.cost)), want.cost);
      }
    }
    if (x.openingBridge) for (const [code, want] of Object.entries(x.openingBridge)) {
      const b = (c.document.openingBridge || []).find((r) => r.account === code);
      if (!b) fail(`${journal.case} opening bridge for ${code} missing`);
      else { eq(`${journal.case} bridge ${code} previous`, fmt(BigInt(b.previousOpening)), want.previousOpening); eq(`${journal.case} bridge ${code} opening`, fmt(BigInt(b.opening)), want.opening); }
    }
  };
  if (e.closes) {
    for (const x of e.closes) {
      const c = byPeriodVersion(x.period, x.version);
      if (!c) { fail(`${journal.case} close p${x.period}v${x.version} missing`); continue; }
      checkClose(c, x);
      if (x.affectedAfterRestatement) eq(`${journal.case} p${x.period}v${x.version} affected`, c.affected, true);
    }
  } else {
    checkClose(res.closes[0], e);
  }
  for (const snap of e.statusTimeline || []) {
    const got = res.statusesAt(snap.at);
    eq(`${journal.case} statuses at ${snap.at}`, JSON.stringify(got, Object.keys(got).sort()), JSON.stringify(snap.statuses, Object.keys(snap.statuses).sort()));
  }
  if (res.violations.length) fail(`${journal.case} violations: ${JSON.stringify(res.violations)}`);
}

function vectorOf(journal, res) {
  return deep({
    case: journal.case,
    title: journal.title,
    streamId: res.streamId,
    chartId: res.chart.chartId,
    policy: res.policy.id,
    policyId: res.policyId,
    authorization: res.authorization,
    unitOfAccount: journal.stream.unitOfAccount ? atb.denominationId(journal.stream.unitOfAccount) : null,
    series: Object.fromEntries(Object.entries(journal.series || {}).map(([k, v]) => [k, { identifier: v, seriesId: atb.seriesId(v) }])),
    postings: res.postings.map((p) => ({
      ref: p.ref,
      postingHash: p.hash,
      struct: {
        ...p.struct,
        amounts: p.struct.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
        quantities: p.struct.quantities.map(([a, s, q, c]) => ({ accountId: a, seriesId: s, quantity: q, crossing: c })),
      },
    })),
    closes: res.closes.map((c) => ({
      periodIndex: c.periodIndex,
      version: c.version,
      periodStart: c.periodStart,
      periodEnd: c.periodEnd,
      cutoff: c.cutoff,
      prevCloseHash: c.prevCloseHash,
      revises: c.revises,
      activity: c.activity,
      journalRoot: c.tables.journalRoot,
      postingCount: c.tables.postingCount,
      trialBalanceRoot: c.tables.trialBalanceRoot,
      quantityRoot: c.tables.quantityRoot,
      debitTotal: c.tables.debitTotal,
      creditTotal: c.tables.creditTotal,
      documentHash: c.documentHash,
      closeHash: c.closeHash,
      affected: c.affected,
      closedAt: c.closedAt ?? null,
      lotTableRoot: c.lots.root,
      authorizationVerified: c.document.authorization.verified,
      trialBalance: c.tables.rows.filter((r) => r.opening || r.debit || r.credit || r.closing).map((r) => ({ account: r.code, opening: r.opening, debit: r.debit, credit: r.credit, closing: r.closing })),
      quantityRegister: c.document.quantityRegister,
      lotTable: c.document.lotTable,
      statements: c.document.statements,
      notes: c.document.notes,
      indicators: c.document.indicators,
      openingBridge: c.document.openingBridge || [],
      document: c.document,
    })),
    statusTimeline: (journal.expected && journal.expected.statusTimeline ? journal.expected.statusTimeline : []).map((snap) => ({ at: snap.at, statuses: res.statusesAt(snap.at) })),
    violations: res.violations,
  });
}

function main() {
  const files = fs.readdirSync(CASES).filter((f) => f.endsWith('.journal.json')).sort();
  const written = [];
  for (const f of files) {
    const journal = JSON.parse(fs.readFileSync(path.join(CASES, f), 'utf8'));
    const policy = atb.policyOf(journal, policies);
    const res = atb.resolveJournal(journal, { chart, policy });
    console.log(`${journal.case}: ${res.postings.length} postings, ${res.closes.length} closes`);
    checkExpected(journal, res);
    const vec = vectorOf(journal, res);
    const out = path.join(OUT, `${journal.case}.expected.json`);
    const text = stringifyRows(vec) + '\n';
    if (checkOnly) {
      if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== text) fail(`${out} differs from the computed vector`);
    } else {
      fs.writeFileSync(out, text);
      written.push(out);
    }
  }

  // ids and Merkle vectors
  const artifacts = path.join(ROOT, 'artifacts', 'assets', 'erc-8548', 'contracts', 'interfaces');
  const ids = {
    interfaces: {},
    chartId: loaded.chartId,
    defaultPolicy: atb.DEFAULT_POLICY,
    policies: Object.fromEntries([...policies.values()].map((p) => [p.id, { policyId: atb.policyId(p), profile: p.profile, lotMethod: p.lots.method }])),
    lotLeaf: { types: atb.LOT_LEAF_TYPES, averageLotId: atb.AVERAGE_LOT },
    accounts: Object.fromEntries(loaded.accounts.map((a) => [a.code, { accountId: a.accountId, nature: a.nature, class: a.class, flags: a.flags }])),
    denominations: { USD: atb.denominationId('USD') },
    descriptorKinds: {
      'atb:posting-kind': keccak256(toUtf8Bytes('atb:posting-kind')),
    },
    extensionProfile: { identifier: 'x:finchtech.ai:atb:period-close@1', profileId: keccak256(toUtf8Bytes('x:finchtech.ai:atb:period-close@1')) },
  };
  for (const name of ['IATBRegistry', 'IATBJournal']) {
    const p = path.join(artifacts, `${name}.sol`, `${name}.json`);
    if (fs.existsSync(p)) ids.interfaces[name] = interfaceId(p);
  }
  const merkle = [];
  const leavesOf = (n) => Array.from({ length: n }, (_, i) => keccak256(toUtf8Bytes(`leaf-${i}`)));
  for (const n of [0, 1, 2, 3, 4, 5, 8]) {
    const leaves = leavesOf(n);
    merkle.push({ leafCount: n, leaves, root: atb.merkleRoot(leaves), proofs: leaves.map((_, i) => atb.merkleProof(leaves, i)) });
  }
  const idsText = JSON.stringify(ids, null, 2) + '\n';
  const merkleText = JSON.stringify(merkle, null, 2) + '\n';
  if (checkOnly) {
    if (fs.readFileSync(path.join(OUT, 'ids.json'), 'utf8') !== idsText) fail('ids.json differs');
    if (fs.readFileSync(path.join(OUT, 'merkle.json'), 'utf8') !== merkleText) fail('merkle.json differs');
  } else {
    fs.writeFileSync(path.join(OUT, 'ids.json'), idsText);
    fs.writeFileSync(path.join(OUT, 'merkle.json'), merkleText);
  }
  if (failures) {
    console.error(`${failures} failure(s)`);
    process.exit(1);
  }
  console.log(checkOnly ? 'vectors check: OK' : `vectors written: ${written.length + 2} files`);
}

main();
