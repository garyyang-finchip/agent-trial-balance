# Magicians post

Posted on 2026-12-06 as topic 30650 and retitled after the number was assigned: https://ethereum-magicians.org/t/erc-8548-agent-trial-balance-atb-trial-balances-ledgers-and-reproducible-financial-statements-for-ai-economic-units/30650 (the `discussions-to` of ERC-8548).

Title: `ERC-8548: Agent Trial Balance (ATB) - trial balances, ledgers and reproducible financial statements for AI economic units` (posted as `Draft ERC: Agent Trial Balance (ATB) - …`)

Category: ERCs

---

This is a draft ERC for the **Agent Trial Balance (ATB)**: how an AIFi Unit of ERC-8454 records economic events, reconciles native quantities, and publishes a trial balance and financial statements that readers can reproduce under a declared accounting policy.

Repository (ERC text, reference implementation, schemas, profiles, vectors, worked cases): https://github.com/garyyang-finchip/agent-trial-balance

PR: https://github.com/ethereum/ERCs/pull/2323

## Why

ERC-8454 gives an AI economic unit a boundary, roles, observations and valuation receipts. Three questions stay open for any counterparty that wants to admit such a unit into a swarm, extend it credit or subcontract to it: which facts does the unit recognize, in which period and account; how are its position and result for a period rebuilt from its entries; and who, besides the unit, provides the cash and capacity it runs on.

The last question is the motivating one. An agent earns 100 of task income, receives 80 and pays 30 of inference itself: from the wallet, an operating inflow of 50. If a further model bill of 90 was owed by the agent and settled by its sponsor, the agent's result for the period is a loss of 20. Both figures are true, and a reader needs both from one set of books. The same holds for a package without a wallet whose royalties are collected by hosts, for a swarm whose members trade with each other, and for an agent whose gain on a swap depends on its own cost record.

ERC-8458 publishes gross receipts of one agent wallet in one token; ERC-7776 publishes corporate figures for protocols with ERC-20 shares. Neither reconciles native quantities, binds the entity to a declared boundary, serves units without shares or wallets, separates recognition and measurement under a declared policy, or lets a later reader rebuild the statements from the entries.

## What the framework fixes

1. **Subject.** A stream reports for one ERC-8454 Unit at a pinned version; the registry checks the Unit Registry and the boundary hash at opening and at every close.
2. **Two independent checks.** Native quantities roll forward per series with explicit crossings (in, out, mint, burn, adjust, internal); amounts balance per posting and per account in one unit of account under the policy. One ETH swapped for a license is fully described in quantities and not at all in result terms until the ETH's cost lot is known; two units with the same transaction hash report different gains.
3. **Recognition and measurement under a declared policy.** The policy is content-addressed and pinned by the stream: unit of account, recognition basis, chart, cash scope, measurement rules. ERC-8454 roles are tags on the chart, not profit rules: a borrowed 100 is cash and a liability, a router that forwards 98 of 100 has 2 of income.
4. **A close commits to its books.** Journal root, trial balance root, quantity register root, totals, activity and the canonical close document; the registry computes `closeHash`.
5. **Carrying forward and revising are two relations.** `prevCloseHash` carries from the previous period; `revises` restates a period while the original stays readable; later periods become `affected` until re-issued with an opening bridge; a correction reference is used once.
6. **Authorization, not control.** A Self stream rests on a reporting authorization: verified on chain for the Definition Controller and for controller grants, declared for a Unit Definition authority or an external document, and required in every case. A frozen Unit can still report. Observers keep books under their own name.
7. **Statements and notes.** Position, result, flows (operating, investing, financing, carried in, non-cash support), reconciliation of net assets, and notes for rights/restrictions/commitments (owned free, owned restricted, held for others, future delivery), external support, capacity, measurement gaps and coverage. A missing amount is a gap, never zero.
8. **Reviews.** Any account records what it checked (commitment, recomputation, source check, assurance, dissent) and with what conclusion; readers report committed, recomputed, source-checked and coverage separately.

## Kernel

