# Sepolia evidence

Four runs: the first on 2026-12-06 (below) and the revision-1 run on 2026-12-11, both on the contracts deployed on 2026-12-06, the revision-2 run on 2026-12-13 and the revision-3 run on 2026-12-15, each on a new deployment (last two sections).

## Run of 2026-12-06

Run on 2026-12-06, blocks 12283059 to 12283095: 19 transactions, every receipt successful, 79.8 M gas in total. The full record is `deployments/sepolia.json`; the documents the on-chain hashes commit to are under `deployments/sepolia/`.

### Contracts

All five are Sourcify exact matches (creation and runtime bytecode).

| Contract | Address |
|---|---|
| `ATBRegistryLogic` (library) | `0xFdf6B1084e5CA784df3119B1B47f3e0E5Bbf62ec` |
| `ATBJournalPosting` (library) | `0x6Bd0189EF0a5DAdb9ee27e1f89d38C104aAc79b1` |
| `ATBJournalSealing` (library) | `0x093C4bf299A3C1E41A4Ee78C550162dF8058b3dc` |
| `ATBRegistry` | `0xB22f272eB616735b0E3399962c97F4060a52Af5C` |
| `ATBJournal` | `0xe601B0263817cFBa4E0011535Ec5C115de9a408F` |

The registry binds to the live ERC-8454 registries of the ERC-8454 evidence run: `AUFUnitRegistry` `0xE4EcAf6f87A700962f33AAa1A8f4B8e02FA180f8` and `AUFAssertionRegistry` `0xC4f30AfAFFC9E5a7bDEd58c411B87ABe3FBbEd00`.

### What is on chain

1. **Unit.** Unit 32 on the ERC-8454 Unit Registry, version 1, boundary hash `0x97e274a69fe3d26d85e1dd272ad2a09bba398f7b39ed095081f75c7d83b07049` = canonical hash of `deployments/sepolia/unit-definition.json`, Definition Controller = deployer.
2. **Stream 1.** Self, Financial, authorization kind 1 (Definition Controller) verified on chain (`authorizationVerified = true`), unit of account USD, policy `0x0e9ec251...35f1` (the base policy), bound to the journal with the Base Chart v1 (`chartId 0x6d5bb82f...fdf5e`). The authorization hash is the canonical hash of `deployments/sepolia/authorization.json`.
3. **Journal.** The six postings of acceptance case 1 (sponsor-settled bill). Each `Posted` event carries the posting hash the off-chain reader computes; the six hashes equal those of `assets/erc-8548/vectors/case-1-foga-sponsor-paid.expected.json`.
4. **Close of period 1** (`[2026-11-01, 2026-12-01)`): the registry asked the journal to seal the period and compared the seal with the declared roots and totals before recording the close.
   - journal root `0x1af70f8f...98796`, trial balance root `0x6b026071...562d1`, quantity root `0xf22060ae...cfc29`: identical to the published vector
   - totals: debit 440.00 = credit 440.00
   - document hash `0x623f8d6f...39ff6` = canonical hash of `deployments/sepolia/period-close-1.json`
   - close hash `0xdcf633f4b60c96e959e3cc0cb23c07a513ba81d125dc8ceeb7de270273117f20`: equal to the one the reader computed before the run. It differs from the vector's close hash only because the close document names the real Unit and its authorization.
   - statements in the document: income 100.00, expenses 120.00, net result -20.00; operating cash flow +50.00, closing cash 100.00, non-cash support 90.00; assets 120.00, liabilities 0.00, net assets 120.00
5. **Review.** A recomputation review (kind 2, conclusion Consistent) from a second key `0xbdC3298cc3bF3612d475535688eA79C8f4670A02`, review id `0x929c434a...6968c`. The report hash is the canonical hash of `deployments/sepolia/review-1.json`.
6. **ERC-8454 publication.** Extension assertion `0xd0498d2e...b7610` on the AUF Assertion Registry: kind 4, Unit 32 version 1, profile `x:finchtech.ai:atb:period-close@1`, content hash = the close hash, `byController = true`.

