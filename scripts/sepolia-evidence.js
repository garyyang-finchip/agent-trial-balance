'use strict';
// Sepolia evidence run of the Agent Trial Balance reference implementation.
//
//   npx hardhat run scripts/sepolia-evidence.js --network sepolia     (SEPOLIA_RPC_URL and DEPLOYER_PK set)
//   npx hardhat run scripts/sepolia-evidence.js --network hardhat     (rehearsal on the in-process chain)
//
// Steps: deploy ATBRegistry and ATBJournal; register the FOGA Unit on the ERC-8454 Unit Registry with the
// deployer as Definition Controller (on the rehearsal chain a vendored registry is deployed first); open a Self
// stream (authorization kind 1) bound to the journal; register the Base Chart v1; replay acceptance case 1
// (sponsor-settled bill) posting by posting; close period 1 with the roots the resolver computed off chain and
// check that the chain's close hash equals the resolver's; record a recomputation review from a second key;
// publish the close as an ERC-8454 extension assertion. Everything is written to deployments/<network>.json.
const fs = require('fs');
const path = require('path');
const hre = require('hardhat');
const { ethers } = hre;
const atb = require('../tools/lib/atb');

const ROOT = path.join(__dirname, '..');
const ASSETS = path.join(ROOT, 'assets', 'erc-8548');
const AUF_UNIT_REGISTRY_SEPOLIA = '0xE4EcAf6f87A700962f33AAa1A8f4B8e02FA180f8';
const AUF_ASSERTION_REGISTRY_SEPOLIA = '0xC4f30AfAFFC9E5a7bDEd58c411B87ABe3FBbEd00';
const EXTENSION_PROFILE = 'x:finchtech.ai:atb:period-close@1';

const chart = JSON.parse(fs.readFileSync(path.join(ASSETS, 'profiles', 'base-chart-v1.json'), 'utf8'));
const policy = JSON.parse(fs.readFileSync(path.join(ASSETS, 'profiles', 'base-policy-usd-accrual.json'), 'utf8'));
const loaded = atb.loadChart(chart);
const str = (o) => JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

