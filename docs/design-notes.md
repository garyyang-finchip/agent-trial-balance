# Design notes

These notes record the decisions behind the first package of the Agent Trial Balance (ATB) and the reasons for them. The normative text is `ERCS/erc-8548.md`; where the two differ, the ERC text governs.

## Position

ERC-8454 defines what an AIFi Unit is (boundary, rights, roles) and what it is worth (observations, valuation receipts). ERC-8458 publishes gross receipts of one agent wallet in one token. ERC-7776 lets a share-issuing protocol publish corporate figures. None of them says which facts a unit recognizes, in which period and account, how its position and result are rebuilt from entries, or who carries its running costs. ATB is that layer: books, a close that commits to them, succession, authorization and reviews.

One sentence: *ATB defines how an AIFi Unit records economic events, reconciles native quantities, and publishes a trial balance and financial statements that readers can reproduce under a declared accounting policy.* The operative qualifier is "under a declared accounting policy": the same facts admit several lawful measurement bases, and the same boundary, policy, inputs and revisions must give the same result.

## Three rules

1. A report has a definite subject, a boundary of rights and obligations, and a period.
2. The native quantity of every homogeneous asset or right rolls from opening to closing.
3. Every recognized economic event has a balanced financial effect under the declared measurement basis, traceable to its basis.

The earlier formulation "all denominations sum to zero" was dropped. One ETH exchanged for a license is fully described in quantities and not at all in result terms until the ETH's own cost and the license's measurement are known; two units with the same transaction hash report different gains because their cost lots differ (acceptance case 4 and 4b). Quantities and amounts are therefore two checks, carried by the same posting.

## Decisions

| # | Decision | Where in the ERC |
|---|---|---|
| D1 | The subject is an ERC-8454 Unit at a pinned version; the registry verifies the Unit Registry (ERC-165 id `0x7128ef29`) and `versionOf` at opening and at every close. Boundary changes are carried by kind-4 postings. | Section 3 |
| D2 | Signed amount legs (debit positive) balancing per posting; quantity legs with explicit crossings rolling per holding; two independent checks. | Sections 5.1 to 5.3 |
| D3 | The raw layer may be quantity-only; a complete financial close needs recognition and measurement under the policy. Historic cost, amortization, impairment and disposal results derive from the pinned policy; the measurement record of each posting names its basis (cost lot, trade, invoice, contract, ERC-8454 receipt, policy rule) or declares a gap. | Sections 4.3, 4.4, 5.3 |
| D4 | The Base Chart v1 is normative-optional; the minimum semantics (asset, liability, net-assets, income, expense, cash-flow activity) are mandatory for every complete report. ERC-8454 roles are stackable tags on accounts. | Section 6.1 |
| D5 | Three primary statements plus the reconciliation of net assets and notes. Rights, restrictions and commitments are a conditional mandatory disclosure (owned free, owned restricted, held for others, future delivery), not an empty fourth statement. | Section 5.4 |
| D6 | Periods are UTC `[start, end)`, contiguous, closed after they elapse. Occurrence time, accounting period, evidence position and publication time are separate. No contract-clock interface; ERC-6372 is not required and not called. | Section 4.5 |
| D7 | Two succession relations: `prevCloseHash` (carry forward) and `revises` (restate). Originals stay readable; later periods become affected and are re-issued with an opening bridge; a correction reference is used once; estimate changes go to the current period as kind 2. | Section 5.5 |
| D8 | Review is an ATB close-level object (kind, conclusion, scope, report); publication to ERC-8454 uses `kind = 4` with `contentHash = closeHash` and profile `x:<owner>:atb:period-close@1`. A dissent is kept as the reviewer's statement and changes nothing else. | Sections 7, 10 |
| D9 | Self means authorized by the Unit: verified on chain for the Definition Controller and for controller grants, declared for a Unit Definition authority or an external document; a nonzero authorization record is required in all four cases; a frozen Unit reports under the declared kinds; observers are labelled. | Section 4.2 |
| D10 | Tier A (registry) is required and enforces issuance authorization, one normal successor per period and ordered revisions. Tier B (journal) is optional and checks every posting; both share one data model, one algorithm and one set of vectors, and the on-chain replay of every case equals the off-chain reader. | Sections 2, 6, 9 |
| D11 | Consolidation declares its basis (control, project portfolio, aggregation), members with their closes, inclusion periods and method; member postings carry a member dimension; eliminations are explicit postings; unmatched intra-group amounts are reported, never eliminated. `containedAt` discovers structure, not control. | Section 8 |
| D12 | At most four informative indicators (free liquid funds; operating net cash and runway; external support; expense coverage), each withheld when its denominator is zero or a gap affects the period. No self-sufficiency threshold. | Section 12 |
| D13 | Requires ERC-165 and ERC-8454 only. No signed-close protocol in v1. Other proposals are evidence or mapping sources. | preamble, Rationale |
| D14 | Title "Agent Trial Balance"; the normative subject is the Unit; the traditional statement names appear at first mention; "trial balance" is the account table, "period close" the whole commitment. | Sections 1, 5 |

