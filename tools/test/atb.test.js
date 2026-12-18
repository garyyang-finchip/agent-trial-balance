'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { AbiCoder, keccak256 } = require('ethers');
const atb = require('../lib/atb');

const ASSETS = path.join(__dirname, '..', '..', 'assets', 'erc-8548');
const { chart, policies } = atb.loadProfiles(path.join(ASSETS, 'profiles'));
const policy = policies.get(atb.DEFAULT_POLICY);
const average = policies.get('atb:policy:base-usd-accrual-average@1');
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
  for (const p of policies.values()) assert.equal(atb.policyId(p), ids.policies[p.id].policyId);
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

// ---------------------------------------------------------------------------------------------------
// revision 1: lot table, mandatory flags, finality, authorization basis, base profiles
// ---------------------------------------------------------------------------------------------------

test('lot table: a reader rebuilds the disposal cost and result of case 4d from the close alone', () => {
  const res = atb.resolveJournal(journalOf('case-4d-partial-disposal-fifo'), { chart, policy });
  const doc = res.closes[0].document;
  const leaves = doc.lotTable.rows.map((r) => keccak256(AbiCoder.defaultAbiCoder().encode(atb.LOT_LEAF_TYPES, [
    atb.accountId(r.account), r.seriesId, r.lotId, r.acquiredAt, atb.LOT_STATUS[r.status],
    BigInt(r.opening.quantity), BigInt(r.opening.cost ?? 0), BigInt(r.in.quantity), BigInt(r.in.cost ?? 0),
    BigInt(r.relief.quantity), BigInt(r.relief.cost ?? 0), BigInt(r.closing.quantity), BigInt(r.closing.cost ?? 0)])));
  assert.equal(atb.merkleRoot(leaves), doc.roots.lotTableRoot);
  const relieved = doc.lotTable.rows.reduce((a, r) => a + BigInt(r.relief.cost), 0n);
  assert.equal(relieved, 170000n);
  const consideration = 225000n;
  assert.equal(consideration - relieved, BigInt(doc.lotTable.disposals[0].resultOfPosting));
  assert.equal(doc.lotTable.tieOut[0].ties, true);
});

test('lot table: the same sale under moving average gives the result of the named profile', () => {
  const res = atb.resolveJournal(journalOf('case-4e-partial-disposal-average'), { chart, policy: average });
  const c = res.closes[0];
  assert.equal(c.document.lotTable.method, 'average');
  assert.equal(c.document.lotTable.disposals[0].relievedCost, '180000');
  assert.equal(c.statements.result.totals.netResult, '450.00');
  assert.equal(c.document.stream.policyProfile.kind, 'base');
  assert.equal(res.violations.length, 0);
});

test('lot table: a relief that disagrees with the method, or an inflow without a lot record, is flagged', () => {
  const j = journalOf('case-4d-partial-disposal-fifo');
  const wrong = JSON.parse(JSON.stringify(j));
  // book the disposal as if the October lot (1,400) had been sold first
  wrong.postings[1].amounts = [{ account: '1000', amount: '2250.00' }, { account: '1400', amount: '-1900.00' }, { account: '4200', amount: '-350.00' }];
  wrong.postings[1].measurement.relieved = [{ lot: 'ETH-2026-10-15', quantity: '1000000000000000000', cost: '1400.00' }, { lot: 'ETH-2026-09-01', quantity: '500000000000000000', cost: '500.00' }];
  const errs = atb.resolveJournal(wrong, { chart, policy }).violations.map((v) => v.errors.join(',')).join(';');
  assert.ok(errs.includes('LotReliefMismatch'), errs);
  assert.ok(errs.includes('LotTableDoesNotTie'), errs);
  // the same booking is valid under specific identification
  const specific = { ...policy, id: 'x:test:policy:specific@1', lots: { ...policy.lots, method: 'specific-id' } };
  assert.equal(atb.resolveJournal(wrong, { chart, policy: specific }).violations.filter((v) => !String(v.errors).startsWith('Policy')).length, 0);
  const unlotted = JSON.parse(JSON.stringify(j));
  delete unlotted.postings[0].measurement.lots;
  const errs2 = atb.resolveJournal(unlotted, { chart, policy }).violations.map((v) => v.errors.join(',')).join(';');
  assert.ok(errs2.includes('LotRecordMissing:1400'), errs2);
  assert.ok(errs2.includes('LotGapNotDeclared'), errs2);
});

