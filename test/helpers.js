'use strict';
const fs = require('fs');
const path = require('path');
const hre = require('hardhat');
const { ethers } = hre;
const atb = require('../tools/lib/atb');

const ASSETS = path.join(__dirname, '..', 'assets', 'erc-8548');
const ZERO = atb.ZERO;

const { chart: CHART, policies: POLICIES } = atb.loadProfiles(path.join(ASSETS, 'profiles'));
const POLICY = POLICIES.get(atb.DEFAULT_POLICY);
const policyIdOf = (j) => atb.policyId(atb.policyOf(j, POLICIES));
const IDS = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'ids.json'), 'utf8'));
const LOADED_CHART = atb.loadChart(CHART);

function vector(name) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', `${name}.expected.json`), 'utf8'));
}

function journal(name) {
  return JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${name}.journal.json`), 'utf8'));
}

const chartAccounts = () => LOADED_CHART.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags]);

async function deployAll() {
  const [deployer, issuer, other, reviewer, delegate] = await ethers.getSigners();
  const AUF = await ethers.getContractFactory('AUFUnitRegistry');
  const auf = await AUF.deploy();
  const { registry, journal: journalC } = await deployATB();
  return { deployer, issuer, other, reviewer, delegate, auf, registry, journal: journalC };
}

/** Deploys the three libraries and the linked ATBRegistry and ATBJournal. */
async function deployATB() {
  const lib = async (name) => (await (await ethers.getContractFactory(name)).deploy()).getAddress();
  const registryLogic = await lib('ATBRegistryLogic');
  const posting = await lib('ATBJournalPosting');
  const sealing = await lib('ATBJournalSealing');
  const Registry = await ethers.getContractFactory('ATBRegistry', { libraries: { ATBRegistryLogic: registryLogic } });
  const registry = await Registry.deploy();
  const Journal = await ethers.getContractFactory('ATBJournal', { libraries: { ATBJournalPosting: posting, ATBJournalSealing: sealing } });
  const journal = await Journal.deploy(await registry.getAddress());
  // Errors raised inside the linked libraries are not part of the contracts' own ABIs; attach them so that
  // reverts decode against the contract objects.
  const withLibraryErrors = async (contract, libNames) => {
    const abi = [...contract.interface.fragments.map((f) => JSON.parse(f.format('json')))];
    const seen = new Set(abi.filter((f) => f.type === 'error').map((f) => ethers.ErrorFragment.from(f).format('sighash')));
    for (const name of libNames) {
      const art = await hre.artifacts.readArtifact(name);
      for (const f of art.abi.filter((x) => x.type === 'error')) {
        const sig = ethers.ErrorFragment.from(f).format('sighash');
        if (!seen.has(sig)) { seen.add(sig); abi.push(f); }
      }
    }
    return new ethers.Contract(await contract.getAddress(), abi, contract.runner);
  };
  return {
    registry: await withLibraryErrors(registry, ['ATBRegistryLogic']),
    journal: await withLibraryErrors(journal, ['ATBJournalPosting', 'ATBJournalSealing', 'ATBRegistryLogic']),
    libraries: { registryLogic, posting, sealing },
  };
}

/** Registers units 1..unitId on the AUF registry; the last one carries `boundaryHash` under `controller`. */
async function registerUnits(auf, signer, unitId, boundaryHash, controller) {
  for (let i = 1; i <= unitId; i++) {
    const hash = i === unitId ? boundaryHash : atb.utf8Hash(`unit:padding-${i}`);
    const ctrl = i === unitId ? controller : signer.address;
    await auf.connect(signer).registerUnit(ctrl, hash, `ipfs://unit-${i}`, []);
  }
}

const bytes32Of = (v) => (/^0x[0-9a-fA-F]{64}$/.test(String(v)) ? v : atb.utf8Hash(String(v)));

