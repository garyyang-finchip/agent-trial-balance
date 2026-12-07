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