Read back at block 12283100: `latestClose(1, 1)` = the close hash, `isAffected` = false, `reviewCount` = 1, `closingOf(1, 1, 1000)` = 10000 (100.00), `closingOf(1, 1, 3000)` = -14000 (-140.00).

### Reproduce

```
node -e "const a=require('./tools/lib/atb');for(const f of ['unit-definition','authorization','period-close-1','review-1','policy-v0.1'])console.log(f,a.canonicalHash(require('./deployments/sepolia/'+f+'.json')))"
```

The command prints the boundary hash, the authorization hash, the document hash, the review report hash and the policy id recorded on chain. The run used the policy and the close-document format in force before revision 1 (`deployments/sepolia/policy-v0.1.json`); the posting hashes and the three roots of case 1 are unchanged by revision 1, so `node tools/resolve.js assets/erc-8548/vectors/cases/case-1-foga-sponsor-paid.journal.json` still prints them, while its document and close hashes now follow the revision-1 format.

### How the run was done

Code deposit on Sepolia costs about 1,550 gas per byte at the time of the run, so a single 12 KB contract would exceed the 2^24 per-transaction gas limit; the state-changing logic therefore sits in three linked libraries, and each deployment stays below the limit (the largest, `ATBRegistryLogic`, used 14.1 M). The transactions were signed offline with `tools/sepolia/build-txs.js` and broadcast through a public JSON-RPC endpoint. Gas limits came from live `eth_estimateGas` plus 15 percent, or six times the local figure for steps that depend on earlier state. The deployer and reviewer keys were generated for this run only.

The run predates the number assignment: the contracts were compiled from `assets/erc-atb/contracts/` (repository commit `931a1e9`), so the compiler metadata and the Sourcify records carry those paths. The files under `assets/erc-8548/contracts/` are byte-identical to them; only the recorded source paths differ.

## Revision 1 run (2026-12-11)

The same registry and journal, unchanged, and a new ERC-8454 Unit for the purpose: Unit 33, version 1, boundary hash `0x0faf5971b90a7033de175b9ba71daa96b075eede94c0171e43aea4e5334a8a15` = canonical hash of `deployments/sepolia/r1/unit-definition.json` (valid from 2026-01-01, so that it covers the periods of case 5b). Both streams are Self streams under kind 1, verified on chain, with the authorization of `deployments/sepolia/r1/authorization.json`, and use the base profile `atb:policy:base-usd-accrual-fifo@1` (`policyId 0xd1c09c9f...3dcf9`). 26 transactions in blocks 12317607 to 12317653, 41.6 M gas; the full record is `deployments/sepolia-r1.json` and the close documents are in `deployments/sepolia/r1/`.

1. **Lot table (stream 3, case 4d).** Two lots carried in (1 ETH at 1,000 and 1 ETH at 1,400), 1.5 ETH sold for 2,250 USDC. The close (`0x2b85b779...882707`) commits through its document hash to the lot table with root `0xd1823666e17d74660c2d29b23cadd956a4fac247c88678ae2650491b38662539`, the same root as the vector of case 4d: cost relieved 1,700, gain 550, 0.5 ETH carried out at 700, account 1400 tied to its lots. The close is published as an ERC-8454 extension assertion (kind 4, content hash = close hash).
2. **Next period while an earlier one is affected (stream 4, case 5b).** January v1 and February v1 closed; January revised (v2) with the restatement; March v1 closed from February v1 while February was affected, and accepted by the registry; February v2 and March v2 re-issued afterwards. `isAffected(March v1)` was false at the block of its own close and became true once February v2 was recorded, which is why the reader walks the chain. With the recorded `closedAt` values the reader reports February v1 provisional from the recording of January v2 and March v1 provisional from its own recording, and every latest version final once March v2 is recorded; had February and March not been re-issued, both would be overdue 30 days after January v2. The trial balance and quantity roots of every close equal the vector of case 5b.

All on-chain fields of the seven closes (document hash, roots, totals, succession) equal the reader's values; `latestClose` and `isAffected` at block 12317654 match the reader's view.

Stream 2 of the registry was opened by another issuer between the two runs. The first `openStream` of this run therefore received stream id 3, and the `initStream` signed for stream 2 reverted (recorded in the transaction list); the run continued on stream 3.