async function main() {
  const network = hre.network.name;
  const [deployer] = await ethers.getSigners();
  const live = network === 'sepolia';
  const record = { network, chainId: Number((await ethers.provider.getNetwork()).chainId), deployer: deployer.address, startedAt: new Date().toISOString(), txs: [] };
  const log = (m) => console.log(m);
  const send = async (label, promise) => {
    const tx = await promise;
    const rc = await tx.wait();
    record.txs.push({ label, hash: rc.hash, block: rc.blockNumber, gasUsed: rc.gasUsed.toString() });
    log(`  ${label}: ${rc.hash} (block ${rc.blockNumber}, gas ${rc.gasUsed})`);
    return rc;
  };

  // 1. ERC-8454 Unit Registry
  let aufAddr = process.env.ATB_AUF_REGISTRY || (live ? AUF_UNIT_REGISTRY_SEPOLIA : null);
  if (!aufAddr) {
    const AUF = await ethers.getContractFactory('AUFUnitRegistry');
    const auf = await AUF.deploy();
    await auf.waitForDeployment();
    aufAddr = await auf.getAddress();
    log(`rehearsal: vendored AUFUnitRegistry at ${aufAddr}`);
  }
  const auf = await ethers.getContractAt('assets/erc-8548/contracts/interfaces/IAUFUnitRegistry.sol:IAUFUnitRegistry', aufAddr);
  record.unitRegistry = aufAddr;

  // 2. ATB contracts
  const lib = async (name) => { const c = await (await ethers.getContractFactory(name)).deploy(); await c.waitForDeployment(); return c.getAddress(); };
  record.libraries = { ATBRegistryLogic: await lib('ATBRegistryLogic'), ATBJournalPosting: await lib('ATBJournalPosting'), ATBJournalSealing: await lib('ATBJournalSealing') };
  const Registry = await ethers.getContractFactory('ATBRegistry', { libraries: { ATBRegistryLogic: record.libraries.ATBRegistryLogic } });
  const registry = await Registry.deploy();
  await registry.waitForDeployment();
  const Journal = await ethers.getContractFactory('ATBJournal', { libraries: { ATBJournalPosting: record.libraries.ATBJournalPosting, ATBJournalSealing: record.libraries.ATBJournalSealing } });
  const journal = await Journal.deploy(await registry.getAddress());
  await journal.waitForDeployment();
  record.registry = await registry.getAddress();
  record.journal = await journal.getAddress();
  log(`libraries ${JSON.stringify(record.libraries)}\nATBRegistry ${record.registry}\nATBJournal ${record.journal}`);

  // 3. the FOGA Unit: a minimal ERC-8454 Unit Definition with the deployer as reporting authority
  const definition = {
    auf: '1.0',
    kind: 'unit-definition',
    unit: { name: 'FOGA reference agent (Agent Trial Balance evidence)', summary: 'One running agent with one settlement wallet, one model-provider account and a sponsor.', tags: ['agent', 'atb-evidence'] },
    elements: [{ kind: 'agent', ref: `eip155:${record.chainId}:${deployer.address}` }],
    relations: [],
    ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }],
    authorities: [{ role: 'definition-controller', account: `eip155:${record.chainId}:${deployer.address}` }, { role: 'financial-reporting', account: `eip155:${record.chainId}:${deployer.address}` }],
    validity: { from: '2026-11-01T00:00:00Z' },
  };
  const boundaryHash = atb.canonicalHash(definition);
  const unitCountBefore = await auf.unitCount();
  await send('registerUnit', auf.connect(deployer).registerUnit(deployer.address, boundaryHash, 'ipfs://atb-evidence/unit-definition.json', []));
  const unitId = unitCountBefore + 1n;
  record.unit = { unitId: unitId.toString(), version: 1, boundaryHash, definition };
  log(`Unit ${unitId} registered with boundary ${boundaryHash}`);

  // 4. the journal for case 1, bound to the real Unit
  const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', 'case-1-foga-sponsor-paid.journal.json'), 'utf8'));
  journalDoc.stream.unit = { registry: aufAddr, unitId: Number(unitId), version: 1, boundaryHash };
  const streamId = (await registry.streamCount()) + 1n;
  journalDoc.stream.streamId = Number(streamId);
  const authorization = {
    atb: '1.0', kind: 'reporting-authorization',
    unit: { registry: aufAddr, unitId: Number(unitId), version: 1, boundaryHash },
    authorizationKind: 'definition-controller',
    issuer: `eip155:${record.chainId}:${deployer.address}`,
    grantedBy: 'Unit Definition version 1, authorities: financial-reporting',
    scope: 'All rights and obligations of the Unit Definition version 1.',
    validFrom: '2026-11-01T00:00:00Z',
  };
  const authorizationHash = atb.canonicalHash(authorization);
  const res = atb.resolveJournal(journalDoc, { chart, policy });
  if (res.violations.length) throw new Error('journal violations: ' + str(res.violations));
  const close = res.closes[0];

  // 5. stream, chart, binding
  await send('openStream', registry.connect(deployer).openStream({
    unit: { unitRegistry: aufAddr, unitId, unitVersion: 1, boundaryHash },
    basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION['definition-controller'],
    policyId: atb.policyId(policy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
    authorizationHash, authorizationURI: 'ipfs://atb-evidence/authorization.json', descriptorURI: 'ipfs://atb-evidence/stream.json', journal: record.journal,
  }));
  const accounts = loaded.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags]);
  const chartId = await journal.registerChart.staticCall(accounts);
  await send('registerChart', journal.connect(deployer).registerChart(accounts));
  await send('initStream', journal.connect(deployer).initStream(streamId, chartId));
  record.stream = { streamId: streamId.toString(), chartId, policyId: atb.policyId(policy), authorizationHash, authorization };

  // 6. postings
  record.postings = [];
  for (const p of res.postings) {
    const s = p.struct;
    const arg = {
      postingRef: s.postingRef, periodIndex: s.periodIndex, occurredAt: s.occurredAt, kind: s.kind, cashActivity: s.cashActivity, support: s.support,
      correctionRef: s.correctionRef, measurementHash: s.measurementHash, evidenceHash: s.evidenceHash, dimensionsHash: s.dimensionsHash, memoHash: s.memoHash,
      amounts: s.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
      quantities: s.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
    };
    const rc = await send(`post ${p.ref}`, journal.connect(deployer).post(streamId, arg));
    const ev = rc.logs.map((l) => { try { return journal.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === 'Posted');
    if (ev.args.postingHash !== p.hash) throw new Error(`posting hash mismatch at ${p.ref}`);
    record.postings.push({ ref: p.ref, postingHash: p.hash });
  }

  // 7. close period 1 with the resolver's roots; the chain recomputes and must agree
  const f = close.fields;
  const closeInput = {
    streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
    unitVersion: 1, boundaryHash, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
    quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
    closeURI: 'ipfs://atb-evidence/period-close-1.json',
  };
  const closeHash = await registry.connect(deployer).closePeriod.staticCall(closeInput);
  if (closeHash !== close.closeHash) throw new Error(`close hash mismatch: chain ${closeHash}, resolver ${close.closeHash}`);
  await send('closePeriod 1', registry.connect(deployer).closePeriod(closeInput));
  const seal = await journal.sealOf(streamId, 1);
  record.close = { closeHash, documentHash: close.documentHash, journalRoot: seal.journalRoot, trialBalanceRoot: seal.trialBalanceRoot, quantityRoot: seal.quantityRoot, debitTotal: seal.debitTotal.toString(), creditTotal: seal.creditTotal.toString(), statements: close.document.statements, indicators: close.document.indicators };
  log(`close 1 = ${closeHash} (chain and resolver agree)`);

  // 8. a recomputation review from a second key
  const reviewerWallet = process.env.REVIEWER_PK ? new ethers.Wallet(process.env.REVIEWER_PK, ethers.provider) : ethers.Wallet.createRandom().connect(ethers.provider);
  const fund = await deployer.sendTransaction({ to: reviewerWallet.address, value: ethers.parseEther(live ? '0.003' : '1') });
  await fund.wait();
  const review = {
    atb: '1.0', kind: 'review', closeHash, closeVersion: 1, reviewer: `eip155:${record.chainId}:${reviewerWallet.address}`, reviewKind: 'recomputation', conclusion: 'consistent',
    scope: { claims: ['amount', 'classification'], periods: [1], sources: ['the published journal'], notCovered: ['sponsor letter'] },
    procedures: ['Replayed the six postings; roots and totals equal the close.'],
    findings: [{ claim: 'amount', result: 'consistent' }, { claim: 'classification', result: 'consistent' }],
  };
  const reviewInput = { closeHash, kind: 2, conclusion: 1, scopeHash: atb.canonicalHash(review.scope), reportHash: atb.canonicalHash(review), reportURI: 'ipfs://atb-evidence/review-1.json' };
  const reviewId = await registry.connect(reviewerWallet).review.staticCall(reviewInput);
  await send('review', registry.connect(reviewerWallet).review(reviewInput));
  record.review = { reviewId, reviewer: reviewerWallet.address, report: review };

  // 9. publish the close as an ERC-8454 extension assertion (live chain only; the rehearsal has no assertion registry)
  const assertionRegistry = process.env.ATB_AUF_ASSERTION_REGISTRY || (live ? AUF_ASSERTION_REGISTRY_SEPOLIA : null);
  if (assertionRegistry) {
    const abi = ['function assertStatement((uint8 kind,uint256 unitId,uint32 version,bytes32 profileId,bytes32 contentHash,string contentURI,uint64 validFrom,uint64 validUntil,bytes32 supersedes,bytes payload) input) returns (bytes32)'];
    const ar = new ethers.Contract(assertionRegistry, abi, deployer);
    const input = { kind: 4, unitId, version: 1, profileId: atb.utf8Hash(EXTENSION_PROFILE), contentHash: closeHash, contentURI: 'ipfs://atb-evidence/period-close-1.json', validFrom: 0, validUntil: 0, supersedes: ethers.ZeroHash, payload: '0x' };
    const assertionId = await ar.assertStatement.staticCall(input);
    await send('assertStatement (ERC-8454 extension)', ar.assertStatement(input));
    record.assertion = { registry: assertionRegistry, assertionId, profile: EXTENSION_PROFILE, profileId: atb.utf8Hash(EXTENSION_PROFILE) };
  }

  record.finishedAt = new Date().toISOString();
  fs.mkdirSync(path.join(ROOT, 'deployments'), { recursive: true });
  const out = path.join(ROOT, 'deployments', `${network}.json`);
  fs.writeFileSync(out, str(record) + '\n');
  fs.writeFileSync(path.join(ROOT, 'deployments', `${network}.period-close-1.json`), str(close.document) + '\n');
  log(`record written to ${out}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
