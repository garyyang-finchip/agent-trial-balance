'use strict';
// Tier A rules: reporting authorization, unit binding, period succession, revisions, affected flags, reviews.
const { expect } = require('chai');
const { ethers } = require('hardhat');
const { ZERO, deployAll, deployATB, registerUnits, journal, vector, streamInput, closeInput, atb, POLICY } = require('./helpers');

const J1 = journal('case-1-foga-sponsor-paid');
const V1 = vector('case-1-foga-sponsor-paid');
const J5 = journal('case-5-restatement-and-replay');
const V5 = vector('case-5-restatement-and-replay');
const B1 = atb.utf8Hash('unit:foga-agent');

async function setup() {
  const env = await deployAll();
  await registerUnits(env.auf, env.issuer, 1, B1, env.issuer.address);
  env.aufAddr = await env.auf.getAddress();
  return env;
}

describe('ATBRegistry: streams and authorization', function () {
  it('opens a Self stream for the Definition Controller with an authorization record (verified on chain)', async function () {
    const env = await setup();
    const input = streamInput(J1, { auf: env.aufAddr });
    await expect(env.registry.connect(env.issuer).openStream(input)).to.emit(env.registry, 'StreamOpened');
    const s = await env.registry.streamOf(1);
    expect(s.issuer).to.equal(env.issuer.address);
    expect(s.basis).to.equal(atb.BASIS.self);
    expect(s.authorizationKind).to.equal(atb.AUTHORIZATION['definition-controller']);
    expect(s.authorizationVerified).to.equal(true);
    expect(s.periodCount).to.equal(0n);
    expect(s.unit.boundaryHash).to.equal(B1);
  });

  it('rejects a Self stream from an account that is not the Definition Controller', async function () {
    const env = await setup();
    const input = streamInput(J1, { auf: env.aufAddr });
    await expect(env.registry.connect(env.other).openStream(input)).to.be.revertedWithCustomError(env.registry, 'NotDefinitionController');
  });

  it('rejects a Self stream without an authorization record, even from the controller', async function () {
    const env = await setup();
    const input = { ...streamInput(J1, { auf: env.aufAddr }), authorizationHash: ZERO };
    await expect(env.registry.connect(env.issuer).openStream(input)).to.be.revertedWithCustomError(env.registry, 'AuthorizationRequired');
  });

  it('accepts a delegated reporting authorization granted by the controller, and only then', async function () {
    const env = await setup();
    const input = streamInput(J1, { auf: env.aufAddr, authorizationKind: atb.AUTHORIZATION['delegated-by-controller'] });
    await expect(env.registry.connect(env.delegate).openStream(input)).to.be.revertedWithCustomError(env.registry, 'NotReportingDelegate');
    await expect(env.registry.connect(env.other).grantReporting(env.aufAddr, 1, env.delegate.address, true)).to.be.revertedWithCustomError(env.registry, 'NotDefinitionController');
    await env.registry.connect(env.issuer).grantReporting(env.aufAddr, 1, env.delegate.address, true);
    expect(await env.registry.isReportingDelegate(env.aufAddr, 1, env.delegate.address)).to.equal(true);
    await env.registry.connect(env.delegate).openStream(input);
    const s = await env.registry.streamOf(1);
    expect(s.issuer).to.equal(env.delegate.address);
    expect(s.authorizationVerified).to.equal(true);
  });

  it('records a Self stream under a Unit Definition authority or an external document as declared, not verified', async function () {
    const env = await setup();
    for (const kind of ['unit-definition-authority', 'external-document']) {
      const input = streamInput(J1, { auf: env.aufAddr, authorizationKind: atb.AUTHORIZATION[kind] });
      await env.registry.connect(env.other).openStream(input);
    }
    expect((await env.registry.streamOf(1)).authorizationVerified).to.equal(false);
    expect((await env.registry.streamOf(2)).authorizationVerified).to.equal(false);
    expect((await env.registry.streamOf(2)).authorizationKind).to.equal(atb.AUTHORIZATION['external-document']);
  });

  it('a frozen Unit (no controller) can still have a Self stream under a declared authorization', async function () {
    const env = await setup();
    await env.auf.connect(env.issuer).setController(1, ethers.ZeroAddress);
    expect(await env.auf.isFrozen(1)).to.equal(true);
    const byController = streamInput(J1, { auf: env.aufAddr });
    await expect(env.registry.connect(env.issuer).openStream(byController)).to.be.revertedWithCustomError(env.registry, 'NotDefinitionController');
    const declared = streamInput(J1, { auf: env.aufAddr, authorizationKind: atb.AUTHORIZATION['external-document'] });
    await env.registry.connect(env.issuer).openStream(declared);
    expect((await env.registry.streamOf(1)).basis).to.equal(atb.BASIS.self);
  });

  it('an Observer stream carries no authorization and may be opened by anyone', async function () {
    const env = await setup();
    const input = { ...streamInput(J1, { auf: env.aufAddr, basis: atb.BASIS.observer, authorizationKind: 0 }), authorizationHash: ZERO, authorizationURI: '' };
    await env.registry.connect(env.other).openStream(input);
    const withAuth = streamInput(J1, { auf: env.aufAddr, basis: atb.BASIS.observer, authorizationKind: 0 });
    await expect(env.registry.connect(env.other).openStream(withAuth)).to.be.revertedWithCustomError(env.registry, 'AuthorizationNotForObserver');
  });

  it('binds to the pinned Unit version: wrong boundary hash, wrong version and non-8454 registries are rejected', async function () {
    const env = await setup();
    const base = streamInput(J1, { auf: env.aufAddr });
    await expect(env.registry.connect(env.issuer).openStream({ ...base, unit: { ...base.unit, boundaryHash: atb.utf8Hash('other') } })).to.be.revertedWithCustomError(env.registry, 'UnitVersionMismatch');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, unit: { ...base.unit, unitVersion: 2 } })).to.be.revertedWithCustomError(env.registry, 'UnitVersionMismatch');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, unit: { ...base.unit, unitRegistry: await env.journal.getAddress() } })).to.be.revertedWithCustomError(env.registry, 'UnitRegistryNotSupported');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, unit: { ...base.unit, unitRegistry: env.other.address } })).to.be.revertedWithCustomError(env.registry, 'UnitRegistryNotSupported');
  });

  it('validates measurement, unit of account and the journal binding', async function () {
    const env = await setup();
    const base = streamInput(J1, { auf: env.aufAddr });
    await expect(env.registry.connect(env.issuer).openStream({ ...base, unitOfAccount: ZERO })).to.be.revertedWithCustomError(env.registry, 'UnitOfAccountRequired');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, measurement: atb.MEASUREMENT['quantity-only'] })).to.be.revertedWithCustomError(env.registry, 'UnitOfAccountNotAllowed');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, measurement: 7 })).to.be.revertedWithCustomError(env.registry, 'InvalidMeasurement');
    await expect(env.registry.connect(env.issuer).openStream({ ...base, basis: 3 })).to.be.revertedWithCustomError(env.registry, 'InvalidBasis');
    const { journal: foreign } = await deployATB();
    await expect(env.registry.connect(env.issuer).openStream({ ...base, journal: await foreign.getAddress() })).to.be.revertedWithCustomError(env.registry, 'JournalRegistryMismatch');
  });

  it('rotates the issuer; closes keep the issuer that published them', async function () {
    const env = await setup();
    await env.registry.connect(env.issuer).openStream(streamInput(J1, { auf: env.aufAddr }));
    const ci = closeInput(V1.closes[0], 1n, J1.stream.unit);
    const closeHash = await env.registry.connect(env.issuer).closePeriod.staticCall(ci);
    await env.registry.connect(env.issuer).closePeriod(ci);
    await expect(env.registry.connect(env.other).setIssuer(1, env.other.address)).to.be.revertedWithCustomError(env.registry, 'NotIssuer');
    await expect(env.registry.connect(env.issuer).setIssuer(1, env.other.address)).to.emit(env.registry, 'IssuerChanged');
    expect((await env.registry.streamOf(1)).issuer).to.equal(env.other.address);
    expect((await env.registry.closeOf(closeHash)).issuer).to.equal(env.issuer.address);
  });
});