A thin registry (Tier A) that enforces issuance authorization, one normal successor per period and ordered revisions, and records reviews; an optional journal (Tier B) that checks every posting and seals periods into the roots a close commits to. Both share one data model and one set of vectors: the on-chain replay of every acceptance case produces the same roots and close hashes as the off-chain reader. Requires ERC-165 and ERC-8454 only; no contract-clock interface. Publication to ERC-8454 uses an extension assertion whose `contentHash` is the `closeHash`.

## What is in the repository

- Full ERC text passing eipw.
- `ATBRegistry` and `ATBJournal` with 38 tests (authorization, succession, revisions, affected flags, reviews, posting rules, single-use corrections, sealing) including the on-chain replay of all eleven acceptance-case journals.
- JSON Schemas (chart, policy, journal, period close, review, authorization, consolidation basis), the Base Chart v1 and a base policy.
- Eleven acceptance-case journals with expected closes: a sponsor-settled bill and its free-quota twin, a package without a wallet, a swarm project ledger with and without the matching booking, an ETH-for-license swap at two cost lots and with a missing lot, prepaid capacity consumed and written down, and a January bill found in March with the full restatement chain.
- A reference reader that replays a journal into trial balance, quantity register, statements, notes and indicators, and reproduces every hash.
- A Sepolia evidence script rehearsed on a local chain; the run against the live ERC-8454 registries and its record follow.

## Questions for reviewers

1. Is the pair (quantity register per series, trial balance per unit of account) the right minimum, or should the close also commit to a per-series cost-lot table so that disposal results are reproducible without the policy's lot records?
2. The Base Chart v1 is normative-optional and the five classes plus cash-flow activity are mandatory semantics. Is that the right split, or should more flags (restricted, custody, capacity) be mandatory?
3. Revisions keep originals and mark later periods affected; estimate changes go to the current period. Should the registry also enforce that an affected close is re-issued before a further period is opened?
4. Reporting authorization is verified on chain only for controllers and their grants. Is a Unit Definition `authorities` entry worth a registry-level check (by boundary hash and a Merkle proof into the definition), or is the declared label enough?

Feedback welcome.

---

## Sepolia evidence (edit to the first post)

**Sepolia evidence (2026-12-06).** 19 transactions in blocks 12283059 to 12283095, every receipt successful. All five contracts are Sourcify exact matches: `ATBRegistry` `0xB22f272eB616735b0E3399962c97F4060a52Af5C`, `ATBJournal` `0xe601B0263817cFBa4E0011535Ec5C115de9a408F`, and the linked libraries `ATBRegistryLogic` `0xFdf6B1084e5CA784df3119B1B47f3e0E5Bbf62ec`, `ATBJournalPosting` `0x6Bd0189EF0a5DAdb9ee27e1f89d38C104aAc79b1`, `ATBJournalSealing` `0x093C4bf299A3C1E41A4Ee78C550162dF8058b3dc`. A Self stream for Unit 32 on the live ERC-8454 Unit Registry carries the six postings of acceptance case 1. The registry sealed period 1 through the journal and recorded a close whose journal, trial balance and quantity roots are identical to the published vector (close hash `0xdcf633f4…7f20`; net result -20.00, operating cash flow +50.00, non-cash support 90.00, net assets 120.00). A second key recorded a recomputation review, and the close was published as an ERC-8454 extension assertion (kind 4, content hash = close hash). Code deposit on Sepolia costs about 1,550 gas per byte at present, so the contracts delegate their logic to linked libraries to keep each deployment under the 2^24 per-transaction limit; interfaces and commitments are unchanged. Record: `deployments/sepolia.json` and `docs/sepolia-evidence.md` in the repository.

---

## Revision 1: reply to the review (posts 3 and 5)