## Three mappings that were changed on purpose

- **Roles do not decide profit.** A borrowed 100 is cash and a liability, result 0. A router that receives 100 and forwards 98 has 2 of fee income and 98 of pass-through (custody accounts, never result). Source, sink, conductor, pledge and container are tags; the chart's class decides where an amount lands.
- **Capacity is a dimension, not a replacement for investing.** Paying this month's API bill is operating; buying a multi-year right is investing; consuming prepaid units is an expense without cash flow. The capacity flag lets a reader add up "what was spent to obtain inference capacity" across all three.
- **Four numbers, counted once.** The same 100 can be owned-but-restricted in the notes and an asset in the position. Restriction is a flag on the account, not a second asset.

## Hashing and orders (part of the commitments)

- `accountId = keccak256(UTF-8(code))`; `seriesId`, `denominationId` likewise; `policyId`, `measurementHash`, `evidenceHash`, `dimensionsHash`, `documentHash` are canonical (JCS) hashes.
- `chartId = keccak256(abi.encode(ChartAccount[]))` with accounts sorted by `accountId`.
- `postingHash = keccak256(abi.encode(uint256 streamId, Posting))`.
- ATB Merkle: pairs `keccak256(min || max)`, odd node promoted, empty list zero, single leaf is the root.
- Trial balance rows in chart order for every account; quantity rows for every holding known at the close, sorted by `(accountId, seriesId)`.
- `closeHash = keccak256(abi.encode(headHash, bodyHash))` (Section 5.5 of the ERC).

A difference in any of these breaks interoperability; all of them are exercised by `vectors/` and by the on-chain replay test.

## Relation to the ERC-8454 integration

- Publication: `kind = 4` Extension, empty payload, `contentHash = closeHash`, profile `x:<owner>:atb:period-close@1`. The ATB registry's record is authoritative; the assertion points at it.
- An ERC-8454 observation of the period (asset stocks and crossings) may be published alongside so that AUF readers that do not understand ATB still see reconciled stocks and flows.
- A valuation receipt that uses ATB data takes the position snapshot through its inputs; it must not reference a close hash that would in turn contain the valuation.
- Series identifiers for ERC-8506 entitlements carry chain, home ledger and series id; a unit string alone (such as a GPU-second) does not identify an economic right.

## What is deliberately left out of v1

Prices and exchange rates (policy and ERC-8454 receipts), taxes, audit standards, cross-chain consolidation, event-to-posting mappings for ERC-8414, ERC-8338 and ERC-8506 (candidate mapping profiles), signed closes, and any numeric threshold of self-sufficiency.

## Revision 1: decisions on the first review

The first substantive review on the Magicians thread (topic 30650, posts 3 and 5) answered the four questions of the first post and raised a fifth point. Each was adopted as follows; contracts, interfaces and on-chain roots are unchanged.

| Point | Decision | ERC sections |
|---|---|---|
| Lot tables for disposals | A lot table with `lotTableRoot` in the close document, committed through `documentHash`; it covers every lot-measured holding with a balance, so that the next period's disposals can be rebuilt; the policy names the lot method (`fifo`, `average`, `specific-id`) and the lot-measured accounts; quantity without a lot record is relieved first and is a gap, never zero; a tie-out per lot-measured account | 4.4, 5.6, 11, Rationale |
| Mandatory flags | `restricted` and `custody` mandatory for every chart, listed with `cash-scope` in the policy's `flagsApplied`; `capacity` optional; without the two, note (a) is not determinable, appears in the new note (f) disclosure gaps, and the freely usable funds and runway indicators are withheld | 4.4, 5.4, 6.1, 12 |
| Affected close and the next period | No hard block (the registry already accepted the next period); finality computed by readers from the published versions and `closedAt`: superseded, final, provisional within the policy's re-issue grace window, overdue after; the chain of `prevCloseHash` is walked, because `isAffected` compares with the previous period only; no stored `hasAffectedPredecessor` field, since it could not reflect later revisions | 4.4, 5.5, Rationale |
| Verified or declared authorization | Every close document repeats `kind`, `verified` and `basis` (`verified-onchain`, `declared`, `observer`) and readers check them against `streamOf`; both paths stay; a proof-based check of Unit Definition authorities is left to a later profile | 4.2, 7.3, Security |
| Policy choice | Three named base profiles (USD accrual FIFO, USD accrual moving average, USD settled FIFO); every policy declares `base`, `derived` (with base and deviations) or `custom`; readers report comparability; a self-declared base that matches no published `policyId` is custom | 4.4, Rationale, Security |

New acceptance cases: 4d and 4e (the same partial disposal under FIFO and moving average) and 5b (a period closed while an earlier one is affected, with the status timeline). Cases 4 and 4b now carry structured lot records; case 5 carries close times and a status timeline.

## Revision 2: authorization after opening

A second review on the Magicians thread (topic 30650, post 7) asked two questions about the trust model after a stream is opened: `setIssuer` handed a stream to any account while the stream stayed "verified", and a revoked delegation (`grantReporting(..., false)`) did not affect later closes. Both were confirmed against the code.