describe('ATBRegistry: closes, succession and revisions (commit-only stream)', function () {
  async function openCase5() {
    const env = await deployAll();
    const B5 = atb.utf8Hash('unit:agent-r');
    await registerUnits(env.auf, env.issuer, 1, B5, env.issuer.address);
    const input = streamInput(J5, { auf: await env.auf.getAddress() });
    input.unit.unitId = 1;
    await env.registry.connect(env.issuer).openStream(input);
    const unit = { ...J5.stream.unit, unitId: 1 };
    // On this stream the close hashes differ from the vectors (other streamId and unitId), so succession
    // references are taken from the chain: prev = latest close of the previous period, revises = latest of the period.
    const ci = (i, o = {}) => {
      const vc = V5.closes[i];
      const prev = 'prevCloseHash' in o ? o.prevCloseHash : vc.prevCloseHash === ZERO ? ZERO : latest.get(vc.periodIndex - 1);
      const revises = 'revises' in o ? o.revises : vc.revises === ZERO ? ZERO : latest.get(vc.periodIndex);
      return closeInput(vc, 1n, unit, { ...o, prevCloseHash: prev, revises });
    };
    const latest = new Map();
    const close = async (i, o) => {
      const input = ci(i, o);
      const hash = await env.registry.connect(env.issuer).closePeriod.staticCall(input);
      await env.registry.connect(env.issuer).closePeriod(input);
      latest.set(V5.closes[i].periodIndex, hash);
      return hash;
    };
    return { env, ci, unit, close, latest };
  }

  it('enforces the elapsed-period rule, the sequence, the start and the balance of the totals', async function () {
    const { env, ci } = await openCase5();
    const r = env.registry.connect(env.issuer);
    const far = Math.floor(Date.now() / 1000) + 365 * 86400;
    await expect(r.closePeriod(ci(0, { periodEnd: far }))).to.be.revertedWithCustomError(env.registry, 'PeriodNotElapsed');
    await expect(r.closePeriod(ci(0, { periodIndex: 2 }))).to.be.revertedWithCustomError(env.registry, 'PeriodOutOfSequence');
    await expect(r.closePeriod(ci(0, { periodStart: V5.closes[0].periodStart + 1 }))).to.be.revertedWithCustomError(env.registry, 'PeriodStartMismatch');
    await expect(r.closePeriod(ci(0, { periodEnd: V5.closes[0].periodStart }))).to.be.revertedWithCustomError(env.registry, 'PeriodEmpty');
    await expect(r.closePeriod(ci(0, { creditTotal: 1n }))).to.be.revertedWithCustomError(env.registry, 'UnbalancedTotals');
    await expect(r.closePeriod(ci(0, { prevCloseHash: atb.utf8Hash('x') }))).to.be.revertedWithCustomError(env.registry, 'PrevCloseNotAllowed');
    await expect(r.closePeriod(ci(0, { activity: 0 }))).to.be.revertedWithCustomError(env.registry, 'InvalidActivity');
    await expect(r.closePeriod(ci(0, { documentHash: ZERO }))).to.be.revertedWithCustomError(env.registry, 'DocumentHashRequired');
    await expect(r.closePeriod(ci(0, { boundaryHash: atb.utf8Hash('wrong') }))).to.be.revertedWithCustomError(env.registry, 'UnitVersionMismatch');
    await expect(env.registry.connect(env.other).closePeriod(ci(0))).to.be.revertedWithCustomError(env.registry, 'NotIssuer');
    await expect(r.closePeriod(ci(0))).to.emit(env.registry, 'PeriodClosed');
    await expect(r.closePeriod(ci(0))).to.be.revertedWithCustomError(env.registry, 'PeriodOutOfSequence');
    expect((await env.registry.streamOf(1)).periodCount).to.equal(1n);
  });

  it('a new period carries from the latest close of the previous period; revisions form an ordered chain', async function () {
    const { env, ci, close } = await openCase5();
    const r = env.registry.connect(env.issuer);
    const h = [];
    for (const i of [0, 1]) h.push(await close(i));
    expect(await env.registry.latestClose(1, 1)).to.equal(h[0]);
    expect(await env.registry.versionCount(1, 1)).to.equal(1n);
    await expect(r.closePeriod(ci(1, { periodIndex: 2, prevCloseHash: ZERO, revises: ZERO }))).to.be.revertedWithCustomError(env.registry, 'PeriodOutOfSequence');
    // Jan v2 revises Jan v1
    await expect(r.closePeriod(ci(2, { revises: atb.utf8Hash('nope') }))).to.be.revertedWithCustomError(env.registry, 'RevisesNotLatest');
    await expect(r.closePeriod(ci(2, { periodEnd: V5.closes[2].periodEnd + 1 }))).to.be.revertedWithCustomError(env.registry, 'PeriodEndMismatch');
    await expect(r.closePeriod(ci(2, { prevCloseHash: h[1] }))).to.be.revertedWithCustomError(env.registry, 'PrevCloseNotAllowed');
    h.push(await close(2));
    expect(await env.registry.versionCount(1, 1)).to.equal(2n);
    expect(await env.registry.closeAt(1, 1, 1)).to.equal(h[0]);
    expect(await env.registry.closeAt(1, 1, 2)).to.equal(h[2]);
    expect(await env.registry.latestClose(1, 1)).to.equal(h[2]);
    expect((await env.registry.closeOf(h[0])).issuer).to.equal(env.issuer.address); // the original stays
    // Feb v1 is now affected: its prev is no longer the latest January
    expect(await env.registry.isAffected(h[1])).to.equal(true);
    expect(await env.registry.isAffected(h[0])).to.equal(false);
    // a new period 3 cannot carry from the affected Feb v1 once Feb v2 exists, and must carry from the latest
    await expect(r.closePeriod(ci(3, { revises: atb.utf8Hash('nope') }))).to.be.revertedWithCustomError(env.registry, 'RevisesNotLatest');
    await expect(r.closePeriod(ci(3, { prevCloseHash: ZERO }))).to.be.revertedWithCustomError(env.registry, 'PrevCloseRequired');
    await expect(r.closePeriod(ci(3, { prevCloseHash: h[1] }))).to.be.revertedWithCustomError(env.registry, 'PrevCloseNotOfPreviousPeriod');
    h.push(await close(3)); // Feb v2 carrying from Jan v2
    expect(await env.registry.isAffected(h[3])).to.equal(false);
    await expect(r.closePeriod(ci(4, { prevCloseHash: h[1] }))).to.be.revertedWithCustomError(env.registry, 'PrevCloseNotLatest');
    h.push(await close(4)); // Mar v1
    expect((await env.registry.closeOf(h[4])).prevCloseHash).to.equal(h[3]);
    expect((await env.registry.streamOf(1)).periodCount).to.equal(3n);
    await expect(r.closePeriod(ci(4))).to.be.revertedWithCustomError(env.registry, 'PeriodOutOfSequence');
  });

  it('a quantity-only stream rejects amounts and a trial balance root', async function () {
    const env = await deployAll();
    await registerUnits(env.auf, env.issuer, 1, B1, env.issuer.address);
    const input = { ...streamInput(J1, { auf: await env.auf.getAddress(), measurement: atb.MEASUREMENT['quantity-only'] }), unitOfAccount: ZERO };
    await env.registry.connect(env.issuer).openStream(input);
    const ci = closeInput(V1.closes[0], 1n, J1.stream.unit);
    await expect(env.registry.connect(env.issuer).closePeriod(ci)).to.be.revertedWithCustomError(env.registry, 'AmountsNotAllowed');
    await env.registry.connect(env.issuer).closePeriod({ ...ci, debitTotal: 0n, creditTotal: 0n, trialBalanceRoot: ZERO });
  });

  it('records reviews of a close by anyone, with validation and no duplicates', async function () {
    const { env, ci, close } = await openCase5();
    const r = env.registry.connect(env.issuer);
    const closeHash = await close(0);
    const review = { closeHash, kind: 2, conclusion: 1, scopeHash: atb.utf8Hash('scope'), reportHash: atb.utf8Hash('report'), reportURI: 'ipfs://review' };
    await expect(env.registry.connect(env.reviewer).review({ ...review, closeHash: atb.utf8Hash('unknown') })).to.be.revertedWithCustomError(env.registry, 'UnknownClose');
    await expect(env.registry.connect(env.reviewer).review({ ...review, kind: 0 })).to.be.revertedWithCustomError(env.registry, 'InvalidReviewKind');
    await expect(env.registry.connect(env.reviewer).review({ ...review, conclusion: 9 })).to.be.revertedWithCustomError(env.registry, 'InvalidReviewConclusion');
    await expect(env.registry.connect(env.reviewer).review({ ...review, reportHash: ZERO })).to.be.revertedWithCustomError(env.registry, 'ReportHashRequired');
    const id = await env.registry.connect(env.reviewer).review.staticCall(review);
    await expect(env.registry.connect(env.reviewer).review(review)).to.emit(env.registry, 'Reviewed').withArgs(id, closeHash, env.reviewer.address, 2, 1);
    await expect(env.registry.connect(env.reviewer).review(review)).to.be.revertedWithCustomError(env.registry, 'DuplicateReview');
    await env.registry.connect(env.other).review({ ...review, kind: 5, conclusion: 3 }); // a dissent by another party
    expect(await env.registry.reviewCount(closeHash)).to.equal(2n);
    expect(await env.registry.reviewAt(closeHash, 0)).to.equal(id);
    const stored = await env.registry.reviewOf(id);
    expect(stored.reviewer).to.equal(env.reviewer.address);
    expect(stored.reportURI).to.equal('ipfs://review');
    // the dissent changes neither the close nor the issuer's right to close the next period
    expect((await env.registry.closeOf(closeHash)).issuer).to.equal(env.issuer.address);
    await close(1);
  });
});