test('missing lot: the relief stays a gap and the tie-out is not claimed', () => {
  const c = atb.resolveJournal(journalOf('case-4c-exchange-missing-cost-lot'), { chart, policy }).closes[0];
  const row = c.document.lotTable.rows[0];
  assert.equal(row.status, 'gap');
  assert.equal(row.relief.cost, null);
  assert.equal(c.document.lotTable.disposals[0].relievedCost, null);
  assert.equal(c.document.lotTable.tieOut[0].ties, null);
});

test('flags: without restricted and custody the split of rights is withheld, never shown as free', () => {
  const noFlags = { ...policy, id: 'x:test:policy:no-flags@1', flagsApplied: ['cash-scope', 'capacity'] };
  const res = atb.resolveJournal(journalOf('case-1-foga-sponsor-paid'), { chart, policy: noFlags });
  const c = res.closes[0];
  assert.ok(res.violations.some((v) => v.errors.some((e) => e.startsWith('PolicyFlagsIncomplete:restricted,custody'))));
  assert.equal(c.document.notes.rightsRestrictionsCommitments.determinable, false);
  assert.equal(c.document.notes.rightsRestrictionsCommitments.ownedFree, null);
  assert.equal(c.document.indicators.freeLiquidFunds, null);
  assert.equal(c.document.notes.disclosureGaps[0].item, 'rightsRestrictionsCommitments');
  const full = atb.resolveJournal(journalOf('case-1-foga-sponsor-paid'), { chart, policy }).closes[0];
  assert.equal(full.document.notes.rightsRestrictionsCommitments.determinable, true);
  assert.notEqual(full.document.indicators.freeLiquidFunds, null);
});

test('finality: a close carrying from an affected close is provisional, then overdue, then superseded', () => {
  const res = atb.resolveJournal(journalOf('case-5b-next-period-while-affected'), { chart, policy });
  assert.equal(res.statusesAt('2026-04-03T00:00:00Z')['3v1'], 'provisional');
  assert.equal(res.statusesAt('2026-04-08T23:59:59Z')['3v1'], 'provisional');
  assert.equal(res.statusesAt('2026-04-09T00:00:00Z')['3v1'], 'overdue');
  const marV1 = res.closes.find((c) => c.periodIndex === 3 && c.version === 1);
  const febV1 = res.closes.find((c) => c.periodIndex === 2 && c.version === 1);
  // the on-chain flag compares with the previous period only: at the time March v1 is closed it is not set
  assert.equal(marV1.prevCloseHash, febV1.closeHash);
  const atEnd = res.statusesAt('2026-06-01T00:00:00Z');
  assert.deepEqual(Object.values(atEnd).filter((s) => s !== 'superseded' && s !== 'final'), []);
  const noGrace = { ...policy, id: 'x:test:policy:no-grace@1', revisions: { reissueGraceDays: 0 } };
  assert.equal(atb.resolveJournal(journalOf('case-5b-next-period-while-affected'), { chart, policy: noGrace }).statusesAt('2026-03-11T00:00:00Z')['2v1'], 'overdue');
});

test('authorization: each close states whether its reporting authorization was verified on chain', () => {
  const verified = atb.resolveJournal(journalOf('case-1-foga-sponsor-paid'), { chart, policy }).closes[0].document.authorization;
  assert.deepEqual([verified.kind, verified.verified, verified.basis], ['definition-controller', true, 'verified-onchain']);
  for (const kind of ['unit-definition-authority', 'external-document']) {
    const j = journalOf('case-1-foga-sponsor-paid');
    j.stream.authorization.kind = kind;
    const a = atb.resolveJournal(j, { chart, policy }).closes[0].document.authorization;
    assert.deepEqual([a.kind, a.verified, a.basis], [kind, false, 'declared']);
  }
});

test('base profiles: comparability is reported as base, derived with deviations, or custom', () => {
  const baseIds = new Set([...policies.values()].map((p) => atb.policyId(p)));
  assert.equal(policies.size, 3);
  for (const p of policies.values()) assert.equal(atb.comparabilityOf(p, baseIds).kind, 'base');
  const derived = { ...policy, id: 'x:test:policy:derived@1', profile: { kind: 'derived', base: policy.id, basePolicyId: atb.policyId(policy), deviations: [{ field: 'revisions.reissueGraceDays', description: '60 days' }] }, revisions: { reissueGraceDays: 60 } };
  assert.deepEqual(atb.comparabilityOf(derived, baseIds), { kind: 'derived', profile: policy.id, basePolicyId: atb.policyId(policy), deviations: 1 });
  assert.equal(atb.comparabilityOf({ ...policy, profile: { kind: 'custom' } }, baseIds).kind, 'custom');
  // a policy that calls itself base but is not one of the published profiles is not reported as base
  assert.equal(atb.comparabilityOf({ ...policy, id: 'x:test:policy:fake@1', rounding: 'up' }, baseIds).kind, 'custom');
});

