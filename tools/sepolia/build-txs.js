#!/usr/bin/env node
'use strict';
// Builds and signs the transactions of the Agent Trial Balance Sepolia evidence run offline, for broadcast
// through any JSON-RPC endpoint (eth_sendRawTransaction). Same steps as scripts/sepolia-evidence.js, in two phases:
//
//   phase A: deploy the three libraries, ATBRegistry and ATBJournal(registry), register the evidence Unit on the live ERC-8454
//            Unit Registry (the Unit id is read from the receipt afterwards)
//   phase B: open the stream, register the Base Chart v1, bind it, post the six postings of case 1, close
//            period 1, fund the reviewer, record the review, publish the ERC-8454 extension assertion
//
//   phase C (revision 1): on the deployed registry and journal, open one stream per acceptance case and replay its postings,
//            revisions and closes under the case's policy; publish the first close of the first case as an ERC-8454 assertion
//
//   node tools/sepolia/build-txs.js --phase A --deployer-key <file> --nonce 0 --first-nonce 0 --gas <json> [--max-fee-gwei 2]
//   node tools/sepolia/build-txs.js --phase B --deployer-key <file> --reviewer-key <file> --nonce 6 --first-nonce 0 --unit-id 32 --gas <json>
//   node tools/sepolia/build-txs.js --phase C0 --deployer-key <file> --nonce 18 --gas <json>     (registers the revision 1 Unit)
//   node tools/sepolia/build-txs.js --phase C --deployer-key <file> --nonce 19 --first-nonce 0 --unit-id <id> --first-stream 2 \
//        --cases case-4d-partial-disposal-fifo,case-5b-next-period-while-affected --gas <json> [--assert] [--skip-open] [--open-only]
//   node tools/sepolia/build-txs.js --phase D --deployer-key <file> --reviewer-key <file> --issuer-b-key <file> --nonce 44 \
//        --first-nonce 44 --reviewer-nonce 1 --unit-id 33 --gas <json>
//   (--skip-deploy signs from registerChart onward when the five contracts are already deployed from --first-nonce)
//   phase D (revision 2): deploy the five contracts again, register the chart, and replay case 6 on Unit 33 with the
//            deployer as Definition Controller, the reviewer key as the delegate and the issuer-b key as the rotated issuer
//   node tools/sepolia/build-txs.js --phase E0 --deployer-key <file> --nonce 56 --gas <json>     (registers the revision 3 Unit)
//   node tools/sepolia/build-txs.js --phase E --deployer-key <file> --reviewer-key <file> --controller-b-key <file> --nonce 57 \
//        --first-nonce 57 --reviewer-nonce 11 --controller-b-nonce 0 --unit-id <id> --gas <json>
//   phase E (revision 3): deploy the five contracts again, register the chart, and replay case 7 on the revision 3 Unit:
//            the deployer grants the reviewer key, which opens the stream; after the first close the deployer hands the
//            Unit to the controller-b key, which later grants the same reviewer key
//   node tools/sepolia/build-txs.js --phase F0 --deployer-key <file> --nonce 77 --gas <json>     (registers the two revision 4 Units)
//   node tools/sepolia/build-txs.js --phase F --deployer-key <file> --reviewer-key <file> --nonce 79 --first-nonce 79 \
//        --reviewer-nonce 19 --buyer-unit <id> --provider-unit <id> --gas <json> [--fund-reviewer 0.02]
//   phase F (revision 4): deploy the five contracts again (ReportingGranted names the controller), register the chart;
//            the deployer, Definition Controller of the buyer Unit, grants the reviewer key, which opens stream 1 under
//            kind 2 and replays case 8a; the deployer opens stream 2 on the provider Unit under kind 1 and replays case 8b
//   (--skip-open when the stream is already open, --open-only to open it and stop, so that the next stream id can be
//    read from the receipt before the postings are signed; --assert publishes the first close of the first case)
//
// Phase B reproduces the run of 2026-12-06 and uses the policy in force then (deployments/sepolia/policy-v0.1.json).
//
// --gas is a JSON object of gas limits by step label (taken from live eth_estimateGas plus a margin).
// Output: JSON with the signed raw transactions, their hashes and the expected values the run must reproduce.
const fs = require('fs');
const path = require('path');
const { ethers } = require('ethers');
const atb = require('../lib/atb');

const ROOT = path.join(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'assets', 'erc-8548');
const ART = path.join(ROOT, 'artifacts', 'assets', 'erc-8548', 'contracts');
const AUF_UNIT_REGISTRY = '0xE4EcAf6f87A700962f33AAa1A8f4B8e02FA180f8';
const AUF_ASSERTION_REGISTRY = '0xC4f30AfAFFC9E5a7bDEd58c411B87ABe3FBbEd00';
const EXTENSION_PROFILE = 'x:finchtech.ai:atb:period-close@1';
const CHAIN_ID = 11155111n;

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phase = arg('--phase', 'A');
const deployer = new ethers.Wallet(JSON.parse(fs.readFileSync(arg('--deployer-key'), 'utf8')).privateKey);
const reviewer = arg('--reviewer-key') ? new ethers.Wallet(JSON.parse(fs.readFileSync(arg('--reviewer-key'), 'utf8')).privateKey) : null;
const issuerB = arg('--issuer-b-key') ? new ethers.Wallet(JSON.parse(fs.readFileSync(arg('--issuer-b-key'), 'utf8')).privateKey) : null;
const controllerB = arg('--controller-b-key') ? new ethers.Wallet(JSON.parse(fs.readFileSync(arg('--controller-b-key'), 'utf8')).privateKey) : null;
const nonce0 = Number(arg('--nonce', '0'));
const gas = JSON.parse(arg('--gas', '{}'));
const maxFee = ethers.parseUnits(arg('--max-fee-gwei', '2'), 'gwei');
const prio = ethers.parseUnits(arg('--priority-gwei', '0.001'), 'gwei');
const defaultGas = BigInt(arg('--default-gas', '3000000'));

