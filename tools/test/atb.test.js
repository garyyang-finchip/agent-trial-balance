'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const atb = require('../lib/atb');

const ASSETS = path.join(__dirname, '..', '..', 'assets', 'erc-8548');
const chart = JSON.parse(fs.readFileSync(path.join(ASSETS, 'profiles', 'base-chart-v1.json'), 'utf8'));
const policy = JSON.parse(fs.readFileSync(path.join(ASSETS, 'profiles', 'base-policy-usd-accrual.json'), 'utf8'));
const merkle = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'merkle.json'), 'utf8'));
const ids = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'ids.json'), 'utf8'));
const journalOf = (name) => JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${name}.journal.json`), 'utf8'));

test('ATB Merkle: roots and proofs of the vectors', () => {
  for (const v of merkle) {
    assert.equal(atb.merkleRoot(v.leaves), v.root);
    v.leaves.forEach((leaf, i) => {
      let h = leaf;
      for (const p of v.proofs[i]) h = atb.pair(h, p);
      assert.equal(h, v.root);
    });
  }
  assert.equal(atb.merkleRoot([]), atb.ZERO);
});

test('amounts: parsing and formatting in minor units', () => {
  assert.equal(atb.parseAmount('50.00', 2), 5000n);
  assert.equal(atb.parseAmount('-30', 2), -3000n);
  assert.equal(atb.parseAmount('0.5', 2), 50n);
  assert.equal(atb.parseAmount('@123', 2), 123n);
  assert.equal(atb.formatAmount(-2000n, 2), '-20.00');
  assert.equal(atb.formatAmount(5n, 2), '0.05');
  assert.throws(() => atb.parseAmount('1.234', 2));
});

test('chart and policy identifiers are stable', () => {
  const loaded = atb.loadChart(chart);
  assert.equal(loaded.chartId, ids.chartId);
  assert.equal(atb.policyId(policy), ids.policyId);
  assert.equal(atb.accountId('1000'), ids.accounts['1000'].accountId);
  for (let i = 1; i < loaded.accounts.length; i++) assert.ok(BigInt(loaded.accounts[i - 1].accountId) < BigInt(loaded.accounts[i].accountId));
});

test('posting rules: the resolver flags what the journal contract rejects', () => {
  const j = journalOf('case-1-foga-sponsor-paid');
  const broken = JSON.parse(JSON.stringify(j));
  broken.postings[1].amounts[0].amount = '99.00'; // unbalanced
  broken.postings[2].cashActivity = 'none'; // cash moved without activity
  broken.postings.push({ ...j.postings[2], ref: 'c1-p3' }); // duplicate ref
  broken.postings.push({ ref: 'adj', period: 1, occurredAt: '2026-11-20T00:00:00Z', kind: 'prior-period-adjustment', amounts: [{ account: '5000', amount: '1.00' }, { account: '2000', amount: '-1.00' }] }); // missing correctionRef
  broken.postings.push({ ref: 'late', period: 2, occurredAt: '2026-12-02T00:00:00Z', amounts: [{ account: '5000', amount: '1.00' }, { account: '2000', amount: '-1.00' }] }); // period not open
  broken.postings.push({ ref: 'sign', period: 1, occurredAt: '2026-11-20T00:00:00Z', quantities: [{ account: '1000', series: 'USDC', quantity: '-1', crossing: 'in' }] }); // crossing sign
  broken.closes = [{ period: 1, periodEnd: '2026-12-01T00:00:00Z', cutoff: broken.postings.length }];
  const res = atb.resolveJournal(broken, { chart, policy });
  const errs = res.violations.map((v) => v.errors.join(',')).join(';');
  for (const e of ['AmountsUnbalanced', 'CashActivityRequired', 'DuplicatePostingRef', 'CorrectionRefRequired', 'PeriodNotOpen', 'CrossingSign']) assert.ok(errs.includes(e), `missing ${e} in ${errs}`);
});

test('missing is never zero: a measurement gap withholds the coverage ratio and is listed', () => {
  const res = atb.resolveJournal(journalOf('case-4c-exchange-missing-cost-lot'), { chart, policy });
  const c = res.closes[0];
  assert.equal(c.statements.indicators.coverage, null);
  assert.equal(c.statements.notes.measurementGaps.length, 2);
  assert.equal(res.violations.length, 0);
});

test('restatement: original kept, revision chained, later period affected, correction once', () => {
  const res = atb.resolveJournal(journalOf('case-5-restatement-and-replay'), { chart, policy });
  const [janV1, febV1, janV2, febV2, marV1] = res.closes;
  assert.equal(janV1.statements.result.totals.netResult, '10.00');
  assert.equal(janV2.statements.result.totals.netResult, '-20.00');
  assert.equal(janV2.revises, janV1.closeHash);
  assert.equal(febV1.affected, true);
  assert.equal(febV2.prevCloseHash, janV2.closeHash);
  assert.equal(febV2.affected, false);
  assert.equal(marV1.statements.result.totals.netResult, '0.00');
  assert.deepEqual(febV2.document.openingBridge.map((b) => b.account).sort(), ['2000', '5000']);
  const dup = journalOf('case-5-restatement-and-replay');
  dup.postings.push({ ref: 'again', period: 3, occurredAt: '2026-03-07T00:00:00Z', kind: 'prior-period-adjustment', correctionRef: 'corr:jan-inference-bill', amounts: [{ account: '5000', amount: '30.00' }, { account: '2000', amount: '-30.00' }] });
  dup.closes[dup.closes.length - 1].cutoff = 8;
  const res2 = atb.resolveJournal(dup, { chart, policy });
  assert.ok(res2.violations.some((v) => v.posting === 'again' && v.errors.includes('CorrectionAlreadyUsed')));
});

test('consolidation: the elimination is checked on income and expense, not only on the result', () => {
  const ok = atb.resolveJournal(journalOf('case-3c-swarm-project-ledger'), { chart, policy }).closes[0];
  assert.equal(ok.statements.result.totals.income, '100.00');
  assert.equal(ok.statements.result.totals.expenses, '10.00');
  assert.equal(ok.statements.consolidation.unmatched.length, 0);
  const bad = atb.resolveJournal(journalOf('case-3d-swarm-unmatched'), { chart, policy }).closes[0];
  assert.equal(bad.statements.consolidation.unmatched.length, 1);
  assert.equal(bad.statements.result.totals.netResult, '60.00'); // 100 - 30 - 10 with the unmatched 30 still inside
});

test('period-close documents are canonical and reproducible', () => {
  const res = atb.resolveJournal(journalOf('case-2-walletless-package'), { chart, policy });
  const c = res.closes[0];
  const doc = JSON.parse(JSON.stringify(c.document, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  assert.equal(atb.canonicalHash(doc), c.documentHash);
  assert.equal(atb.closeHashOf(c.fields), c.closeHash);
  assert.equal(c.statements.result.totals.income, '65.00');
});
