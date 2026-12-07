# Sepolia evidence

Run on 2026-12-06, blocks 12283059 to 12283095: 19 transactions, every receipt successful, 79.8 M gas in total. The full record is `deployments/sepolia.json`; the documents the on-chain hashes commit to are under `deployments/sepolia/`.

## Contracts

All five are Sourcify exact matches (creation and runtime bytecode).

| Contract | Address |
|---|---|
| `ATBRegistryLogic` (library) | `0xFdf6B1084e5CA784df3119B1B47f3e0E5Bbf62ec` |
| `ATBJournalPosting` (library) | `0x6Bd0189EF0a5DAdb9ee27e1f89d38C104aAc79b1` |
| `ATBJournalSealing` (library) | `0x093C4bf299A3C1E41A4Ee78C550162dF8058b3dc` |
| `ATBRegistry` | `0xB22f272eB616735b0E3399962c97F4060a52Af5C` |
| `ATBJournal` | `0xe601B0263817cFBa4E0011535Ec5C115de9a408F` |

The registry binds to the live ERC-8454 registries of the ERC-8454 evidence run: `AUFUnitRegistry` `0xE4EcAf6f87A700962f33AAa1A8f4B8e02FA180f8` and `AUFAssertionRegistry` `0xC4f30AfAFFC9E5a7bDEd58c411B87ABe3FBbEd00`.

## What is on chain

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

## Reproduce

```
node tools/resolve.js assets/erc-8548/vectors/cases/case-1-foga-sponsor-paid.journal.json
node -e "const a=require('./tools/lib/atb');for(const f of ['unit-definition','authorization','period-close-1','review-1'])console.log(f,a.canonicalHash(require('./deployments/sepolia/'+f+'.json')))"
```

The second command prints the boundary hash, the authorization hash, the document hash and the review report hash recorded on chain.

## How the run was done

Code deposit on Sepolia costs about 1,550 gas per byte at the time of the run, so a single 12 KB contract would exceed the 2^24 per-transaction gas limit; the state-changing logic therefore sits in three linked libraries, and each deployment stays below the limit (the largest, `ATBRegistryLogic`, used 14.1 M). The transactions were signed offline with `tools/sepolia/build-txs.js` and broadcast through a public JSON-RPC endpoint. Gas limits came from live `eth_estimateGas` plus 15 percent, or six times the local figure for steps that depend on earlier state. The deployer and reviewer keys were generated for this run only.

The run predates the number assignment: the contracts were compiled from `assets/erc-atb/contracts/` (repository commit `931a1e9`), so the compiler metadata and the Sourcify records carry those paths. The files under `assets/erc-8548/contracts/` are byte-identical to them; only the recorded source paths differ.
