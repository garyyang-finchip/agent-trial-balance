# Agent Trial Balance (ATB)

Reference repository of **ERC-8548: Agent Trial Balance** (Draft): how an AIFi Unit of ERC-8454 records economic events, reconciles native quantities, and publishes a trial balance and financial statements that readers can reproduce under a declared accounting policy.

- ERC text: [`ERCS/erc-8548.md`](ERCS/erc-8548.md) (ethereum/ERCs PR [#2323](https://github.com/ethereum/ERCs/pull/2323))
- Reference contracts: [`assets/erc-8548/contracts/`](assets/erc-8548/contracts) — `ATBRegistry` (Tier A) and `ATBJournal` (Tier B), with their logic in the linked libraries `ATBRegistryLogic`, `ATBJournalPosting` and `ATBJournalSealing`
- Schemas, profiles (Base Chart v1 and three base policy profiles), vectors (eighteen acceptance-case journals with expected closes) and examples: [`assets/erc-8548/`](assets/erc-8548)
- Reference reader (replays a journal into closes): [`tools/lib/atb.js`](tools/lib/atb.js), CLI [`tools/resolve.js`](tools/resolve.js)
- Design notes, acceptance cases, Magicians post and filing steps: [`docs/`](docs)

## What the framework fixes

1. **Subject and boundary.** A stream reports for one ERC-8454 Unit at a pinned version. The registry checks the Unit Registry and the boundary hash at opening and at every close.
2. **Two independent checks.** Native quantities roll forward per series (`closing = opening + in - out + mint - burn + adjust + internalNet`); amounts balance per posting and per account in the unit of account under a declared policy.
3. **Recognition and measurement under a declared policy.** The policy (content-addressed) fixes the unit of account, the recognition basis, the chart and the flags it applies, the cash scope, the lot method and the measurement rules. Three named base profiles (USD accrual FIFO, USD accrual moving average, USD settled FIFO) let readers compare units; every close reports its policy as a base profile, derived with listed deviations, or custom. ERC-8454 roles are tags on the chart, not profit rules.
4. **A close commits to its books.** Journal root, trial balance root, quantity root, totals, activity and the canonical close document, which carries the lot table of lot-measured holdings (`lotTableRoot`) so that every disposal can be recomputed from the close alone; `closeHash` is computed by the registry.
5. **Two succession relations.** `prevCloseHash` carries forward; `revises` restates a period while the original stays readable; later periods become `affected` until re-issued with an opening bridge; the next period is never blocked, and readers report each close as final, provisional (within the policy's re-issue grace window), overdue or superseded; a correction reference is used once.
6. **Authorization, not control.** A Self stream rests on a reporting authorization the registry verifies when it can (controller, delegation) and labels when it cannot; the registry re-checks kinds 1 and 2 at every close and records the result in the close, so a revoked delegation, a change of controller or a rotation to an unapproved key gives `lapsed` closes; a delegation counts only while the controller that granted it controls the Unit; every close states whether its authorization was verified on chain, lapsed or only declared; observers keep their own books under their own name.
7. **Statements and notes.** Position, result, flows (operating, investing, financing, carried in, non-cash support), reconciliation of net assets, and notes for rights/restrictions/commitments, external support, capacity, measurement gaps, coverage and disclosure gaps. `restricted` and `custody` are mandatory flags; without them the split of rights is reported as not determinable, never as free. A missing amount is a gap, never zero.
8. **Reviews.** Any account records what it checked about a close and with what conclusion; a dissent is kept as the reviewer's statement.

Requires ERC-165 and ERC-8454 only. No contract-clock interface is used.

## Layout

```
ERCS/erc-8548.md                       ERC text, identical to the file on the ethereum/ERCs branch
assets/erc-8548/contracts/             ATBRegistry.sol, ATBJournal.sol, ATBTypes.sol, ATBErrors.sol, interfaces/, libraries/ (logic libraries, journal state, Merkle)
assets/erc-8548/schemas/               chart, accounting-policy, journal, period-close, review, authorization, consolidation-basis
assets/erc-8548/profiles/              base-chart-v1.json, base-policy-usd-accrual-fifo.json, base-policy-usd-accrual-average.json, base-policy-usd-settled-fifo.json
assets/erc-8548/vectors/cases/         the acceptance-case journals (input)
assets/erc-8548/vectors/*.expected.json  expected closes, roots and hashes per case; ids.json; merkle.json
assets/erc-8548/examples/              a reporting-authorization record and a recomputation review
tools/                                reference reader, vector builder, validator, eipw lint
test/                                 Hardhat tests (registry rules, journal rules, Tier A == Tier B replay of every case)
scripts/                              make-filing-package.py, sepolia-evidence.js
tools/sepolia/                        offline signer for the Sepolia evidence run (build-txs.js)
docs/                                 design notes, acceptance cases, Magicians post, filing steps, Sepolia evidence
```

## Build and test

```
npm ci
npm run compile          # solc 0.8.28 (solc-js from npm; no compiler download)
npm test                 # 51 Hardhat tests, including the on-chain replay of all eighteen cases
npm run vectors:check    # rebuilds the vectors from the journals and compares
npm run validate         # JSON Schema validation of profiles, journals and close documents
npm run test:tools       # reader unit tests (lots, flags, finality, authorization basis, profiles, metered amounts)
npm run lint:erc         # eipw on the ERC text
npm run check            # all of the above
```

`forge build` also compiles the contracts (see `foundry.toml`); the test suite is written for Hardhat so that a fresh clone builds offline.

The registry and the journal delegate their state-changing logic to three linked libraries, so that each deployment stays within a per-transaction gas limit of 2^24 on networks that price code deposit high (Sepolia charges about 1,550 gas per deployed byte). Deploy `ATBRegistryLogic`, `ATBJournalPosting` and `ATBJournalSealing` first and link them into `ATBRegistry` and `ATBJournal`; `test/helpers.js` (`deployATB`) shows the sequence. Reverts raised inside a library decode against that library's ABI.

## Acceptance cases

| Case | What it proves | Key figures |
|---|---|---|
| 1 | an agent's provider bill settled by its sponsor | operating +50, result -20, non-cash support 90, net assets 120 |
| 1b | the same agent on a free quota | result +70, operating +50, free-resource disclosure |
| 2 | a package without a wallet, royalties collected by hosts | income 65, receivable 25, custodian funds 40, royalty right quantity 1 |
| 3a/3b/3c | a swarm project ledger with one elimination | income 100, expenses 10, result 90 (member sums 130 / 40) |
| 3d | a one-sided intra-group booking | unmatched difference 30 reported, nothing eliminated |
| 4 | ETH swapped for a license; prepaid capacity consumed and written down | gain 500 at lot cost 1,000; 600 units carried at 40 |
| 4b | the same swap at lot cost 1,400 | gain 100 |
| 4c | the lot cost is unknown | quantities reconciled, gap row in the lot table, measurement gap, coverage ratio withheld |
| 4d | 1.5 of 2 ETH sold out of two lots under FIFO | cost relieved 1,700, gain 550, 0.5 ETH carried at 700 |
| 4e | the same sale under moving average | cost relieved 1,800, gain 450, 0.5 ETH carried at 600 |
| 5 | a January bill found in March | Jan v1 +10, Jan v2 -20, Feb v2 bridge, Mar 0, correction used once |
| 5b | March closed while February is affected | Feb v1 and Mar v1 provisional from 10 March, overdue from 9 April, final after re-issue |
| 6 | a delegation revoked, granted again, then the stream rotated to an unapproved key | closes verified, lapsed, verified, lapsed |
| 7 | a delegation across a change of the Unit's controller, then granted by the new controller | closes verified, lapsed, verified |
| 8a | metered compute escrowed by a buyer, settled after the period with a partial refund | Aug expense 60 by the meter, operating -100; Sep estimate change +5 (kind 2), operating +45; Aug not revised |
| 8b | the provider of case 8a | Aug result -20 (no income while the consideration is conditional); Sep service income 55 on release |

```
node tools/resolve.js assets/erc-8548/vectors/cases/case-5-restatement-and-replay.journal.json
```

## Status

Draft. Filing to ethereum/ERCs and the Sepolia evidence run are described in `docs/filing-steps.md` and `docs/sepolia-evidence.md`.

## License

CC0-1.0.
