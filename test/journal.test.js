'use strict';
// Tier B rules: chart registration, stream binding, posting checks, revisions, single-use corrections, sealing.
const { expect } = require('chai');
const { ethers } = require('hardhat');
const { ZERO, deployAll, registerUnits, journal, vector, streamInput, closeInput, postingArg, chartAccounts, replayCase, atb, IDS } = require('./helpers');

const J1 = journal('case-1-foga-sponsor-paid');
const V1 = vector('case-1-foga-sponsor-paid');
const V5 = vector('case-5-restatement-and-replay');
const B1 = atb.utf8Hash('unit:foga-agent');
const acc = (code) => atb.accountId(code);
const USDC = atb.seriesId(J1.series.USDC);

async function setup() {
  const env = await deployAll();
  await registerUnits(env.auf, env.issuer, 1, B1, env.issuer.address);
  const input = streamInput(J1, { auf: await env.auf.getAddress(), journal: await env.journal.getAddress() });
  await env.registry.connect(env.issuer).openStream(input);
  const chartId = await env.journal.registerChart.staticCall(chartAccounts());
  await env.journal.registerChart(chartAccounts());
  return { ...env, chartId };
}

function posting(overrides = {}) {
  return {
    postingRef: atb.utf8Hash(overrides.ref || 'p-' + Math.random()),
    periodIndex: 1,
    occurredAt: 1764547200,
    kind: 1,
    cashActivity: 1,
    support: 0,
    correctionRef: ZERO,
    measurementHash: ZERO,
    evidenceHash: ZERO,
    dimensionsHash: ZERO,
    memoHash: ZERO,
    amounts: [{ accountId: acc('1000'), amount: 1000n }, { accountId: acc('4000'), amount: -1000n }],
    quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: 10000000n, crossing: 1 }],
    ...overrides,
  };
}

describe('ATBJournal: charts and binding', function () {
  it('registers the Base Chart with the vector chartId, idempotently, and rejects unsorted or invalid charts', async function () {
    const env = await deployAll();
    const accounts = chartAccounts();
    const chartId = await env.journal.registerChart.staticCall(accounts);
    expect(chartId).to.equal(IDS.chartId);
    await expect(env.journal.registerChart(accounts)).to.emit(env.journal, 'ChartRegistered');
    await expect(env.journal.registerChart(accounts)).to.not.emit(env.journal, 'ChartRegistered');
    expect(await env.journal.chartAccountCount(chartId)).to.equal(BigInt(accounts.length));
    expect(await env.journal.chartHas(chartId, acc('1000'))).to.equal(true);
    expect(await env.journal.chartHas(chartId, acc('0000'))).to.equal(false);
    const first = await env.journal.chartAccountAt(chartId, 0);
    expect(first.accountId).to.equal(accounts[0][0]);
    await expect(env.journal.registerChart([accounts[1], accounts[0]])).to.be.revertedWithCustomError(env.journal, 'ChartNotSorted');
    await expect(env.journal.registerChart([[accounts[0][0], 3, 1, 0]])).to.be.revertedWithCustomError(env.journal, 'ChartInvalidAccount');
    await expect(env.journal.registerChart([[accounts[0][0], 1, 7, 0]])).to.be.revertedWithCustomError(env.journal, 'ChartInvalidAccount');
    await expect(env.journal.registerChart([[accounts[0][0], 1, 1, 16]])).to.be.revertedWithCustomError(env.journal, 'ChartInvalidAccount');
    await expect(env.journal.registerChart([])).to.be.revertedWithCustomError(env.journal, 'ChartEmpty');
  });

  it('binds a stream once, by its issuer, when the stream names this journal', async function () {
    const env = await setup();
    await expect(env.journal.connect(env.other).initStream(1, env.chartId)).to.be.revertedWithCustomError(env.journal, 'NotIssuer');
    await expect(env.journal.connect(env.issuer).initStream(1, atb.utf8Hash('no-chart'))).to.be.revertedWithCustomError(env.journal, 'UnknownChart');
    await expect(env.journal.connect(env.issuer).initStream(1, env.chartId)).to.emit(env.journal, 'StreamInitialized');
    await expect(env.journal.connect(env.issuer).initStream(1, env.chartId)).to.be.revertedWithCustomError(env.journal, 'StreamAlreadyBound');
    expect(await env.journal.chartOf(1)).to.equal(env.chartId);
    // a commit-only stream cannot be bound
    const input = { ...streamInput(J1, { auf: await env.auf.getAddress() }), journal: ethers.ZeroAddress };
    await env.registry.connect(env.issuer).openStream(input);
    await expect(env.journal.connect(env.issuer).initStream(2, env.chartId)).to.be.revertedWithCustomError(env.journal, 'StreamNotOnThisJournal');
    await expect(env.journal.connect(env.issuer).post(2, posting())).to.be.revertedWithCustomError(env.journal, 'StreamNotBound');
    expect(await env.journal.registry()).to.equal(await env.registry.getAddress());
  });
});

