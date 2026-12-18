# Acceptance cases

Each case is a journal under `assets/erc-8548/vectors/cases/`, replayed by the reference reader (`tools/lib/atb.js`) into the expected close in `assets/erc-8548/vectors/<case>.expected.json`, and replayed again on chain through `ATBJournal` and `ATBRegistry` by `test/vectors.test.js`, where every root, total and close hash must be identical. Amounts are USD with two decimals under the Base Chart v1 and the base policy.

## Case 1: a sponsor settles the agent's model bill

Opening cash 50 against contributed capital 50 (`carry-over`). Task accepted: receivable 100, task income 100. 80 received (operating). Inference 30 paid by the agent (operating). Provider bill 90 owed by the agent: inference expense 90, payable 90. The sponsor settles the bill as a non-repayable contribution: payable 90 cleared, contributed capital 90, `support = obligation-settled`.

| Output | Result |
|---|---|
| trial balance (balances) | debit: cash 100, receivables 20, inference expense 120 = 240; credit: contributed capital 140, task income 100 = 240; movements 440 = 440 |
| statement of result | income 100, expenses 120, net -20 |
| statement of flows | carried in 50, operating +50, investing 0, financing 0, closing 100; non-cash support 90 |
| statement of position | assets 120, liabilities 0, net assets 120 |
| reconciliation of net assets | 0 + 50 (carried in) + 90 (non-cash contribution) - 20 = 120 |

The two true figures, +50 of operating cash and -20 of result, come from one set of books.

## Case 1b: the same agent on a free quota

The provider grants a revocable free quota instead of billing. The quota is recorded as a quantity on the capacity account with `support = free-resource` and its terms, then consumed (`burn`). Nothing is booked in amounts. Result +70, operating +50 unchanged, non-cash support 0, one free-resource disclosure naming the provider and the terms. The 90 of replacement cost appears only as a scenario in the dimensions, with its pricing basis, never as an amount.

## Case 2: a package without a wallet

The package is an ERC-8454 Unit with a skill and a royalty right and no agent element. The license assigns royalties to the package; hosts H1 and H2 collect on its behalf; the package's reporting authority is named in its Unit Definition (authorization kind 3, declared). H1 collects 40 and remits in two transfers (25 and 15) to two custodian addresses; H2 collects 25 and has not remitted.

Income 65; receivable from H2 25; funds held by a custodian for the package 40; the royalty-right series has quantity 1 although sixty and forty instances run on the two hosts. Splitting the remittance across addresses settles one receivable and creates no income.

## Case 3: a swarm project ledger

Member A earns 100 from an external client and buys a verification service from member B for 30 (cash). B pays an external model cost of 10. Member books: A income 100, expenses 30, result 70; B income 30, expenses 10, result 20. The project ledger (consolidation basis `project-portfolio`) carries both members' postings with a `member` dimension; the intra-group pair is marked `intraGroup` and eliminated by one kind-3 posting (B's income against A's expense).

| | income | expenses | result |
|---|---|---|---|
| sum of member books | 130 | 40 | 90 |
| project ledger | 100 | 10 | 90 |

The result is the same either way; the scale and the margin are not. The test checks income and expenses, not only the result. In variant 3d B never booked the 30: the reader reports one unmatched intra-group difference of 30 and no elimination may be posted.

## Case 4: heterogeneous exchange and measurement

Opening: 200 USDC and 1 ETH held at a cost of 1,000. The ETH is swapped for a software license measured at 1,500 (policy fair value of the consideration at the trade time, from an ERC-8454 receipt): debit license 1,500, credit ETH 1,000, credit gain 500; quantities ETH -1 (out), license +1 (in); no cash flow. Then 1,000 inference units are bought for 100 (operating outflow; the capacity flag records the purchase), 400 are consumed (expense 40, `burn`), and the remaining 600 are written down by 20.

| Output | Result |
|---|---|
| quantities | ETH 0, license 1, units 600 |
| result | income 500, expenses 60, net 440 |
| flows | carried in 200, operating -100, closing 100 |
| capacity note | units: acquired 1,000, consumed 400, closing 600, carrying amount 40 |

The opening ETH carries its lot record (ETH-2026-09-01, 1 ETH, 1,000); the swap relieves it under FIFO and the lot table shows the lot opened and relieved, with the crypto-asset account tied to its lots.

Case 4b: the same swap by a unit whose lot cost is 1,400 gives a gain of 100. Case 4c: the lot cost is unknown; the swap is recorded in quantities only with a measurement gap; the lot table shows the ETH as quantity without a lot record, the relief has no cost and the tie-out is not claimed; the close lists the gap and the statements it affects and withholds the coverage ratio. Nothing is entered as zero.

## Cases 4d and 4e: partial disposal under two named profiles

Opening: 100 USDC and 2 ETH in two lots, ETH-2026-09-01 (1 ETH, 1,000) and ETH-2026-10-15 (1 ETH, 1,400). 1.5 ETH are sold for 2,250 USDC (investing inflow).

| Output | 4d, `base-usd-accrual-fifo` | 4e, `base-usd-accrual-average` |
|---|---|---|
| cost relieved | 1,000 + 700 = 1,700 | 1.5 x 1,200 = 1,800 |
| gain on disposal | 550 | 450 |
| lots carried out | ETH-2026-10-15: 0.5 ETH at 700 | average pool: 0.5 ETH at 600 |
| crypto assets (1400) | 700, ties to the lots | 600, ties to the lots |
| flows | investing +2,250, closing cash 2,350 | the same |

A reader rebuilds the lot table from the journal and the lot records, compares `lotTableRoot`, recomputes the relief under the method and checks it against the posted credit to 1400. Booking the 4d sale as if the October lot had gone first is reported as a relief mismatch and as a failed tie-out; the same booking is valid under specific identification.