function streamInput(j, { auf, journal, authorizationKind, basis, measurement }) {
  const st = j.stream;
  return {
    unit: { unitRegistry: auf, unitId: st.unit.unitId, unitVersion: st.unit.version, boundaryHash: bytes32Of(st.unit.boundaryHash) },
    basis: basis ?? atb.BASIS[st.basis],
    measurement: measurement ?? atb.MEASUREMENT[st.measurement],
    authorizationKind: authorizationKind ?? (st.authorization ? atb.AUTHORIZATION[st.authorization.kind] : 0),
    policyId: policyIdOf(j),
    unitOfAccount: st.unitOfAccount ? atb.denominationId(st.unitOfAccount) : ZERO,
    openedFrom: atb.toUnix(st.openedFrom),
    authorizationHash: st.authorization ? atb.utf8Hash(st.authorization.document) : ZERO,
    authorizationURI: st.authorization ? 'ipfs://authorization' : '',
    descriptorURI: `ipfs://stream/${j.case}`,
    journal: journal || ethers.ZeroAddress,
  };
}

function postingArg(vp) {
  const s = vp.struct;
  return {
    postingRef: s.postingRef,
    periodIndex: s.periodIndex,
    occurredAt: s.occurredAt,
    kind: s.kind,
    cashActivity: s.cashActivity,
    support: s.support,
    correctionRef: s.correctionRef,
    measurementHash: s.measurementHash,
    evidenceHash: s.evidenceHash,
    dimensionsHash: s.dimensionsHash,
    memoHash: s.memoHash,
    amounts: s.amounts.map((l) => ({ accountId: l.accountId, amount: BigInt(l.amount) })),
    quantities: s.quantities.map((l) => ({ accountId: l.accountId, seriesId: l.seriesId, quantity: BigInt(l.quantity), crossing: l.crossing })),
  };
}

function closeInput(vc, streamId, unit, overrides = {}) {
  return {
    streamId,
    periodIndex: vc.periodIndex,
    periodStart: vc.periodStart,
    periodEnd: vc.periodEnd,
    prevCloseHash: vc.prevCloseHash,
    revises: vc.revises,
    unitVersion: unit.version,
    boundaryHash: bytes32Of(unit.boundaryHash),
    policyId: vc.document ? vc.document.stream.policyId : atb.policyId(POLICY),
    journalRoot: vc.journalRoot,
    postingCount: vc.postingCount,
    trialBalanceRoot: vc.trialBalanceRoot,
    quantityRoot: vc.quantityRoot,
    debitTotal: BigInt(vc.debitTotal),
    creditTotal: BigInt(vc.creditTotal),
    activity: vc.activity,
    documentHash: vc.documentHash,
    closeURI: `ipfs://close/${vc.periodIndex}/${vc.version}`,
    ...overrides,
  };
}

/**
 * Opens padding observer streams so that the next stream gets `targetId`. Padding streams bind unit 1.
 */
async function padStreams(registry, auf, signer, targetId, paddingUnitBoundary) {
  const count = Number(await registry.streamCount());
  for (let i = count + 1; i < targetId; i++) {
    await registry.connect(signer).openStream({
      unit: { unitRegistry: await auf.getAddress(), unitId: 1, unitVersion: 1, boundaryHash: paddingUnitBoundary },
      basis: atb.BASIS.observer,
      measurement: atb.MEASUREMENT['quantity-only'],
      authorizationKind: 0,
      policyId: atb.policyId(POLICY),
      unitOfAccount: ZERO,
      openedFrom: 0,
      authorizationHash: ZERO,
      authorizationURI: '',
      descriptorURI: 'ipfs://padding',
      journal: ethers.ZeroAddress,
    });
  }
}

/**
 * Replays a case end to end on a fresh deployment: units, stream (with the vector's streamId), chart,
 * postings in sequence and the closes in the order the journal lists them. Returns the recorded closes.
 */