describe('ATBRegistry: authorization re-checked at every close (Section 4.2)', function () {
  // A commit-only stream on the periods of case 5; closes 0, 1 and 4 of the vector are periods 1, 2 and 3.
  async function openStream(kind, opener) {
    const env = await deployAll();
    const B5 = atb.utf8Hash('unit:agent-r');
    await registerUnits(env.auf, env.issuer, 1, B5, env.issuer.address);
    const auf = await env.auf.getAddress();
    if (kind === 'delegated-by-controller') await env.registry.connect(env.issuer).grantReporting(auf, 1, env[opener].address, true);
    const input = streamInput(J5, { auf, authorizationKind: atb.AUTHORIZATION[kind] });
    input.unit.unitId = 1;
    await env.registry.connect(env[opener]).openStream(input);
    const unit = { ...J5.stream.unit, unitId: 1 };
    const latest = new Map();
    const close = async (i, signer) => {
      const vc = V5.closes[i];
      const prev = vc.periodIndex === 1 ? ZERO : latest.get(vc.periodIndex - 1);
      const input2 = closeInput(vc, 1n, unit, { prevCloseHash: prev, revises: ZERO });
      const hash = await env.registry.connect(signer).closePeriod.staticCall(input2);
      await env.registry.connect(signer).closePeriod(input2);
      latest.set(vc.periodIndex, hash);
      return (await env.registry.closeOf(hash)).authorizationVerified;
    };
    return { env, auf, close };
  }

  it('kind 1: a close recorded while the issuer is not the controller is accepted and recorded as not verified', async function () {
    const { env, close } = await openStream('definition-controller', 'issuer');
    expect(await close(0, env.issuer)).to.equal(true);
    await env.auf.connect(env.issuer).setController(1, env.other.address);
    expect(await close(1, env.issuer)).to.equal(false);
    expect((await env.registry.streamOf(1)).authorizationVerified).to.equal(true); // the opening record is unchanged
    await env.auf.connect(env.other).setController(1, env.issuer.address);
    expect(await close(4, env.issuer)).to.equal(true);
  });

  it('kind 2: revoking the delegation makes the next close unverified, granting it again restores it', async function () {
    const { env, auf, close } = await openStream('delegated-by-controller', 'delegate');
    expect(await close(0, env.delegate)).to.equal(true);
    await env.registry.connect(env.issuer).grantReporting(auf, 1, env.delegate.address, false);
    expect(await close(1, env.delegate)).to.equal(false);
    await env.registry.connect(env.issuer).grantReporting(auf, 1, env.delegate.address, true);
    expect(await close(4, env.delegate)).to.equal(true);
  });

  it('setIssuer: a close by a new issuer the controller never approved is recorded as not verified', async function () {
    const { env, auf, close } = await openStream('delegated-by-controller', 'delegate');
    expect(await close(0, env.delegate)).to.equal(true);
    await env.registry.connect(env.delegate).setIssuer(1, env.other.address);
    expect(await close(1, env.other)).to.equal(false);
    await env.registry.connect(env.issuer).grantReporting(auf, 1, env.other.address, true);
    expect(await close(4, env.other)).to.equal(true);
  });

  it('kind 2: a grant made by a former controller does not verify after the Unit changes controller', async function () {
    const { env, auf, close } = await openStream('delegated-by-controller', 'delegate');
    expect(await close(0, env.delegate)).to.equal(true);
    await env.auf.connect(env.issuer).setController(1, env.other.address);
    expect(await env.registry.isReportingDelegate(auf, 1, env.delegate.address)).to.equal(false);
    expect(await close(1, env.delegate)).to.equal(false);
    // the former controller's grant cannot open a new stream either
    const input = streamInput(J5, { auf, authorizationKind: atb.AUTHORIZATION['delegated-by-controller'] });
    input.unit.unitId = 1;
    await expect(env.registry.connect(env.delegate).openStream(input)).to.be.revertedWithCustomError(env.registry, 'NotReportingDelegate');
    // the former controller can no longer grant; the new controller grants the same account
    await expect(env.registry.connect(env.issuer).grantReporting(auf, 1, env.delegate.address, true)).to.be.revertedWithCustomError(env.registry, 'NotDefinitionController');
    // the event names the controller that made the grant
    await expect(env.registry.connect(env.other).grantReporting(auf, 1, env.delegate.address, true))
      .to.emit(env.registry, 'ReportingGranted').withArgs(auf, 1, env.delegate.address, env.other.address, true);
    expect(await env.registry.isReportingDelegate(auf, 1, env.delegate.address)).to.equal(true);
    expect(await close(4, env.delegate)).to.equal(true);
    expect((await env.registry.streamOf(1)).authorizationVerified).to.equal(true); // the opening record is unchanged
  });

  it('kind 2: a grant is recorded under the controller that made it and counts again only if that account controls the Unit again', async function () {
    const { env, auf, close } = await openStream('delegated-by-controller', 'delegate');
    await env.auf.connect(env.issuer).setController(1, env.other.address);
    // the new controller's revocation does not touch the former controller's grant, which no longer counts anyway
    await env.registry.connect(env.other).grantReporting(auf, 1, env.delegate.address, false);
    expect(await close(0, env.delegate)).to.equal(false);
    await env.auf.connect(env.other).setController(1, env.issuer.address);
    expect(await env.registry.isReportingDelegate(auf, 1, env.delegate.address)).to.equal(true);
    expect(await close(1, env.delegate)).to.equal(true);
  });

  it('declared kinds are never recorded as verified', async function () {
    for (const kind of ['unit-definition-authority', 'external-document']) {
      const { env, close } = await openStream(kind, 'other');
      expect(await close(0, env.other)).to.equal(false);
    }
  });
});