| Question | Decision | ERC sections |
|---|---|---|
| Rotation to an account the controller never approved | Rotation stays possible (key loss must not end a stream), but it does not carry the authorization over: kinds 1 and 2 are re-checked at every close against the account recording it, and the result is stored in the close as `authorizationVerified`; the stream's own flag remains the result at opening | 4.1, 4.2, 9.1 |
| Revocation of a delegation, change of controller | Covered by the same check: the next close is accepted and recorded as not verified (`lapsed` in the document); a new grant makes later closes verified again; nothing is rejected, for the liveness reason of revision 1 | 4.2, Rationale |
| What readers rely on | `authorizationVerified` from `closeOf`, not from `streamOf`; a lapsed close is read as declared; for declared kinds the close's issuer is compared with the issuer named in the authorization record, whose validity window bounds a declared authorization | 4.2, 7.3, Security |

The `Close` struct gains one field; function signatures and interface identifiers are unchanged. The contracts were redeployed on Sepolia for this revision (run of 2026-12-13 in `docs/sepolia-evidence.md`). New acceptance case 6 runs the sequence verified, revoked, granted again, rotated to an unapproved key.

The expected vectors are written one row per line (`tools/lib/json-layout.js`): an object or array whose members are all scalars, or that fits in 120 columns, stays on one line. Their content is unchanged. With case 6 the pretty-printed vectors took the filing PR above the 20,000-line limit of GitHub's diff API, which the ethereum/ERCs CodeSpell job uses to list the changed files; the row layout brings the vectors from 22,528 to 7,907 lines.

## Revision 3: a delegation does not outlive its controller

A third review on the Magicians thread (topic 30650, post 9) found that a kind 2 grant survived `setController`: `reportingDelegate` was keyed by Unit and account only, so a former controller who had granted a second key of its own before handing the Unit over could keep recording verified closes, or open a new stream, until the new controller found and revoked that grant. Section 4.2 already said that a change of controller lapses the authorization; the code did so for kind 1 only. The code was corrected to match the text.

| Question | Decision | ERC sections |
|---|---|---|
| Who a grant speaks for | The registry records each grant under the controller that makes it (`unitRegistry => unitId => controller => account`); a grant counts only while that account is the Unit's Definition Controller | 4.2, 9.1 |
| Where the test applies | At `openStream` and at every close for kind 2, and in `isReportingDelegate`; a close that fails it is accepted and recorded as not verified, as in revision 2 | 4.2, 9.1 |
| A new controller | Grants again the reporters it wants; it does not have to find and revoke the grants of the former controller, which no longer count; if control returns to the former controller, its grants count again | 4.2, Rationale, Security |

Function signatures, events and interface identifiers are unchanged; the storage layout of the registry changed, so the contracts were redeployed on Sepolia (run of 2026-12-15 in `docs/sepolia-evidence.md`). New acceptance case 7 runs the sequence verified, controller changed, granted by the new controller.

## Revision 4: metered services settled from escrow

Two posts on the Magicians thread (topic 30650, posts 11 and 12). The first confirmed the revision 3 fix on chain and suggested naming the controller in `ReportingGranted`. The second asked how a metered service, consumed continuously and settled from escrow after a lag, is recognized by the buyer and by the provider, what the measurement record commits to, and how a refund decided after the close is booked.

| Question | Decision | ERC sections |
|---|---|---|
| Which grant an event speaks for | `ReportingGranted` names the controller that made or withdrew the grant, as a non-indexed field, so an indexer can follow grants per controller without reading storage. Events are not part of interface identifiers, which are unchanged | 9.1 |
| Recognition of a metered service | No profile changes. Under the accrual base profiles the buyer recognizes at consumption, measured by the meter (payables rule: when the service is received); the provider recognizes when the consideration is unconditional (service-income rule), which for escrow with a dispute window is the release. Under the settled profile both recognize at settlement | 4.4 |
| Escrow | An asset of the payer, owned but restricted (`1500`), outside the cash scope until release. Escrow that funds the consideration of a service is a provider payment (operating); a pledge that secures an obligation without paying it stays financing, as the base profiles say | 4.4 |
| A refund decided after the close | New information: an estimate change in the current period (kind 2 with a `correctionRef` naming the accrual); the closed period is not revised. A revision (kind 5) is for an error in information available at the close | 4.4, 5.3 |
| What a metered amount commits to | A `metered` entry in the measurement record: account, unit and class, interval, quantity, rate, rounding rule and attestation. Required for every leg whose amount follows from metered usage; readers recompute `quantity * rate` under the rule and report a mismatch or a missing leg. The record does not decide the period of recognition, which is the policy's | 5.3, Rationale |

Changing a published base profile would change its `policyId` and break every stream that cites it, so the recognition answer is given from the existing rules and a different treatment (provider income at metering with a refund liability) is a derived profile. The event change alters the registry's bytecode, so the contracts were redeployed on Sepolia (run in `docs/sepolia-evidence.md`). New acceptance cases 8a and 8b run the straddle for the buyer and the provider.