describe('ATBJournal: posting rules', function () {
  let env;
  beforeEach(async function () {
    env = await setup();
    await env.journal.connect(env.issuer).initStream(1, env.chartId);
  });
  const post = (p) => env.journal.connect(env.issuer).post(1, p);

  it('accepts a balanced posting and records movements, balances and holdings', async function () {
    await expect(post(posting({ ref: 'ok' }))).to.emit(env.journal, 'Posted');
    const [debit, credit] = await env.journal.movementOf(1, 1, acc('1000'));
    expect(debit).to.equal(1000n);
    expect(credit).to.equal(0n);
    expect(await env.journal.closingOf(1, 1, acc('1000'))).to.equal(1000n);
    expect(await env.journal.closingOf(1, 1, acc('4000'))).to.equal(-1000n);
    expect(await env.journal.holdingCount(1)).to.equal(1n);
    const [a, s] = await env.journal.holdingAt(1, 0);
    expect(a).to.equal(acc('1000'));
    expect(s).to.equal(USDC);
    const row = await env.journal.quantityOf(1, 1, acc('1000'), USDC);
    expect(row.inQty).to.equal(10000000n);
    expect(row.closing).to.equal(10000000n);
    expect(await env.journal.postingCount(1, 1)).to.equal(1n);
  });

  it('rejects unbalanced amounts, unknown accounts, zero legs and empty postings', async function () {
    await expect(post(posting({ amounts: [{ accountId: acc('1000'), amount: 1000n }, { accountId: acc('4000'), amount: -900n }] }))).to.be.revertedWithCustomError(env.journal, 'AmountsUnbalanced');
    await expect(post(posting({ amounts: [{ accountId: acc('0000'), amount: 1000n }, { accountId: acc('4000'), amount: -1000n }] }))).to.be.revertedWithCustomError(env.journal, 'UnknownAccount');
    await expect(post(posting({ amounts: [{ accountId: acc('1000'), amount: 0n }, { accountId: acc('4000'), amount: 0n }] }))).to.be.revertedWithCustomError(env.journal, 'ZeroLeg');
    await expect(post(posting({ amounts: [], quantities: [] }))).to.be.revertedWithCustomError(env.journal, 'EmptyPosting');
    await expect(post(posting({ quantities: [{ accountId: acc('0000'), seriesId: USDC, quantity: 1n, crossing: 1 }] }))).to.be.revertedWithCustomError(env.journal, 'UnknownAccount');
    await expect(post(posting({ quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: 0n, crossing: 1 }] }))).to.be.revertedWithCustomError(env.journal, 'ZeroLeg');
  });

  it('requires a cash activity when a cash-scope account moves, except on carry-over postings', async function () {
    await expect(post(posting({ cashActivity: 0 }))).to.be.revertedWithCustomError(env.journal, 'CashActivityRequired');
    await expect(post(posting({ cashActivity: 4 }))).to.be.revertedWithCustomError(env.journal, 'InvalidCashActivity');
    await post(posting({ ref: 'carry', kind: 4, cashActivity: 0, amounts: [{ accountId: acc('1000'), amount: 5000n }, { accountId: acc('3000'), amount: -5000n }] }));
    // no cash account: activity may be none
    await post(posting({ ref: 'accrual', cashActivity: 0, amounts: [{ accountId: acc('1100'), amount: 100n }, { accountId: acc('4000'), amount: -100n }], quantities: [] }));
  });

  it('validates kinds, support markers, crossings and internal legs', async function () {
    await expect(post(posting({ kind: 0 }))).to.be.revertedWithCustomError(env.journal, 'InvalidPostingKind');
    await expect(post(posting({ kind: 6 }))).to.be.revertedWithCustomError(env.journal, 'InvalidPostingKind');
    await expect(post(posting({ support: 4 }))).to.be.revertedWithCustomError(env.journal, 'InvalidSupport');
    await expect(post(posting({ quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: 1n, crossing: 6 }] }))).to.be.revertedWithCustomError(env.journal, 'InvalidCrossing');
    await expect(post(posting({ quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: -1n, crossing: 1 }] }))).to.be.revertedWithCustomError(env.journal, 'CrossingSign');
    await expect(post(posting({ quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: 1n, crossing: 2 }] }))).to.be.revertedWithCustomError(env.journal, 'CrossingSign');
    await expect(post(posting({ quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: -5n, crossing: 0 }, { accountId: acc('1010'), seriesId: USDC, quantity: 4n, crossing: 0 }] }))).to.be.revertedWithCustomError(env.journal, 'InternalLegsUnbalanced');
    // a correct internal move: free -> restricted, amounts financing
    await post(posting({ ref: 'pledge', cashActivity: 3, amounts: [{ accountId: acc('1010'), amount: 500n }, { accountId: acc('1000'), amount: -500n }], quantities: [{ accountId: acc('1000'), seriesId: USDC, quantity: -5n, crossing: 0 }, { accountId: acc('1010'), seriesId: USDC, quantity: 5n, crossing: 0 }] }));
    const row = await env.journal.quantityOf(1, 1, acc('1010'), USDC);
    expect(row.internalNet).to.equal(5n);
    expect(await env.journal.holdingCount(1)).to.equal(2n);
  });

  it('rejects duplicate posting references, postings into periods that are not open and postings by others', async function () {
    await post(posting({ ref: 'dup' }));
    await expect(post(posting({ ref: 'dup' }))).to.be.revertedWithCustomError(env.journal, 'DuplicatePostingRef');
    await expect(post(posting({ postingRef: ZERO }))).to.be.revertedWithCustomError(env.journal, 'PostingRefRequired');
    await expect(post(posting({ periodIndex: 2 }))).to.be.revertedWithCustomError(env.journal, 'PeriodNotOpen');
    await expect(env.journal.connect(env.other).post(1, posting())).to.be.revertedWithCustomError(env.journal, 'NotIssuer');
  });

  it('a quantity-only stream rejects amount legs', async function () {
    const input = { ...streamInput(J1, { auf: await env.auf.getAddress(), journal: await env.journal.getAddress(), measurement: atb.MEASUREMENT['quantity-only'] }), unitOfAccount: ZERO };
    await env.registry.connect(env.issuer).openStream(input);
    await env.journal.connect(env.issuer).initStream(2, env.chartId);
    await expect(env.journal.connect(env.issuer).post(2, posting())).to.be.revertedWithCustomError(env.journal, 'AmountsNotPermitted');
    await env.journal.connect(env.issuer).post(2, posting({ amounts: [] }));
  });

  it('correction references are required for adjustments and restatements and are single-use per stream', async function () {
    await expect(post(posting({ kind: 2 }))).to.be.revertedWithCustomError(env.journal, 'CorrectionRefRequired');
    await expect(post(posting({ kind: 1, correctionRef: atb.utf8Hash('c') }))).to.be.revertedWithCustomError(env.journal, 'CorrectionRefNotAllowed');
    await expect(post(posting({ kind: 5, correctionRef: atb.utf8Hash('c') }))).to.be.revertedWithCustomError(env.journal, 'InvalidPostingKind'); // restatement outside a revision
    await post(posting({ ref: 'adj', kind: 2, correctionRef: atb.utf8Hash('c') }));
    expect(await env.journal.correctionUsed(1, atb.utf8Hash('c'))).to.equal(true);
    await expect(post(posting({ ref: 'adj2', kind: 2, correctionRef: atb.utf8Hash('c') }))).to.be.revertedWithCustomError(env.journal, 'CorrectionAlreadyUsed');
  });
});