const artifact = (name, sub = '') => JSON.parse(fs.readFileSync(path.join(ART, sub, `${name}.sol`, `${name}.json`), 'utf8'));
const Registry = artifact('ATBRegistry');
const Journal = artifact('ATBJournal');
const iReg = new ethers.Interface(Registry.abi);
const iJou = new ethers.Interface(Journal.abi);
const iAuf = new ethers.Interface(artifact('IAUFUnitRegistry', 'interfaces').abi);
const iAr = new ethers.Interface(['function assertStatement((uint8 kind,uint256 unitId,uint32 version,bytes32 profileId,bytes32 contentHash,string contentURI,uint64 validFrom,uint64 validUntil,bytes32 supersedes,bytes payload) input) returns (bytes32)']);

const { chart, policies } = atb.loadProfiles(path.join(ASSETS, 'profiles'));
const policy = phase === 'B' ? JSON.parse(fs.readFileSync(path.join(ROOT, 'deployments', 'sepolia', 'policy-v0.1.json'), 'utf8')) : policies.get(atb.DEFAULT_POLICY);
const loaded = atb.loadChart(chart);
const plain = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));

// deployment order from --first-nonce: ATBRegistryLogic, ATBJournalPosting, ATBJournalSealing, ATBRegistry, ATBJournal
const firstNonce = Number(arg('--first-nonce', '0'));
const at = (k) => ethers.getCreateAddress({ from: deployer.address, nonce: firstNonce + k });
const libAddr = { ATBRegistryLogic: at(0), ATBJournalPosting: at(1), ATBJournalSealing: at(2) };
const registryAddr = arg('--registry', at(3));
const journalAddr = arg('--journal', at(4));

/** Replaces the library placeholders of an artifact's bytecode with the given addresses. */
function link(art) {
  let hex = art.bytecode.slice(2);
  for (const file of Object.keys(art.linkReferences || {})) {
    for (const [name, refs] of Object.entries(art.linkReferences[file])) {
      const addr = libAddr[name].slice(2).toLowerCase();
      for (const { start, length } of refs) hex = hex.slice(0, start * 2) + addr + hex.slice((start + length) * 2);
    }
  }
  if (hex.includes('__')) throw new Error('unlinked placeholder left in ' + art.contractName);
  return '0x' + hex;
}

const definition = {
  auf: '1.0',
  kind: 'unit-definition',
  unit: { name: 'FOGA reference agent (Agent Trial Balance evidence)', summary: 'One running agent with one settlement wallet, one model-provider account and a sponsor.', tags: ['agent', 'atb-evidence'] },
  elements: [{ kind: 'agent', ref: `eip155:11155111:${deployer.address}` }],
  relations: [],
  ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }],
  authorities: [{ role: 'definition-controller', account: `eip155:11155111:${deployer.address}` }, { role: 'financial-reporting', account: `eip155:11155111:${deployer.address}` }],
  validity: { from: '2026-11-01T00:00:00Z' },
};
// revision 1 runs on a Unit of its own whose definition is valid from the first period the cases report
const definitionR1 = {
  auf: '1.0',
  kind: 'unit-definition',
  unit: { name: 'ATB revision 1 evidence agent', summary: 'One running agent with one settlement wallet; its books exercise the lot table and the finality rules of the Agent Trial Balance.', tags: ['agent', 'atb-evidence'] },
  elements: [{ kind: 'agent', ref: `eip155:11155111:${deployer.address}` }],
  relations: [],
  ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }],
  authorities: [{ role: 'definition-controller', account: `eip155:11155111:${deployer.address}` }, { role: 'financial-reporting', account: `eip155:11155111:${deployer.address}` }],
  validity: { from: '2026-01-01T00:00:00Z' },
};
// revision 3 runs on a Unit of its own, because the run hands the Unit to a second controller
const definitionR3 = {
  auf: '1.0',
  kind: 'unit-definition',
  unit: { name: 'ATB revision 3 evidence agent', summary: 'One running agent with one settlement wallet, reported by a delegate; control of the Unit passes to a second controller during the run.', tags: ['agent', 'atb-evidence'] },
  elements: [{ kind: 'agent', ref: `eip155:11155111:${deployer.address}` }],
  relations: [],
  ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }],
  authorities: [{ role: 'definition-controller', account: `eip155:11155111:${deployer.address}` }],
  validity: { from: '2026-01-01T00:00:00Z' },
};
// revision 4 runs case 8 on two Units of its own: the buyer of the metered service and its provider
const definitionR4Buyer = {
  auf: '1.0',
  kind: 'unit-definition',
  unit: { name: 'ATB revision 4 evidence agent, buyer of metered compute', summary: 'One running agent with one settlement wallet that buys GPU compute metered in GPU-seconds and settled from escrow; its books are kept by a delegate of the controller.', tags: ['agent', 'atb-evidence'] },
  elements: [{ kind: 'agent', ref: `eip155:11155111:${deployer.address}` }],
  relations: [],
  ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }, { id: 'compute', direction: 'in', class: 'capacity' }],
  authorities: [{ role: 'definition-controller', account: `eip155:11155111:${deployer.address}` }],
  validity: { from: '2026-01-01T00:00:00Z' },
};
const definitionR4Provider = {
  auf: '1.0',
  kind: 'unit-definition',
  unit: { name: 'ATB revision 4 evidence provider of metered compute', summary: 'A compute provider that sells GPU-seconds metered per order and is paid from escrow after the dispute window.', tags: ['provider', 'atb-evidence'] },
  elements: [{ kind: 'agent', ref: `eip155:11155111:${deployer.address}` }],
  relations: [],
  ports: [{ id: 'settlement', direction: 'inout', class: 'funds' }, { id: 'compute', direction: 'out', class: 'capacity' }],
  authorities: [{ role: 'definition-controller', account: `eip155:11155111:${deployer.address}` }, { role: 'financial-reporting', account: `eip155:11155111:${deployer.address}` }],
  validity: { from: '2026-01-01T00:00:00Z' },
};
const useR1 = phase === 'C0' || phase === 'C' || phase === 'D';
const useR3 = phase === 'E0' || phase === 'E';
const useR4 = phase === 'F0' || phase === 'F';
const unitDefinition = useR4 ? definitionR4Buyer : useR3 ? definitionR3 : useR1 ? definitionR1 : definition;
const boundaryHash = atb.canonicalHash(unitDefinition);