async function replayCase(name, env) {
  const j = journal(name);
  const v = vector(name);
  const { auf, registry, journal: journalC, issuer } = env;
  const unitId = j.stream.unit.unitId;
  const boundary = bytes32Of(j.stream.unit.boundaryHash);
  const padding = atb.utf8Hash('unit:padding-1');
  // units: 1..unitId, the padding unit 1 is reused by padding streams when unitId > 1
  if (unitId === 1) await registerUnits(auf, issuer, 1, boundary, issuer.address);
  else {
    await registerUnits(auf, issuer, unitId, boundary, issuer.address);
  }
  const paddingBoundary = unitId === 1 ? boundary : padding;
  await padStreams(registry, auf, issuer, Number(v.streamId), paddingBoundary);
  const aufAddr = await auf.getAddress();
  const delegated = j.stream.authorization && j.stream.authorization.kind === 'delegated-by-controller';
  // the controller (issuer signer) grants a delegate, who opens and runs a delegated stream
  let actor = delegated ? env.delegate : issuer;
  let controller = issuer; // the Unit's Definition Controller; changed by the controller-changed event of case 7
  if (delegated) await registry.connect(issuer).grantReporting(aufAddr, unitId, actor.address, true);
  const input = streamInput(j, { auf: aufAddr, journal: await journalC.getAddress() });
  await registry.connect(actor).openStream(input);
  const streamId = BigInt(v.streamId);
  if ((await registry.streamCount()) !== streamId) throw new Error(`stream id mismatch for ${name}`);
  const chartId = await journalC.registerChart.staticCall(chartAccounts());
  await journalC.registerChart(chartAccounts());
  await journalC.connect(actor).initStream(streamId, chartId);

  let posted = 0;
  const postUpTo = async (n) => {
    for (; posted < n; posted++) {
      const vp = v.postings[posted];
      const tx = await journalC.connect(actor).post(streamId, postingArg(vp));
      const rc = await tx.wait();
      const ev = rc.logs.map((l) => { try { return journalC.interface.parseLog(l); } catch { return null; } }).find((e) => e && e.name === 'Posted');
      if (ev.args.postingHash !== vp.postingHash) throw new Error(`posting hash mismatch at ${vp.ref}: ${ev.args.postingHash} vs ${vp.postingHash}`);
    }
  };
  const closes = [];
  let vi = 0;
  for (const spec of j.closes) {
    if (spec.authorizationEvent) {
      // Section 4.2: the events of cases 6 and 7, played with the signers of the test environment
      if (spec.authorizationEvent === 'revoke-delegation') await registry.connect(controller).grantReporting(aufAddr, unitId, actor.address, false);
      else if (spec.authorizationEvent === 'grant-delegation') await registry.connect(controller).grantReporting(aufAddr, unitId, actor.address, true);
      else if (spec.authorizationEvent === 'rotate-issuer') {
        await registry.connect(actor).setIssuer(streamId, env.other.address);
        actor = env.other;
      } else if (spec.authorizationEvent === 'controller-changed') {
        const next = controller === issuer ? env.reviewer : issuer;
        await auf.connect(controller).setController(unitId, next.address);
        controller = next;
      } else throw new Error(`unknown authorization event ${spec.authorizationEvent}`);
      continue;
    }
    if (spec.openRevision) {
      await postUpTo(spec.cutoff ?? posted);
      await journalC.connect(actor).openRevision(streamId, spec.openRevision);
      continue;
    }
    const vc = v.closes[vi++];
    await postUpTo(vc.cutoff);
    const ci = closeInput(vc, streamId, j.stream.unit);
    const closeHash = await registry.connect(actor).closePeriod.staticCall(ci);
    await registry.connect(actor).closePeriod(ci);
    const seal = await journalC.sealOf(streamId, vc.periodIndex); // the seal as it stands right after this close
    closes.push({ vc, ci, closeHash, seal });
  }
  return { j, v, streamId, chartId, closes };
}

module.exports = { ZERO, CHART, POLICY, POLICIES, IDS, LOADED_CHART, vector, journal, chartAccounts, deployAll, deployATB, registerUnits, bytes32Of, streamInput, postingArg, closeInput, padStreams, replayCase, atb };