// ---------------------------------------------------------------------------------------------------
// revision 2: the authorization is re-checked at every close
// ---------------------------------------------------------------------------------------------------

test('authorization at every close: revocation and rotation give lapsed closes, a new grant restores verification', () => {
  const res = atb.resolveJournal(journalOf('case-6-delegation-lapses'), { chart, policy });
  assert.equal(res.violations.length, 0);
  assert.deepEqual(res.closes.map((c) => c.document.authorization.basis), ['verified-onchain', 'lapsed', 'verified-onchain', 'lapsed']);
  assert.deepEqual(res.closes.map((c) => c.document.authorization.verified), [true, false, true, false]);
  assert.equal(res.authorization.basis, 'verified-onchain'); // as recorded at opening
  // a declared kind never becomes lapsed: it was never verified
  const j = journalOf('case-6-delegation-lapses');
  j.stream.authorization.kind = 'external-document';
  assert.deepEqual(atb.resolveJournal(j, { chart, policy }).closes.map((c) => c.document.authorization.basis), ['declared', 'declared', 'declared', 'declared']);
});

test('revision 3: a change of controller lapses a delegation; a grant by the new controller restores it', () => {
  const res = atb.resolveJournal(journalOf('case-7-delegation-across-controllers'), { chart, policy });
  assert.equal(res.violations.length, 0);
  assert.deepEqual(res.closes.map((c) => c.document.authorization.basis), ['verified-onchain', 'lapsed', 'verified-onchain']);
  assert.deepEqual(res.closes.map((c) => c.document.authorization.verified), [true, false, true]);
});

test('metered amounts: quantity times rate under the stated rounding', () => {
  const m = (quantity, rate, rounding) => atb.meteredAmount({ quantity, rate, rounding }, 2);
  assert.equal(m('6000', '0.01', 'half-even'), 6000n);
  assert.equal(m('0.125', '1', 'half-even'), 12n);
  assert.equal(m('0.135', '1', 'half-even'), 14n);
  assert.equal(m('0.125', '1', 'half-up'), 13n);
  assert.equal(m('0.129', '1', 'down'), 12n);
  assert.equal(m('1234567', '0.0000015', 'half-even'), 185n);
});

test('revision 4: a metered service settled from escrow after the period, for the buyer and the provider', () => {
  const buyer = atb.resolveJournal(journalOf('case-8a-metered-escrow-buyer'), { chart, policy });
  assert.equal(buyer.violations.length, 0);
  assert.deepEqual(buyer.closes.map((c) => c.statements.result.totals.netResult), ['-60.00', '5.00']);
  assert.deepEqual(buyer.closes.map((c) => c.statements.flows.operating), ['-100.00', '45.00']);
  assert.deepEqual(buyer.closes.map((c) => c.version), [1, 1]); // the refund changes September, August is not revised
  const provider = atb.resolveJournal(journalOf('case-8b-metered-escrow-provider'), { chart, policy });
  assert.equal(provider.violations.length, 0);
  assert.deepEqual(provider.closes.map((c) => c.statements.result.totals.netResult), ['-20.00', '55.00']);
});

test('revision 4: a metered record that does not give the posted amount is flagged', () => {
  const j = journalOf('case-8a-metered-escrow-buyer');
  const wrong = JSON.parse(JSON.stringify(j));
  wrong.postings[2].measurement.metered.quantity = '6100'; // 61.00 recomputed, 60.00 posted
  let errs = atb.resolveJournal(wrong, { chart, policy }).violations.map((v) => v.errors.join(',')).join(';');
  assert.ok(errs.includes('MeteredAmountMismatch:5010'), errs);
  const elsewhere = JSON.parse(JSON.stringify(j));
  elsewhere.postings[2].measurement.metered.account = '4010'; // no leg on the account it names
  errs = atb.resolveJournal(elsewhere, { chart, policy }).violations.map((v) => v.errors.join(',')).join(';');
  assert.ok(errs.includes('MeteredAccountMissing:4010'), errs);
  const split = JSON.parse(JSON.stringify(j));
  const e = split.postings[2].measurement.metered;
  split.postings[2].measurement.metered = [{ ...e, quantity: '4000' }, { ...e, class: 'h100-80gb', quantity: '1000', rate: '0.02' }];
  assert.equal(atb.resolveJournal(split, { chart, policy }).violations.length, 0); // entries on one account add up: 40.00 + 20.00
});