## Revision 2 run (2026-12-13)

Revision 2 adds `authorizationVerified` to the `Close` record, so the contracts were deployed again. All five are Sourcify exact matches (creation and runtime bytecode), compiled from `assets/erc-8548/contracts/`.

| Contract | Address |
|---|---|
| `ATBRegistryLogic` (library) | `0xA97dd5D063f6063b3c60150e2F9B2a7093130A64` |
| `ATBJournalPosting` (library) | `0x2AD192EB9bB7832C138F63147BaaBCFa308324Ea` |
| `ATBJournalSealing` (library) | `0x39cB8C25587c76841e54056F10bFFE50d87BeC60` |
| `ATBRegistry` | `0x4efC46859381ec45f70Bc81708673Ea765Ab5510` |
| `ATBJournal` | `0x553744215FCDdC9087a1022d5AbA0f5048e99C2F` |

The run reuses Unit 33 of the revision-1 run (Definition Controller = deployer) and replays acceptance case 6 on stream 1 under kind 2 (`DelegatedByController`), base profile `atb:policy:base-usd-accrual-fifo@1`. The controller granted reporting to the reviewer key `0xbdC3298cc3bF3612d475535688eA79C8f4670A02`, which opened the stream (verified at opening) with the authorization of `deployments/sepolia/r2/authorization.json` (hash `0x220e4233...fb96`). 24 transactions in blocks 12328105 to 12328154, 94.8 M gas; the full record is `deployments/sepolia-r2.json` and the close documents are in `deployments/sepolia/r2/`.

| Period | Before the close | Issuer of the close | `authorizationVerified` | Basis in the document | Account 1000 closing |
|---|---|---|---|---|---|
| 1 (Aug 2026) | delegation granted | reviewer | true | `verified-onchain` | 280.00 |
| 2 (Sep 2026) | `grantReporting(..., false)` by the controller | reviewer | false | `lapsed` | 260.00 |
| 3 (Oct 2026) | `grantReporting(..., true)` by the controller | reviewer | true | `verified-onchain` | 240.00 |
| 4 (Nov 2026) | `setIssuer(1, 0x45193F25...d3E5)` by the reviewer | `0x45193F25d1a88F6670a6F9e7AEc840c05715d3E5` | false | `lapsed` | 220.00 |

1. **Per-close re-check.** `closePeriod` evaluated the authorization against the account recording each close and stored the result in the close. The flags read back with `closeOf` are true, false, true, false, the values of the vector of case 6, and each equals the basis that the close document commits to through its document hash.
2. **Liveness.** The lapsed authorization did not stop the stream: the postings and closes of periods 2 and 4 were accepted, and each close records that the authorization was not held.
3. **Rotation does not carry the authorization.** After `setIssuer`, the stream record names the new issuer and still shows `authorizationVerified = true`, the result at opening; the close of period 4 records false because the controller never approved the new key. A reader takes the flag from `closeOf`, not from `streamOf`.
4. **Commitments.** All on-chain fields of the four closes (document hash, roots, totals, succession) equal the reader's values; the trial balance and quantity roots equal the vector of case 6 (journal roots and close hashes differ because the stream id and the Unit differ).

Read back at block 12328154: `latestClose(1, p)` = the close hash for p = 1 to 4, `isAffected` = false for all four, `closingOf(1, 4, 1000)` = 22000 (220.00), `isReportingDelegate(Unit 33, reviewer)` = true.

```
node -e "const a=require('./tools/lib/atb');console.log(a.canonicalHash(require('./deployments/sepolia/r2/authorization.json')));for(const p of [1,2,3,4]){const d=require('./deployments/sepolia/r2/case-6-delegation-lapses.close-'+p+'-v1.json');console.log(p,d.authorization.basis,a.canonicalHash(d))}"
```

The first `registerChart` was sent with too low a gas limit and ran out of gas; it was sent again at the next nonce with the limit of the run of 2026-12-06, and the remaining transactions were signed again from there. Both are listed in the record. A third key, `0x45193F25d1a88F6670a6F9e7AEc840c05715d3E5`, was generated for this run only and stands for the rotated issuer.

