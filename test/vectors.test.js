'use strict';
// Identity of Tier A (off-chain replay, tools/lib/atb.js) and Tier B (ATBJournal): every acceptance case is
// replayed on chain and the roots, totals, posting hashes and close hashes must equal the vectors.
const { expect } = require('chai');
const fs = require('fs');
const path = require('path');
const { deployAll, replayCase, vector, IDS, atb } = require('./helpers');

const CASES = fs
  .readdirSync(path.join(__dirname, '..', 'assets', 'erc-8548', 'vectors', 'cases'))
  .filter((f) => f.endsWith('.journal.json'))
  .map((f) => f.replace('.journal.json', ''))
  .sort();

describe('Tier A == Tier B: vector replay', function () {
  for (const name of CASES) {
    it(`replays ${name} with identical roots and close hashes`, async function () {
      const env = await deployAll();
      const { v, streamId, chartId, closes } = await replayCase(name, env);
      expect(chartId).to.equal(IDS.chartId);
      expect(closes.length).to.equal(v.closes.length);
      for (const { vc, closeHash, seal } of closes) {
        expect(closeHash).to.equal(vc.closeHash);
        expect(seal.journalRoot).to.equal(vc.journalRoot);
        expect(seal.trialBalanceRoot).to.equal(vc.trialBalanceRoot);
        expect(seal.quantityRoot).to.equal(vc.quantityRoot);
        expect(seal.postingCount).to.equal(BigInt(vc.postingCount));
        expect(seal.debitTotal).to.equal(BigInt(vc.debitTotal));
        expect(seal.creditTotal).to.equal(BigInt(vc.creditTotal));
        const stored = await env.registry.closeOf(closeHash);
        expect(stored.version).to.equal(BigInt(vc.version));
        expect(stored.prevCloseHash).to.equal(vc.prevCloseHash);
        expect(stored.revises).to.equal(vc.revises);
        expect(stored.documentHash).to.equal(vc.documentHash);
        expect(stored.authorizationVerified).to.equal(vc.authorizationVerified);
      }
      // after the whole sequence, the affected flags match the resolver's view
      for (const { vc, closeHash } of closes) {
        expect(await env.registry.isAffected(closeHash)).to.equal(vc.affected);
      }
      // on-chain balances equal the last close's trial balance of its period
      const last = closes[closes.length - 1];
      for (const row of last.vc.trialBalance) {
        const acc = atb.accountId(row.account);
        expect(await env.journal.closingOf(streamId, last.vc.periodIndex, acc)).to.equal(BigInt(row.closing));
        const [debit, credit] = await env.journal.movementOf(streamId, last.vc.periodIndex, acc);
        expect(debit).to.equal(BigInt(row.debit));
        expect(credit).to.equal(BigInt(row.credit));
      }
      for (const q of last.vc.quantityRegister) {
        const row = await env.journal.quantityOf(streamId, last.vc.periodIndex, q.accountId, q.seriesId);
        expect(row.closing).to.equal(BigInt(q.closing));
        expect(row.inQty).to.equal(BigInt(q.in));
        expect(row.burnQty).to.equal(BigInt(q.burn));
      }
    });
  }

  it('interface ids match the vectors', async function () {
    const env = await deployAll();
    expect(await env.registry.supportsInterface(IDS.interfaces.IATBRegistry)).to.equal(true);
    expect(await env.journal.supportsInterface(IDS.interfaces.IATBJournal)).to.equal(true);
    expect(await env.registry.supportsInterface('0x01ffc9a7')).to.equal(true);
    expect(await env.journal.supportsInterface('0x01ffc9a7')).to.equal(true);
    expect(await env.registry.supportsInterface('0xffffffff')).to.equal(false);
  });

  it('computeCloseHash agrees with the resolver for every vector close', async function () {
    const env = await deployAll();
    for (const name of CASES) {
      const v = vector(name);
      for (const vc of v.closes) {
        const input = {
          streamId: BigInt(v.streamId), periodIndex: vc.periodIndex, periodStart: vc.periodStart, periodEnd: vc.periodEnd,
          prevCloseHash: vc.prevCloseHash, revises: vc.revises, unitVersion: vc.document.unitVersion, boundaryHash: vc.document.boundaryHash,
          policyId: vc.document.stream.policyId, journalRoot: vc.journalRoot, postingCount: vc.postingCount, trialBalanceRoot: vc.trialBalanceRoot,
          quantityRoot: vc.quantityRoot, debitTotal: BigInt(vc.debitTotal), creditTotal: BigInt(vc.creditTotal), activity: vc.activity,
          documentHash: vc.documentHash, closeURI: '',
        };
        expect(await env.registry.computeCloseHash(input, vc.version)).to.equal(vc.closeHash);
      }
    }
  });
});