const out = { phase, deployer: deployer.address, libraries: libAddr, registry: registryAddr, journal: journalAddr, unitRegistry: AUF_UNIT_REGISTRY, assertionRegistry: AUF_ASSERTION_REGISTRY, boundaryHash, definition: unitDefinition, txs: [] };
if (useR4) out.provider = { boundaryHash: atb.canonicalHash(definitionR4Provider), definition: definitionR4Provider };

/** Signs the postings and closes of a journal on one stream; `spec.authorizationEvent` entries are not expected here. */
async function replay(wallet, nextNonce, streamId, name, res, journalDoc, unitBoundary, uriBase) {
  let posted = 0;
  let ci = 0;
  for (const spec of journalDoc.closes) {
    if (spec.authorizationEvent || spec.openRevision) throw new Error(`unexpected step in ${name}`);
    for (; posted < spec.cutoff; posted++) {
      const s2 = res.postings[posted].struct;
      await sign(wallet, `post ${res.postings[posted].ref}`, nextNonce(), journalAddr, iJou.encodeFunctionData('post', [streamId, {
        postingRef: s2.postingRef, periodIndex: s2.periodIndex, occurredAt: s2.occurredAt, kind: s2.kind, cashActivity: s2.cashActivity, support: s2.support,
        correctionRef: s2.correctionRef, measurementHash: s2.measurementHash, evidenceHash: s2.evidenceHash, dimensionsHash: s2.dimensionsHash, memoHash: s2.memoHash,
        amounts: s2.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
        quantities: s2.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
      }]));
    }
    const c = res.closes[ci++];
    const f = c.fields;
    await sign(wallet, `closePeriod ${streamId}/${c.periodIndex}`, nextNonce(), registryAddr, iReg.encodeFunctionData('closePeriod', [{
      streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
      unitVersion: 1, boundaryHash: unitBoundary, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
      quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
      closeURI: `${uriBase}/${name}/close-${c.periodIndex}-v${c.version}.json`,
    }]));
  }
}

async function sign(wallet, label, nonce, to, data, value = 0n) {
  const tx = { type: 2, chainId: CHAIN_ID, nonce, to, data, value, gasLimit: BigInt(gas[label] || defaultGas), maxFeePerGas: maxFee, maxPriorityFeePerGas: prio };
  const raw = await wallet.signTransaction(tx);
  out.txs.push({ label, from: wallet.address, nonce, to, gasLimit: tx.gasLimit.toString(), hash: ethers.keccak256(raw), raw, unsigned: { to, data, value: '0x' + value.toString(16), from: wallet.address } });
}