describe('ATBJournal: sealing and revisions', function () {
  it('only the registry seals; a close with roots that differ from the seal is rejected', async function () {
    const env = await setup();
    await env.journal.connect(env.issuer).initStream(1, env.chartId);
    await expect(env.journal.connect(env.issuer).sealPeriod(1, 1)).to.be.revertedWithCustomError(env.journal, 'NotRegistry');
    for (const vp of V1.postings) await env.journal.connect(env.issuer).post(1, postingArg(vp));
    const vc = V1.closes[0];
    const bad = closeInput(vc, 1n, J1.stream.unit, { trialBalanceRoot: atb.utf8Hash('x') });
    await expect(env.registry.connect(env.issuer).closePeriod(bad)).to.be.revertedWithCustomError(env.registry, 'SealMismatch');
    const badCount = closeInput(vc, 1n, J1.stream.unit, { postingCount: 5 });
    await expect(env.registry.connect(env.issuer).closePeriod(badCount)).to.be.revertedWithCustomError(env.registry, 'SealMismatch');
    await expect(env.registry.connect(env.issuer).closePeriod(closeInput(vc, 1n, J1.stream.unit))).to.emit(env.journal, 'PeriodSealed');
    const seal = await env.journal.sealOf(1, 1);
    expect(seal.trialBalanceRoot).to.equal(vc.trialBalanceRoot);
    expect(seal.sealedAt).to.be.greaterThan(0n);
    // the sealed period is closed for postings; the next period is open
    await expect(env.journal.connect(env.issuer).post(1, posting({ periodIndex: 1 }))).to.be.revertedWithCustomError(env.journal, 'PeriodNotOpen');
    await env.journal.connect(env.issuer).post(1, posting({ periodIndex: 2 }));
    expect(await env.journal.closingOf(1, 1, acc('1000'))).to.equal(10000n); // snapshot of period 1 unchanged
    expect(await env.journal.closingOf(1, 2, acc('1000'))).to.equal(11000n); // current balance
  });

  it('revisions: open on a sealed period only, one at a time, restatements only, same correction once, later periods affected', async function () {
    const env = await deployAll();
    const { streamId, closes } = await replayCase('case-5-restatement-and-replay', env);
    const j = env.journal.connect(env.issuer);
    // after the replay: Jan v2, Feb v2, Mar v1 exist; the correction was used in the January restatement
    const corr = atb.utf8Hash('corr:jan-inference-bill');
    expect(await j.correctionUsed(streamId, corr)).to.equal(true);
    // March (period 4 is now open) may not book the same correction again as a prior-period adjustment
    await expect(j.post(streamId, posting({ periodIndex: 4, kind: 2, correctionRef: corr, cashActivity: 0, amounts: [{ accountId: acc('5000'), amount: 3000n }, { accountId: acc('2000'), amount: -3000n }], quantities: [] }))).to.be.revertedWithCustomError(env.journal, 'CorrectionAlreadyUsed');
    // revision rules
    await expect(j.openRevision(streamId, 4)).to.be.revertedWithCustomError(env.journal, 'RevisionNotSealedPeriod');
    await expect(j.openRevision(streamId, 0)).to.be.revertedWithCustomError(env.journal, 'RevisionNotSealedPeriod');
    await expect(env.journal.connect(env.other).openRevision(streamId, 1)).to.be.revertedWithCustomError(env.journal, 'NotIssuer');
    await j.openRevision(streamId, 2);
    expect(await j.revisionOf(streamId)).to.equal(2n);
    await expect(j.openRevision(streamId, 1)).to.be.revertedWithCustomError(env.journal, 'RevisionAlreadyOpen');
    await expect(j.post(streamId, posting({ periodIndex: 2, kind: 1 }))).to.be.revertedWithCustomError(env.journal, 'InvalidPostingKind');
    await expect(j.post(streamId, posting({ periodIndex: 1, kind: 5, correctionRef: atb.utf8Hash('other') }))).to.be.revertedWithCustomError(env.journal, 'PeriodNotOpen');
    // while a revision is pending, a normal close of the current period is refused by the journal
    const marV1 = closes[4];
    const p4 = closeInput({ ...marV1.vc, periodIndex: 4, periodStart: marV1.vc.periodEnd, periodEnd: marV1.vc.periodEnd + 30 * 86400, prevCloseHash: marV1.closeHash, revises: ZERO, journalRoot: ZERO, postingCount: 0, trialBalanceRoot: ZERO, quantityRoot: ZERO, debitTotal: '0', creditTotal: '0', activity: 2 }, streamId, { version: 1, boundaryHash: atb.utf8Hash('unit:agent-r') });
    await expect(env.registry.connect(env.issuer).closePeriod(p4)).to.be.revertedWithCustomError(env.journal, 'RevisionPending');
    // a restatement into February: a late estimate correction of 5
    await j.post(streamId, posting({ ref: 'feb-5', periodIndex: 2, occurredAt: atb.toUnix('2026-02-25T00:00:00Z'), kind: 5, correctionRef: atb.utf8Hash('corr:feb-5'), cashActivity: 0, amounts: [{ accountId: acc('5000'), amount: 500n }, { accountId: acc('2000'), amount: -500n }], quantities: [] }));
    // the February snapshot and the March snapshot moved by the restatement
    expect(await j.closingOf(streamId, 1, acc('2000'))).to.equal(-3000n); // January: the restated bill, untouched here
    expect(await j.closingOf(streamId, 2, acc('2000'))).to.equal(-3500n); // February: 3000 carried + 500 restated now
    expect(await j.closingOf(streamId, 3, acc('2000'))).to.equal(-500n); // March: the 3000 was paid, the 500 remains
    // seal the revision through the registry: Feb v3 revises Feb v2, carrying from Jan v2
    const febV2 = closes[3];
    const janV2 = closes[2];
    const seal = await env.journal.sealPeriod.staticCall(streamId, 2, { from: await env.registry.getAddress() }).catch(() => null);
    expect(seal).to.equal(null); // only the registry may call
    const feb = febV2.vc;
    // compute expected roots with the resolver by extending the journal in memory
    const { POLICY, CHART } = require('./helpers');
    const jr = journal('case-5-restatement-and-replay');
    jr.postings.push({ ref: 'feb-5', period: 2, occurredAt: '2026-02-25T00:00:00Z', kind: 'restatement', correctionRef: 'corr:feb-5', amounts: [{ account: '5000', amount: '5.00' }, { account: '2000', amount: '-5.00' }] });
    jr.closes.push({ openRevision: 2, cutoff: 7 }, { period: 2, revises: true, cutoff: 8, activity: 'active' });
    const res = atb.resolveJournal(jr, { chart: CHART, policy: POLICY });
    const febV3 = res.closes[res.closes.length - 1];
    expect(febV3.version).to.equal(3);
    expect(res.violations).to.deep.equal([]);
    // the on-chain posting hash of feb-5 must equal the resolver's
    expect(await j.postingAt(streamId, 2, 2)).to.equal(res.postings[7].hash);
    const ci = closeInput({
      periodIndex: 2, periodStart: feb.periodStart, periodEnd: feb.periodEnd, prevCloseHash: janV2.closeHash, revises: febV2.closeHash,
      journalRoot: febV3.tables.journalRoot, postingCount: febV3.tables.postingCount, trialBalanceRoot: febV3.tables.trialBalanceRoot, quantityRoot: febV3.tables.quantityRoot,
      debitTotal: febV3.tables.debitTotal.toString(), creditTotal: febV3.tables.creditTotal.toString(), activity: 1, documentHash: febV3.documentHash,
    }, streamId, { version: 1, boundaryHash: atb.utf8Hash('unit:agent-r') });
    const hash = await env.registry.connect(env.issuer).closePeriod.staticCall(ci);
    await env.registry.connect(env.issuer).closePeriod(ci);
    expect(hash).to.equal(febV3.closeHash);
    expect(await env.registry.versionCount(streamId, 2)).to.equal(3n);
    expect(await j.revisionOf(streamId)).to.equal(0n);
    // March v1 carried from Feb v2 and is now affected; its re-issue would show the opening bridge of 5
    expect(await env.registry.isAffected(marV1.closeHash)).to.equal(true);
    expect(febV3.document.openingBridge).to.deep.equal([]); // February's own opening did not change
    expect(febV3.statements.result.totals.netResult).to.equal('0.00'); // 30 - 25 - 5
  });
});