@MconnectDAO the five points are now in the text (PR #2323 updated, repository updated). Contracts and interface identifiers are unchanged; the changes land in the close document, the policy and the reader rules.

**1. Lot tables for disposals** (new Section 5.6; Sections 4.4, 11)
The close document carries a lot table and `lotTableRoot`, committed through `documentHash` and therefore through `closeHash`, so the cost relieved and the gain or loss of every disposal can be rebuilt from the published close alone. The policy names the lot method (`fifo`, `average`, `specific-id`) and the lot-measured accounts. Quantity without a lot record is relieved first and is a measurement gap, never zero, and each lot-measured account must tie to the closing cost of its lots. One difference from the suggestion: the table covers every lot-measured holding with a balance, not only the series with a disposal in the period, because a disposal in period n+1 can only be rebuilt from the lots that period n carried out. The root sits in the document rather than in `CloseInput`: the commitment is the same, the interfaces do not change, and the on-chain journal is not asked to apply a measurement method.

**2. Mandatory flags** (Sections 6.1, 4.4, 5.4, 12)
`restricted` and `custody` are mandatory for every chart and are listed with `cash-scope` in the policy's `flagsApplied`; `capacity` stays optional. What a reader does when a flag is missing: note (a) is reported as not determinable and listed in a new note (f), disclosure gaps, and the freely usable funds and runway indicators are withheld. An unflagged asset is never presented as free.

**3. Affected close and the next period** (Sections 5.5, 4.4, Rationale)
No hard block; the registry already accepted the next period. Finality is reported by readers from the published versions and their `closedAt`: superseded, final, provisional within the policy's `reissueGraceDays`, overdue after. Two details. The reader walks the whole `prevCloseHash` chain, because `isAffected` compares with the previous period only: a close that carries from an affected close is not itself affected, but it is not final either. And there is no stored `hasAffectedPredecessor` field, because a field written at close time cannot reflect revisions published later.

**4. Verified or declared authorization** (Sections 4.2, 7.3)
Every close document states `kind`, `verified` and `basis` (`verified-onchain`, `declared` or `observer`), and readers check them against `streamOf`. Both paths stay; a proof-based check of Unit Definition authorities is left to a later profile.

**5. Base policy profiles** (Section 4.4, Rationale, Security)
Three named base profiles: USD accrual FIFO, USD accrual moving average, USD settled FIFO. Every policy declares `base`, `derived` (its base and a list of deviations) or `custom`, and readers report comparability on that basis; a policy that claims `base` without matching a published `policyId` is reported as custom.

**Samples for testing.** New vectors: 4d and 4e (the same sale of 1.5 ETH out of two lots: gain 550 under FIFO, 450 under moving average) and 5b (March closed while February is affected; provisional, then overdue, then final after re-issue). `node tools/resolve.js assets/erc-8548/vectors/cases/<case>.journal.json [--at <time>]` prints the lot table, the disposals, the tie-out and the status of every close at a given time. Results against your own series are welcome.

**Sepolia evidence (2026-12-11).** On the same contracts, a new Unit 33 with two Self streams under the FIFO base profile. Stream 3 replays case 4d: its close `0x2b85b779…2707` commits to the lot table with root `0xd1823666…2539`, identical to the vector (cost relieved 1,700, gain 550, account 1400 tied to its lots), and is published as an ERC-8454 extension assertion. Stream 4 replays case 5b: March v1 was accepted while February was affected; `isAffected(March v1)` was false at its own close and became true after February v2; with the recorded `closedAt` values the reader reports February v1 and March v1 provisional until re-issue and every latest version final after March v2. 26 transactions; record in `deployments/sepolia-r1.json` and `docs/sepolia-evidence.md`.

---

## Revision 2: reply to it44 (post 7)

@it44 both points confirmed against the code, and both are now answered in the text (PR #2323 updated, repository updated). Function signatures and interface identifiers are unchanged; the `Close` record gains one field, `authorizationVerified`, so the contracts were redeployed.

**1. `setIssuer` and the authorization** (Sections 4.1, 4.2, 9.1)
Rotation stays open to any nonzero account: losing a key must not end a stream, and the registry cannot tell a new key of the same actor from another party. Rotation no longer carries the authorization over. For kinds 1 and 2, `closePeriod` checks the account that records the close, at that block (kind 1: the Unit's Definition Controller; kind 2: a `grantReporting` grant to that account), and stores the result in the close as `authorizationVerified`. A stream handed to an account the controller never approved keeps publishing, but each of its closes is recorded as not verified, its document states `lapsed`, and readers present it as declared. `setIssuer` itself does not check: a rejection there would also block a rotation that the controller approves afterwards by granting reporting to the new key, which makes the following closes verified again. `streamOf(...).authorizationVerified` keeps one meaning, the result at opening.

**2. Revocation after opening** (Sections 4.2, 7.3, Rationale, Security)
Covered by the same check. After `grantReporting(..., false)` the next close is accepted and recorded as not verified; after a new grant, later closes are verified again; the same holds for kind 1 when the Unit's controller changes. Nothing is rejected, for the liveness reason of revision 1. Readers take the flag from `closeOf`, not from `streamOf`; a call to `isReportingDelegate` at reading time is not needed, since it answers for the current block, and a close that was authorized when it was recorded stays verified after a later revocation. The validity window remains the mechanism for the declared kinds 3 and 4 only, where readers also compare the close's `issuer` with the issuer the authorization record names and report a close by any other account (after `IssuerChanged`) as not covered by the record.

**Samples for testing.** New vector 6: a delegated stream that is verified, revoked, granted again and rotated to an unapproved key, with the authorization stated in each close. `node tools/resolve.js assets/erc-8548/vectors/cases/case-6-delegation-lapses.journal.json` prints it per close. Four registry tests cover rotation, revocation and re-grant, a change of controller, and the declared kinds.

**Sepolia evidence (2026-12-13).** New deployment, all five contracts Sourcify exact matches: `ATBRegistry` `0x4efC46859381ec45f70Bc81708673Ea765Ab5510`, `ATBJournal` `0x553744215FCDdC9087a1022d5AbA0f5048e99C2F` (libraries in the record). Stream 1 on Unit 33 replays case 6 under kind 2: the controller grants reporting to a second key, which opens the stream; the controller revokes the grant and restores it; the delegate then rotates the stream to a third key the controller never approved. `closeOf` returns `authorizationVerified` true, false, true, false for the four closes, as in the vector, each matching the basis its document commits to (`verified-onchain`, `lapsed`, `verified-onchain`, `lapsed`); `streamOf(1)` names the new issuer and still shows true, the result at opening. The postings and closes of the lapsed periods were accepted. 24 transactions; record in `deployments/sepolia-r2.json` and `docs/sepolia-evidence.md`.

---

## Revision 3: reply to it44 (post 9)

@it44 confirmed against c1f79f5: for kind 2, `openStream` and `_authorizedAtClose` read only `reportingDelegate`, which is keyed by Unit and account without the account that made the grant, so a grant made by a former controller kept verifying. Section 4.2 and the comment above `_authorizedAtClose` both say that a change of controller lapses the authorization, so the code was wrong, not the text.

**Revision 3** (Sections 4.2, 9.1, Rationale, Security)
The registry records each grant under the controller that makes it and counts it only while that account is the Unit's Definition Controller, both when a stream is opened and at every close; `isReportingDelegate` answers the same test. After `setController` the grants of the former controller verify neither a new stream nor a close; the new controller grants again the reporters it wants and does not have to find the old grants first. If control returns to the account that made a grant, that grant counts again. A close that fails the test is still accepted and recorded as not verified, as in revision 2. Function signatures, events and interface identifiers are unchanged; the storage layout changed, so the contracts were redeployed.

**Samples for testing.** New vector 7: grant, close (verified), change of controller, close (lapsed), grant by the new controller, close (verified). Two new registry tests cover a former controller's grant at opening and at close, and a grant that counts again when control returns.

**Sepolia evidence (2026-12-15).** New deployment, all five contracts Sourcify exact matches: `ATBRegistry` `0xAC42c53129d69F20e7224039760b32BC8138f6fD`, `ATBJournal` `0x55015eb8De711fd52F645C39F0475ea0FC9cAEaa` (libraries in the record). On Unit 34, registered for the run, the deployer as controller grants reporting to a second key, which opens stream 1 under kind 2 and closes August (verified). The deployer then hands the Unit to a third key with `setController`. From that block `isReportingDelegate` returns false for the second key, a call to `openStream` by it reverts with `NotReportingDelegate`, and its September close is accepted and recorded as not verified (`lapsed`). The new controller grants the second key; October is verified. `closeOf` returns `authorizationVerified` true, false, true, as in the vector. 20 transactions; record in `deployments/sepolia-r3.json` and `docs/sepolia-evidence.md`.

Thanks for reading it a second time.

---

## Revision 4: reply to it44 (post 11) and ariel3samael57-sonof (post 12)

@it44 thanks for checking it on chain; the event now names the controller. @ariel3samael57-sonof thanks for the straddle case. Both go into revision 4.

**Revision 4** (Sections 4.4, 5.3, 9.1, Rationale, Test Cases)

`ReportingGranted` names the controller that made or withdrew the grant: `event ReportingGranted(address indexed unitRegistry, uint256 indexed unitId, address indexed account, address controller, bool allowed)`. Interface identifiers do not change, since events are not part of them; the bytecode does, so the contracts were redeployed.

1. **Recognition.** Under `atb:policy:base-usd-accrual-fifo@1` the two parties follow two rules of the same profile. The buyer recognizes the expense when the service is received, measured by the meter: usage up to `periodEnd` is an expense and a payable of period 1, whether or not escrow has released. The provider recognizes service income when the service has been delivered and the consideration is unconditional; while a dispute window is open it is not, so the income falls in period 2, when escrow releases, for the amount released. Under the settled profile both recognize at settlement. Escrowed funds stay an owned but restricted asset of the payer (account 1500) until release and lie outside the cash scope. Escrow that funds the consideration of a service is a provider payment, so the deposit is an operating outflow and a return from escrow an operating inflow; a pledge that secures an obligation without paying it stays financing. A profile that recognizes provider income at metering, with a refund liability, is a derived profile and lists that deviation. No base profile changes, since that would change every `policyId` that cites it.
2. **Inputs of an accrued amount.** `measurementHash` commits to the measurement record, but until now the record had a fixed shape only for cost lots. Section 5.3 adds a metered entry: account, meter unit and class (GPU-seconds by compute class, or tokens by direction), the interval `[from, to)`, quantity, rate, rounding rule (`half-even`, `half-up` or `down`) and the hash of the meter attestation, dispute ruling or release record. It is required for every leg whose amount follows from metered usage. Readers recompute `quantity * rate` under the rule, as they do for lot reliefs, and report a mismatch or a missing leg. The entry fixes the inputs; the period of recognition stays with the policy.
3. **The straddle.** A partial refund decided after period 1 was closed is new information: an estimate change posted in period 2 (kind 2, with a `correctionRef` naming the accrual), and period 1 is not revised. A revision is for an error in information available at the close, such as a misread meter attestation.

**Samples for testing.** New vectors 8a (buyer) and 8b (provider). 8a: 100 escrowed; August usage of 6,000 GPU-seconds at 0.01 accrued as an expense and payable of 60; in September a dispute is upheld for 500 GPU-seconds, an estimate change of +5 (kind 2), and escrow releases 55 and returns 45. August result -60, operating -100; September +5, operating +45; August stays version 1. 8b: no income in August while the consideration is conditional, 55 of service income in September on release. A reader test checks that a metered entry giving 61.00 for a posting of 60.00 is reported.

**Sepolia evidence (2026-12-19).** New deployment, all five contracts Sourcify exact matches: `ATBRegistry` `0xD6da2AC324e8E3B473464A0606ef48EcB396AC00`, `ATBJournal` `0x40b28eddad16Fc9Bb97891567CE82d1174150140` (libraries in the record). Two Units are registered for the run: Unit 35, the buyer, and Unit 36, the provider. The deployer, controller of Unit 35, grants reporting to a second key; the `ReportingGranted` log carries `controller` (the deployer) and `allowed = true` in its data. That key opens stream 1 under kind 2 and replays case 8a; the deployer opens stream 2 on Unit 36 under kind 1 and replays case 8b. All four closes are verified, and August stays version 1. `closingOf` reads back free funds 200.00, escrow 100.00 and the payable -60.00 for the buyer in August, free funds 245.00 with escrow and payable at 0.00 in September, and service income of 55.00 for the provider in September. The trial balance and quantity roots equal the vectors. 26 transactions; record in `deployments/sepolia-r4.json` and `docs/sepolia-evidence.md`.