async function main() {
  let n = nonce0;
  if (phase === 'A') {
    for (const name of ['ATBRegistryLogic', 'ATBJournalPosting', 'ATBJournalSealing']) {
      await sign(deployer, `deploy ${name}`, n++, null, artifact(name, 'libraries').bytecode);
    }
    await sign(deployer, 'deploy ATBRegistry', n++, null, link(Registry));
    const jdata = ethers.concat([link(Journal), ethers.AbiCoder.defaultAbiCoder().encode(['address'], [registryAddr])]);
    await sign(deployer, 'deploy ATBJournal', n++, null, jdata);
    await sign(deployer, 'registerUnit', n++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('registerUnit', [deployer.address, boundaryHash, 'ipfs://atb-evidence/unit-definition.json', []]));
  } else if (phase === 'D') {
    const unitId = BigInt(arg('--unit-id'));
    let nd = n;
    let nr = Number(arg('--reviewer-nonce'));
    let nb = Number(arg('--issuer-b-nonce', '0'));
    if (!args.includes('--skip-deploy')) {
      for (const name of ['ATBRegistryLogic', 'ATBJournalPosting', 'ATBJournalSealing']) await sign(deployer, `deploy ${name}`, nd++, null, artifact(name, 'libraries').bytecode);
      await sign(deployer, 'deploy ATBRegistry', nd++, null, link(Registry));
      await sign(deployer, 'deploy ATBJournal', nd++, null, ethers.concat([link(Journal), ethers.AbiCoder.defaultAbiCoder().encode(['address'], [registryAddr])]));
    }
    await sign(deployer, 'registerChart', nd++, journalAddr, iJou.encodeFunctionData('registerChart', [loaded.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags])]));
    await sign(deployer, 'fund reviewer', nd++, reviewer.address, '0x', ethers.parseEther('0.05'));
    await sign(deployer, 'fund issuer-b', nd++, issuerB.address, '0x', ethers.parseEther('0.05'));
    const auth = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash },
      authorizationKind: 'delegated-by-controller',
      issuer: `eip155:11155111:${reviewer.address}`,
      grantedBy: `grantReporting by the Definition Controller eip155:11155111:${deployer.address}`,
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-08-01T00:00:00Z',
    };
    const authorizationHash = atb.canonicalHash(auth);
    const name = 'case-6-delegation-lapses';
    const streamId = 1n;
    const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${name}.journal.json`), 'utf8'));
    journalDoc.stream.unit = { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash };
    journalDoc.stream.streamId = 1;
    journalDoc.stream.authorization = { kind: 'delegated-by-controller', document: 'ipfs://atb-evidence/r2/authorization.json' };
    const casePolicy = atb.policyOf(journalDoc, policies);
    const res = atb.resolveJournal(journalDoc, { chart, policy: casePolicy });
    if (res.violations.length) throw new Error(`violations ${JSON.stringify(res.violations)}`);
    await sign(deployer, 'grantReporting reviewer', nd++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, unitId, reviewer.address, true]));
    await sign(reviewer, 'openStream 1 (case 6, kind 2)', nr++, registryAddr, iReg.encodeFunctionData('openStream', [{
      unit: { unitRegistry: AUF_UNIT_REGISTRY, unitId, unitVersion: 1, boundaryHash },
      basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION['delegated-by-controller'],
      policyId: atb.policyId(casePolicy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
      authorizationHash, authorizationURI: 'ipfs://atb-evidence/r2/authorization.json', descriptorURI: `ipfs://atb-evidence/r2/${name}/stream.json`, journal: journalAddr,
    }]));
    let actor = reviewer;
    const nonceOf = () => (actor === reviewer ? nr++ : nb++);
    await sign(actor, 'initStream 1', nonceOf(), journalAddr, iJou.encodeFunctionData('initStream', [streamId, loaded.chartId]));
    let posted = 0;
    let ci = 0;
    for (const spec of journalDoc.closes) {
      if (spec.authorizationEvent === 'revoke-delegation') { await sign(deployer, 'grantReporting reviewer false', nd++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, unitId, reviewer.address, false])); continue; }
      if (spec.authorizationEvent === 'grant-delegation') { await sign(deployer, 'grantReporting reviewer true', nd++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, unitId, reviewer.address, true])); continue; }
      if (spec.authorizationEvent === 'rotate-issuer') { await sign(actor, 'setIssuer 1 to issuer-b', nonceOf(), registryAddr, iReg.encodeFunctionData('setIssuer', [streamId, issuerB.address])); actor = issuerB; continue; }
      for (; posted < spec.cutoff; posted++) {
        const s2 = res.postings[posted].struct;
        await sign(actor, `post ${res.postings[posted].ref}`, nonceOf(), journalAddr, iJou.encodeFunctionData('post', [streamId, {
          postingRef: s2.postingRef, periodIndex: s2.periodIndex, occurredAt: s2.occurredAt, kind: s2.kind, cashActivity: s2.cashActivity, support: s2.support,
          correctionRef: s2.correctionRef, measurementHash: s2.measurementHash, evidenceHash: s2.evidenceHash, dimensionsHash: s2.dimensionsHash, memoHash: s2.memoHash,
          amounts: s2.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
          quantities: s2.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
        }]));
      }
      const c = res.closes[ci++];
      const f = c.fields;
      await sign(actor, `closePeriod 1/${c.periodIndex}`, nonceOf(), registryAddr, iReg.encodeFunctionData('closePeriod', [{
        streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
        unitVersion: 1, boundaryHash, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
        quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
        closeURI: `ipfs://atb-evidence/r2/${name}/close-${c.periodIndex}-v${c.version}.json`,
      }]));
    }
    out.expected = {
      unitId: unitId.toString(), authorization: auth, authorizationHash, delegate: reviewer.address, rotatedIssuer: issuerB.address, chartId: loaded.chartId,
      postingHashes: res.postings.map((p) => ({ ref: p.ref, postingHash: p.hash })),
      closes: res.closes.map((c) => ({ periodIndex: c.periodIndex, version: c.version, closeHash: c.closeHash, documentHash: c.documentHash, authorizationVerified: c.document.authorization.verified, basis: c.document.authorization.basis, fields: plain(c.fields), document: plain(c.document) })),
    };
  } else if (phase === 'E0') {
    await sign(deployer, 'registerUnit (revision 3 evidence unit)', n++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('registerUnit', [deployer.address, boundaryHash, 'ipfs://atb-evidence/r3/unit-definition.json', []]));
  } else if (phase === 'E') {
    const unitId = BigInt(arg('--unit-id'));
    let nd = n;
    let nr = Number(arg('--reviewer-nonce'));
    let nc = Number(arg('--controller-b-nonce', '0'));
    for (const name of ['ATBRegistryLogic', 'ATBJournalPosting', 'ATBJournalSealing']) await sign(deployer, `deploy ${name}`, nd++, null, artifact(name, 'libraries').bytecode);
    await sign(deployer, 'deploy ATBRegistry', nd++, null, link(Registry));
    await sign(deployer, 'deploy ATBJournal', nd++, null, ethers.concat([link(Journal), ethers.AbiCoder.defaultAbiCoder().encode(['address'], [registryAddr])]));
    await sign(deployer, 'registerChart', nd++, journalAddr, iJou.encodeFunctionData('registerChart', [loaded.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags])]));
    await sign(deployer, 'fund controller-b', nd++, controllerB.address, '0x', ethers.parseEther('0.02'));
    const auth = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash },
      authorizationKind: 'delegated-by-controller',
      issuer: `eip155:11155111:${reviewer.address}`,
      grantedBy: `grantReporting by the Definition Controller eip155:11155111:${deployer.address}`,
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-08-01T00:00:00Z',
    };
    const authorizationHash = atb.canonicalHash(auth);
    const name = 'case-7-delegation-across-controllers';
    const streamId = 1n;
    const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${name}.journal.json`), 'utf8'));
    journalDoc.stream.unit = { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash };
    journalDoc.stream.streamId = 1;
    journalDoc.stream.authorization = { kind: 'delegated-by-controller', document: 'ipfs://atb-evidence/r3/authorization.json' };
    const casePolicy = atb.policyOf(journalDoc, policies);
    const res = atb.resolveJournal(journalDoc, { chart, policy: casePolicy });
    if (res.violations.length) throw new Error(`violations ${JSON.stringify(res.violations)}`);
    await sign(deployer, 'grantReporting reviewer (controller A)', nd++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, unitId, reviewer.address, true]));
    const openInput = {
      unit: { unitRegistry: AUF_UNIT_REGISTRY, unitId, unitVersion: 1, boundaryHash },
      basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION['delegated-by-controller'],
      policyId: atb.policyId(casePolicy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
      authorizationHash, authorizationURI: 'ipfs://atb-evidence/r3/authorization.json', descriptorURI: `ipfs://atb-evidence/r3/${name}/stream.json`, journal: journalAddr,
    };
    await sign(reviewer, 'openStream 1 (case 7, kind 2)', nr++, registryAddr, iReg.encodeFunctionData('openStream', [openInput]));
    await sign(reviewer, 'initStream 1', nr++, journalAddr, iJou.encodeFunctionData('initStream', [streamId, loaded.chartId]));
    let posted = 0;
    let ci = 0;
    for (const spec of journalDoc.closes) {
      if (spec.authorizationEvent === 'controller-changed') { await sign(deployer, 'setController to controller-b', nd++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('setController', [unitId, controllerB.address])); continue; }
      if (spec.authorizationEvent === 'grant-delegation') { await sign(controllerB, 'grantReporting reviewer (controller B)', nc++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, unitId, reviewer.address, true])); continue; }
      if (spec.authorizationEvent) throw new Error(`unexpected event ${spec.authorizationEvent}`);
      for (; posted < spec.cutoff; posted++) {
        const s2 = res.postings[posted].struct;
        await sign(reviewer, `post ${res.postings[posted].ref}`, nr++, journalAddr, iJou.encodeFunctionData('post', [streamId, {
          postingRef: s2.postingRef, periodIndex: s2.periodIndex, occurredAt: s2.occurredAt, kind: s2.kind, cashActivity: s2.cashActivity, support: s2.support,
          correctionRef: s2.correctionRef, measurementHash: s2.measurementHash, evidenceHash: s2.evidenceHash, dimensionsHash: s2.dimensionsHash, memoHash: s2.memoHash,
          amounts: s2.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
          quantities: s2.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
        }]));
      }
      const c = res.closes[ci++];
      const f = c.fields;
      await sign(reviewer, `closePeriod 1/${c.periodIndex}`, nr++, registryAddr, iReg.encodeFunctionData('closePeriod', [{
        streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
        unitVersion: 1, boundaryHash, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
        quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
        closeURI: `ipfs://atb-evidence/r3/${name}/close-${c.periodIndex}-v${c.version}.json`,
      }]));
    }
    out.expected = {
      unitId: unitId.toString(), authorization: auth, authorizationHash, delegate: reviewer.address, controllerA: deployer.address, controllerB: controllerB.address, chartId: loaded.chartId,
      openInput: plain(openInput),
      postingHashes: res.postings.map((p) => ({ ref: p.ref, postingHash: p.hash })),
      closes: res.closes.map((c) => ({ periodIndex: c.periodIndex, version: c.version, closeHash: c.closeHash, documentHash: c.documentHash, authorizationVerified: c.document.authorization.verified, basis: c.document.authorization.basis, fields: plain(c.fields), document: plain(c.document) })),
    };
  } else if (phase === 'F0') {
    await sign(deployer, 'registerUnit (revision 4 buyer unit)', n++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('registerUnit', [deployer.address, boundaryHash, 'ipfs://atb-evidence/r4/unit-definition-buyer.json', []]));
    await sign(deployer, 'registerUnit (revision 4 provider unit)', n++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('registerUnit', [deployer.address, out.provider.boundaryHash, 'ipfs://atb-evidence/r4/unit-definition-provider.json', []]));
  } else if (phase === 'F') {
    const buyerUnit = BigInt(arg('--buyer-unit'));
    const providerUnit = BigInt(arg('--provider-unit'));
    const providerBoundary = out.provider.boundaryHash;
    let nd = n;
    let nr = Number(arg('--reviewer-nonce'));
    if (!args.includes('--skip-deploy')) {
      for (const name of ['ATBRegistryLogic', 'ATBJournalPosting', 'ATBJournalSealing']) await sign(deployer, `deploy ${name}`, nd++, null, artifact(name, 'libraries').bytecode);
      await sign(deployer, 'deploy ATBRegistry', nd++, null, link(Registry));
      await sign(deployer, 'deploy ATBJournal', nd++, null, ethers.concat([link(Journal), ethers.AbiCoder.defaultAbiCoder().encode(['address'], [registryAddr])]));
    }
    await sign(deployer, 'registerChart', nd++, journalAddr, iJou.encodeFunctionData('registerChart', [loaded.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags])]));
    if (arg('--fund-reviewer')) await sign(deployer, 'fund reviewer', nd++, reviewer.address, '0x', ethers.parseEther(arg('--fund-reviewer')));
    const buyerAuth = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(buyerUnit), version: 1, boundaryHash },
      authorizationKind: 'delegated-by-controller',
      issuer: `eip155:11155111:${reviewer.address}`,
      grantedBy: `grantReporting by the Definition Controller eip155:11155111:${deployer.address}`,
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-08-01T00:00:00Z',
    };
    const providerAuth = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(providerUnit), version: 1, boundaryHash: providerBoundary },
      authorizationKind: 'definition-controller',
      issuer: `eip155:11155111:${deployer.address}`,
      grantedBy: 'Unit Definition version 1, authorities: financial-reporting',
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-08-01T00:00:00Z',
    };
    const runs = [
      { name: 'case-8a-metered-escrow-buyer', streamId: 1n, unitId: buyerUnit, boundary: boundaryHash, auth: buyerAuth, kind: 'delegated-by-controller', authURI: 'ipfs://atb-evidence/r4/authorization-buyer.json' },
      { name: 'case-8b-metered-escrow-provider', streamId: 2n, unitId: providerUnit, boundary: providerBoundary, auth: providerAuth, kind: 'definition-controller', authURI: 'ipfs://atb-evidence/r4/authorization-provider.json' },
    ];
    for (const r of runs) {
      const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${r.name}.journal.json`), 'utf8'));
      journalDoc.stream.unit = { registry: AUF_UNIT_REGISTRY, unitId: Number(r.unitId), version: 1, boundaryHash: r.boundary };
      journalDoc.stream.streamId = Number(r.streamId);
      journalDoc.stream.authorization = { kind: r.kind, document: r.authURI };
      r.policy = atb.policyOf(journalDoc, policies);
      r.res = atb.resolveJournal(journalDoc, { chart, policy: r.policy });
      if (r.res.violations.length) throw new Error(`${r.name}: violations ${JSON.stringify(r.res.violations)}`);
      r.journalDoc = journalDoc;
      r.authorizationHash = atb.canonicalHash(r.auth);
      r.openInput = {
        unit: { unitRegistry: AUF_UNIT_REGISTRY, unitId: r.unitId, unitVersion: 1, boundaryHash: r.boundary },
        basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION[r.kind],
        policyId: atb.policyId(r.policy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
        authorizationHash: r.authorizationHash, authorizationURI: r.authURI, descriptorURI: `ipfs://atb-evidence/r4/${r.name}/stream.json`, journal: journalAddr,
      };
    }
    // case 8a: the controller grants the reviewer key (the event names the controller); the delegate keeps the buyer's books
    await sign(deployer, 'grantReporting reviewer (buyer unit)', nd++, registryAddr, iReg.encodeFunctionData('grantReporting', [AUF_UNIT_REGISTRY, buyerUnit, reviewer.address, true]));
    const [a, b] = runs;
    await sign(reviewer, 'openStream 1 (case 8a, kind 2)', nr++, registryAddr, iReg.encodeFunctionData('openStream', [a.openInput]));
    await sign(reviewer, 'initStream 1', nr++, journalAddr, iJou.encodeFunctionData('initStream', [a.streamId, loaded.chartId]));
    await replay(reviewer, () => nr++, a.streamId, a.name, a.res, a.journalDoc, a.boundary, 'ipfs://atb-evidence/r4');
    // case 8b: the provider's controller keeps its own books under kind 1
    await sign(deployer, 'openStream 2 (case 8b, kind 1)', nd++, registryAddr, iReg.encodeFunctionData('openStream', [b.openInput]));
    await sign(deployer, 'initStream 2', nd++, journalAddr, iJou.encodeFunctionData('initStream', [b.streamId, loaded.chartId]));
    await replay(deployer, () => nd++, b.streamId, b.name, b.res, b.journalDoc, b.boundary, 'ipfs://atb-evidence/r4');
    out.expected = {
      buyerUnit: buyerUnit.toString(), providerUnit: providerUnit.toString(), delegate: reviewer.address, controller: deployer.address, chartId: loaded.chartId,
      grantEvent: { unitRegistry: AUF_UNIT_REGISTRY, unitId: buyerUnit.toString(), account: reviewer.address, controller: deployer.address, allowed: true },
      streams: runs.map((r) => ({
        case: r.name, streamId: r.streamId.toString(), unitId: r.unitId.toString(), authorization: r.auth, authorizationHash: r.authorizationHash, policy: r.policy.id, policyId: atb.policyId(r.policy),
        openInput: plain(r.openInput),
        postingHashes: r.res.postings.map((p) => ({ ref: p.ref, postingHash: p.hash })),
        closes: r.res.closes.map((c) => ({ periodIndex: c.periodIndex, version: c.version, closeHash: c.closeHash, documentHash: c.documentHash, authorizationVerified: c.document.authorization.verified, basis: c.document.authorization.basis, fields: plain(c.fields), document: plain(c.document) })),
      })),
    };
  } else if (phase === 'C0') {
    await sign(deployer, 'registerUnit (revision 1 evidence unit)', n++, AUF_UNIT_REGISTRY, iAuf.encodeFunctionData('registerUnit', [deployer.address, boundaryHash, 'ipfs://atb-evidence/r1/unit-definition.json', []]));
  } else if (phase === 'C') {
    const unitId = BigInt(arg('--unit-id'));
    const authorizationDoc = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash },
      authorizationKind: 'definition-controller',
      issuer: `eip155:11155111:${deployer.address}`,
      grantedBy: 'Unit Definition version 1, authorities: financial-reporting',
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-01-01T00:00:00Z',
    };
    const authorizationHash = atb.canonicalHash(authorizationDoc);
    let streamId = BigInt(arg('--first-stream', '2'));
    out.expected = { unitId: unitId.toString(), authorizationHash, authorization: authorizationDoc, cases: [] };
    for (const name of arg('--cases').split(',')) {
      const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', `${name}.journal.json`), 'utf8'));
      journalDoc.stream.unit = { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash };
      journalDoc.stream.streamId = Number(streamId);
      journalDoc.stream.authorization = { kind: 'definition-controller', document: 'ipfs://atb-evidence/r1/authorization.json' };
      const casePolicy = atb.policyOf(journalDoc, policies);
      const res = atb.resolveJournal(journalDoc, { chart, policy: casePolicy });
      if (res.violations.length) throw new Error(`${name}: violations ${JSON.stringify(res.violations)}`);
      if (!args.includes('--skip-open')) await sign(deployer, `openStream ${streamId} (${name})`, n++, registryAddr, iReg.encodeFunctionData('openStream', [{
        unit: { unitRegistry: AUF_UNIT_REGISTRY, unitId, unitVersion: 1, boundaryHash },
        basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION['definition-controller'],
        policyId: atb.policyId(casePolicy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
        authorizationHash, authorizationURI: 'ipfs://atb-evidence/r1/authorization.json', descriptorURI: `ipfs://atb-evidence/r1/${name}/stream.json`, journal: journalAddr,
      }]));
      if (args.includes('--open-only')) { streamId += 1n; continue; }
      await sign(deployer, `initStream ${streamId}`, n++, journalAddr, iJou.encodeFunctionData('initStream', [streamId, loaded.chartId]));
      let posted = 0;
      let closeIndex = 0;
      const postUpTo = async (cutoff) => {
        for (; posted < cutoff; posted++) {
          const p = res.postings[posted];
          const s = p.struct;
          await sign(deployer, `post ${p.ref}`, n++, journalAddr, iJou.encodeFunctionData('post', [streamId, {
            postingRef: s.postingRef, periodIndex: s.periodIndex, occurredAt: s.occurredAt, kind: s.kind, cashActivity: s.cashActivity, support: s.support,
            correctionRef: s.correctionRef, measurementHash: s.measurementHash, evidenceHash: s.evidenceHash, dimensionsHash: s.dimensionsHash, memoHash: s.memoHash,
            amounts: s.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
            quantities: s.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
          }]));
        }
      };
      for (const spec of journalDoc.closes) {
        if (spec.openRevision) {
          await postUpTo(spec.cutoff ?? posted);
          await sign(deployer, `openRevision ${streamId}/${spec.openRevision}`, n++, journalAddr, iJou.encodeFunctionData('openRevision', [streamId, spec.openRevision]));
          continue;
        }
        await postUpTo(spec.cutoff ?? res.postings.length);
        const c = res.closes[closeIndex++];
        const f = c.fields;
        await sign(deployer, `closePeriod ${streamId}/${c.periodIndex} v${c.version}`, n++, registryAddr, iReg.encodeFunctionData('closePeriod', [{
          streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
          unitVersion: 1, boundaryHash, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
          quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
          closeURI: `ipfs://atb-evidence/r1/${name}/close-${c.periodIndex}-v${c.version}.json`,
        }]));
      }
      out.expected.cases.push({
        case: name, streamId: streamId.toString(), policy: casePolicy.id, policyId: atb.policyId(casePolicy),
        postingHashes: res.postings.map((p) => ({ ref: p.ref, postingHash: p.hash })),
        closes: res.closes.map((c) => ({ periodIndex: c.periodIndex, version: c.version, closeHash: c.closeHash, documentHash: c.documentHash, lotTableRoot: c.lots.root, affected: c.affected, fields: plain(c.fields), document: plain(c.document) })),
      });
      streamId += 1n;
    }
    if (!args.includes('--assert')) { console.log(JSON.stringify(out, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2)); return; }
    const first = out.expected.cases[0].closes[0];
    const assertion = { kind: 4, unitId, version: 1, profileId: atb.utf8Hash(EXTENSION_PROFILE), contentHash: first.closeHash, contentURI: `ipfs://atb-evidence/r1/${out.expected.cases[0].case}/close-1-v1.json`, validFrom: 0, validUntil: 0, supersedes: ethers.ZeroHash, payload: '0x' };
    await sign(deployer, 'assertStatement (first close of the first case)', n++, AUF_ASSERTION_REGISTRY, iAr.encodeFunctionData('assertStatement', [assertion]));
    out.expected.assertion = { profile: EXTENSION_PROFILE, profileId: assertion.profileId, contentHash: first.closeHash };
  } else {
    const unitId = BigInt(arg('--unit-id'));
    const streamId = 1n;
    const journalDoc = JSON.parse(fs.readFileSync(path.join(ASSETS, 'vectors', 'cases', 'case-1-foga-sponsor-paid.journal.json'), 'utf8'));
    journalDoc.stream.unit = { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash };
    journalDoc.stream.streamId = Number(streamId);
    const authorization = {
      atb: '1.0', kind: 'reporting-authorization',
      unit: { registry: AUF_UNIT_REGISTRY, unitId: Number(unitId), version: 1, boundaryHash },
      authorizationKind: 'definition-controller',
      issuer: `eip155:11155111:${deployer.address}`,
      grantedBy: 'Unit Definition version 1, authorities: financial-reporting',
      scope: 'All rights and obligations of the Unit Definition version 1.',
      validFrom: '2026-11-01T00:00:00Z',
    };
    journalDoc.stream.authorization = { kind: 'definition-controller', document: 'ipfs://atb-evidence/authorization.json' };
    const res = atb.resolveJournal(journalDoc, { chart, policy });
    if (res.violations.length) throw new Error('violations ' + JSON.stringify(res.violations));
    const close = res.closes[0];
    const authorizationHash = atb.canonicalHash(authorization);
    await sign(deployer, 'openStream', n++, registryAddr, iReg.encodeFunctionData('openStream', [{
      unit: { unitRegistry: AUF_UNIT_REGISTRY, unitId, unitVersion: 1, boundaryHash },
      basis: atb.BASIS.self, measurement: atb.MEASUREMENT.financial, authorizationKind: atb.AUTHORIZATION['definition-controller'],
      policyId: atb.policyId(policy), unitOfAccount: atb.denominationId('USD'), openedFrom: atb.toUnix(journalDoc.stream.openedFrom),
      authorizationHash, authorizationURI: 'ipfs://atb-evidence/authorization.json', descriptorURI: 'ipfs://atb-evidence/stream.json', journal: journalAddr,
    }]));
    const accounts = loaded.accounts.map((a) => [a.accountId, a.nature, a.class, a.flags]);
    await sign(deployer, 'registerChart', n++, journalAddr, iJou.encodeFunctionData('registerChart', [accounts]));
    await sign(deployer, 'initStream', n++, journalAddr, iJou.encodeFunctionData('initStream', [streamId, loaded.chartId]));
    for (const p of res.postings) {
      const s = p.struct;
      await sign(deployer, `post ${p.ref}`, n++, journalAddr, iJou.encodeFunctionData('post', [streamId, {
        postingRef: s.postingRef, periodIndex: s.periodIndex, occurredAt: s.occurredAt, kind: s.kind, cashActivity: s.cashActivity, support: s.support,
        correctionRef: s.correctionRef, measurementHash: s.measurementHash, evidenceHash: s.evidenceHash, dimensionsHash: s.dimensionsHash, memoHash: s.memoHash,
        amounts: s.amounts.map(([a, v]) => ({ accountId: a, amount: v })),
        quantities: s.quantities.map(([a, se, q, c]) => ({ accountId: a, seriesId: se, quantity: q, crossing: c })),
      }]));
    }
    const f = close.fields;
    await sign(deployer, 'closePeriod 1', n++, registryAddr, iReg.encodeFunctionData('closePeriod', [{
      streamId, periodIndex: f.periodIndex, periodStart: f.periodStart, periodEnd: f.periodEnd, prevCloseHash: f.prevCloseHash, revises: f.revises,
      unitVersion: 1, boundaryHash, policyId: f.policyId, journalRoot: f.journalRoot, postingCount: f.postingCount, trialBalanceRoot: f.trialBalanceRoot,
      quantityRoot: f.quantityRoot, debitTotal: f.debitTotal, creditTotal: f.creditTotal, activity: f.activity, documentHash: f.documentHash,
      closeURI: 'ipfs://atb-evidence/period-close-1.json',
    }]));
    await sign(deployer, 'fund reviewer', n++, reviewer.address, '0x', ethers.parseEther(arg('--reviewer-funding', '0.01')));
    const review = {
      atb: '1.0', kind: 'review', closeHash: close.closeHash, closeVersion: 1, reviewer: `eip155:11155111:${reviewer.address}`, reviewKind: 'recomputation', conclusion: 'consistent',
      scope: { claims: ['amount', 'classification'], periods: [1], sources: ['the published journal of stream 1'], notCovered: ['the sponsor letter was not obtained from the sponsor'] },
      procedures: ['Replayed the six postings of the journal under the Base Chart v1 and the base policy; the journal, trial balance and quantity roots, the totals and the document hash equal the close.'],
      findings: [{ claim: 'amount', result: 'consistent' }, { claim: 'classification', result: 'consistent', note: 'the sponsor settlement is classified as a non-repayable contribution on the issuer\'s copy of the sponsor letter' }],
    };
    const reviewInput = { closeHash: close.closeHash, kind: 2, conclusion: 1, scopeHash: atb.canonicalHash(review.scope), reportHash: atb.canonicalHash(review), reportURI: 'ipfs://atb-evidence/review-1.json' };
    await sign(reviewer, 'review', Number(arg('--reviewer-nonce', '0')), registryAddr, iReg.encodeFunctionData('review', [reviewInput]));
    const assertion = { kind: 4, unitId, version: 1, profileId: atb.utf8Hash(EXTENSION_PROFILE), contentHash: close.closeHash, contentURI: 'ipfs://atb-evidence/period-close-1.json', validFrom: 0, validUntil: 0, supersedes: ethers.ZeroHash, payload: '0x' };
    await sign(deployer, 'assertStatement', n++, AUF_ASSERTION_REGISTRY, iAr.encodeFunctionData('assertStatement', [assertion]));
    const reviewId = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['bytes32', 'address', 'uint8', 'uint8', 'bytes32', 'bytes32'], [close.closeHash, reviewer.address, 2, 1, reviewInput.scopeHash, reviewInput.reportHash]));
    out.expected = {
      unitId: unitId.toString(), streamId: streamId.toString(), chartId: loaded.chartId, policyId: atb.policyId(policy), authorizationHash, authorization,
      postingHashes: res.postings.map((p) => ({ ref: p.ref, postingHash: p.hash })),
      close: { closeHash: close.closeHash, documentHash: close.documentHash, ...JSON.parse(JSON.stringify(f, (k, v) => (typeof v === 'bigint' ? v.toString() : v))) },
      closeDocument: JSON.parse(JSON.stringify(close.document, (k, v) => (typeof v === 'bigint' ? v.toString() : v))),
      review, reviewInput, reviewId, reviewer: reviewer.address,
      assertion: { profile: EXTENSION_PROFILE, profileId: assertion.profileId, contentHash: close.closeHash },
    };
  }
  console.log(JSON.stringify(out, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