## Case 5: restatement, authorization and replay

| Close | Content |
|---|---|
| January v1 | income 50, expense 40, result +10 |
| February v1 | income 30, expense 25, result +5; `prevCloseHash` = January v1 |
| January v2 | `revises` January v1; a January bill of 30 found in March is restated into January (kind 5, `correctionRef = corr:jan-inference-bill`); result -20; payable 30 |
| February v2 | `revises` February v1; `prevCloseHash` = January v2; opening bridge: payable 0 to 30, inference expense 40 to 70; its own result still +5 |
| March v1 | the bill is paid: cash -30, payable 0, result 0 |

After January v2 is published, February v1 is `affected` (its prev is no longer the latest January) until February v2 is issued. A second booking of `corr:jan-inference-bill` as a prior-period adjustment in March is rejected by the journal (`CorrectionAlreadyUsed`) and flagged by the reader. Closing cash 85, net assets 85.

With the close times of the journal, February v1 is provisional from the recording of January v2 (10 March) until February v2 (12 March).

## Case 5b: the next period while an earlier one is affected

The facts of case 5 with a different order: March v1 is closed on 2 April from February v1 while February is affected; February v2 follows on 20 May and March v2 on 21 May. The registry accepts every close.

| Time | Status reported by the reader (grace window 30 days) |
|---|---|
| 5 March | January v1 final, February v1 final |
| 11 March | January v1 superseded, January v2 final, February v1 provisional |
| 3 April | February v1 provisional, March v1 provisional (it carries from February v1) |
| 15 April | February v1 overdue, March v1 overdue |
| 20 May (after February v2) | February v2 final, March v1 overdue |
| 22 May | every latest version final |

On chain, `isAffected(March v1)` is false until February v2 exists, because it compares with the previous period only; the reader walks the chain of `prevCloseHash` and sees the affected February v1 behind it.

The authorization rules are exercised in `test/registry.test.js`: a Definition Controller without an authorization record cannot open a Self stream; a non-controller with an external document opens a Self stream that is recorded as declared, not verified; a frozen Unit reports under a declared authorization; observers never carry an authorization. The replay identity is exercised in `test/vectors.test.js`: the same public journals produce the same five close hashes on chain and off chain.

## Case 6: a delegation that lapses and returns

A reporting agent opens a Self stream under a delegation of the Definition Controller (kind 2); opening balance 300 USDC, inference of 20 paid each month.

| Step | Close | `authorizationVerified` in the close | Document basis |
|---|---|---|---|
| delegation in force | August | true | `verified-onchain` |
| controller revokes the delegation | September (accepted) | false | `lapsed` |
| controller grants it again | October | true | `verified-onchain` |
| issuer rotates the stream to a key the controller never approved | November (accepted) | false | `lapsed` |

The stream's own `authorizationVerified`, the result at opening, stays true. Readers take the flag of each close from `closeOf` and present lapsed closes as declared. The same sequence is exercised for kind 1 by changing the Unit's controller in `test/registry.test.js`.

## Case 7: a delegation across a change of controller

A reporting agent opens a Self stream under a delegation of the Definition Controller (kind 2); opening balance 300 USDC, inference of 20 paid each month.

| Step | Close | `authorizationVerified` in the close | Document basis |
|---|---|---|---|
| delegation of the controller in force | August | true | `verified-onchain` |
| the Unit's controller changes; the grant was made by the former controller | September (accepted) | false | `lapsed` |
| the new controller grants the same agent | October | true | `verified-onchain` |

A reporting grant is recorded under the controller that made it and counts only while that account controls the Unit. After the change of controller the agent can no longer open a new stream under the old grant, and `isReportingDelegate` returns false until the new controller grants it; if control returned to the former controller, its grant would count again. Both points are exercised in `test/registry.test.js`.

## Case 8: a metered service settled from escrow after the period

**8a, the buyer.** Opening balance 300 USDC. On 20 August the buyer escrows 100 USDC for GPU compute metered at 0.01 USD per GPU-second; a dispute window follows each monthly meter attestation.

| Step | Period | Posting | Amounts |
|---|---|---|---|
| escrow deposit | August | normal, operating | escrow `1500` +100 / free funds `1000` -100 |
| August usage, 6,000 GPU-seconds (metered record) | August | normal | compute expense `5010` +60 / payable `2000` -60 |
| dispute upheld for 500 GPU-seconds (metered record) | September | kind 2, `corr:c8-dispute-500s` | payable +5 / compute expense -5 |
| escrow releases 55 to the provider | September | normal, USDC out | payable +55 / escrow -55 |
| escrow returns 45 | September | normal, operating | free funds +45 / escrow -45 |

| Close | Result | Operating flows | Free funds | Escrow | Payable |
|---|---|---|---|---|---|
| August v1 | -60 | -100 | 200 | 100 | 60 |
| September v1 | +5 | +45 | 245 | 0 | 0 |

August is not revised: the refund is new information of September. A revision would be for an error in information available at the August close, such as a misread attestation.

**8b, the provider.** Opening balance 500 USDC. In August the provider delivers the 6,000 GPU-seconds and pays 20 USDC for its own capacity; while the dispute window is open the consideration is conditional and no income is recognized. On 10 September escrow releases 55 USDC for 5,500 GPU-seconds: service income `4010` of 55, measured by the metered record, operating inflow 55. August result -20, September +55.

A reader recomputes every metered amount from quantity, rate and rounding; `tools/test/atb.test.js` checks that a record giving 61.00 for a posting of 60.00 is reported (`MeteredAmountMismatch`), as is a record naming an account the posting does not touch (`MeteredAccountMissing`).