## Revision 3 run (2026-12-15)

Revision 3 records each reporting grant under the controller that made it, so the contracts were deployed again. All five are Sourcify exact matches (creation and runtime bytecode), compiled from `assets/erc-8548/contracts/`.

| Contract | Address |
|---|---|
| `ATBRegistryLogic` (library) | `0x806F30b035F01B6117990e6b33096fEa0D7dFaEb` |
| `ATBJournalPosting` (library) | `0xaf6B555B59214f3792CD28D09FAC338E8824662e` |
| `ATBJournalSealing` (library) | `0x787eCfD586A6AbEa132FFF4Bb8eeeEF7407A6AAA` |
| `ATBRegistry` | `0xAC42c53129d69F20e7224039760b32BC8138f6fD` |
| `ATBJournal` | `0x55015eb8De711fd52F645C39F0475ea0FC9cAEaa` |

The run hands its Unit to a second controller, so it uses a Unit of its own: Unit 34, registered by the deployer with the definition in `deployments/sepolia/r3/unit-definition.json` (boundary hash `0x825f0809...145c`). The deployer, as Definition Controller, granted reporting to the reviewer key `0xbdC3298cc3bF3612d475535688eA79C8f4670A02`, which opened stream 1 under kind 2 (verified at opening) and replays acceptance case 7 under `atb:policy:base-usd-accrual-fifo@1`. 20 transactions in blocks 12337748 to 12337791, 86.6 M gas; the full record is `deployments/sepolia-r3.json` and the close documents are in `deployments/sepolia/r3/`.

| Period | Before the close | Controller of Unit 34 | `authorizationVerified` | Basis in the document | Account 1000 closing |
|---|---|---|---|---|---|
| 1 (Aug 2026) | grant by the deployer | deployer | true | `verified-onchain` | 280.00 |
| 2 (Sep 2026) | `setController(34, 0xB577126a...96F6E)` by the deployer | controller-b | false | `lapsed` | 260.00 |
| 3 (Oct 2026) | `grantReporting(..., true)` by controller-b | controller-b | true | `verified-onchain` | 240.00 |

Checks around the change of controller (`eth_call` against the state after the given block):

| State after block | `controllerOf(34)` | `isReportingDelegate(Unit 34, reviewer)` | `openStream` by the reviewer under kind 2 |
|---|---|---|---|
| 12337785 (close of period 1) | deployer | true | succeeds (would return stream id 2) |
| 12337786 (`setController`) | controller-b | false | reverts with `NotReportingDelegate(0xbdC3...0A02)` |
| 12337791 (end of the run) | controller-b | true (grant of controller-b) | succeeds (would return stream id 2) |

1. **A grant does not outlive its controller.** The reviewer's grant was made by the deployer. Once the deployer handed the Unit over, the grant no longer counted: the reviewer could not open a new stream under it, and the close of period 2, recorded by the same key, is accepted and recorded as not verified.
2. **The new controller decides.** The grant of controller-b makes the close of period 3 verified again. The stream record still shows `authorizationVerified = true`, the result at opening; a reader takes the flag from `closeOf`.
3. **Commitments.** All on-chain fields of the three closes (document hash, roots, totals, succession) equal the reader's values; the trial balance and quantity roots equal the vector of case 7 (journal roots and close hashes differ because the stream id and the Unit differ).

Read back at block 12337791: `latestClose(1, p)` = the close hash for p = 1 to 3, `isAffected` = false for all three, `closingOf(1, 3, 1000)` = 24000 (240.00), `streamCount()` = 1.

```
node -e "const a=require('./tools/lib/atb');console.log(a.canonicalHash(require('./deployments/sepolia/r3/unit-definition.json')),a.canonicalHash(require('./deployments/sepolia/r3/authorization.json')));for(const p of [1,2,3]){const d=require('./deployments/sepolia/r3/case-7-delegation-across-controllers.close-'+p+'-v1.json');console.log(p,d.authorization.basis,a.canonicalHash(d))}"
```

The controller-b key `0xB577126a7DFbc6ae9df5E97970aDd7eb51596F6E` was generated for this run only.
