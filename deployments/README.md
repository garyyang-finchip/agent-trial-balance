# Deployments

Records of evidence runs of the reference implementation on Sepolia, written from `tools/sepolia/build-txs.js` (see `docs/sepolia-evidence.md`).

- `sepolia.json`: the run of 2026-12-06 (contracts, Unit 32, stream 1, acceptance case 1, review, ERC-8454 assertion); `sepolia/` holds the documents its hashes commit to, including `policy-v0.1.json`, the policy in force for that run.
- `sepolia-r1.json`: the revision-1 run of 2026-12-11 on the same contracts (Unit 33; stream 3, case 4d with its lot table; stream 4, case 5b with revisions, re-issue and the finality timeline; one ERC-8454 assertion); `sepolia/r1/` holds its Unit Definition, authorization and close documents.
- `sepolia-r2.json`: the revision-2 run of 2026-12-13 on a new deployment (the `Close` record gains `authorizationVerified`; Unit 33; stream 1, case 6 under a delegated authorization that is revoked, granted again and lost on rotation); `sepolia/r2/` holds its authorization and close documents.
- `sepolia-r3.json`: the revision-3 run of 2026-12-15 on a new deployment (reporting grants keyed by the controller that made them; Unit 34; stream 1, case 7 under a delegation whose Unit changes controller); `sepolia/r3/` holds its Unit Definition, authorization and close documents.
- `sepolia-r4.json`: the revision-4 run of 2026-12-19 on a new deployment (`ReportingGranted` names the controller; Units 35 and 36; stream 1, case 8a under a delegation whose grant event names the controller; stream 2, case 8b under kind 1); `sepolia/r4/` holds its Unit Definitions, authorizations and close documents.
