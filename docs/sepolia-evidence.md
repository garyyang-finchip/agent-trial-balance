# Sepolia evidence

Status: pending the funding of the deployer. The script has been rehearsed end to end on a local chain (`npx hardhat run scripts/sepolia-evidence.js --network hardhat`), where the close hash computed by the chain equals the resolver's for acceptance case 1.

## Plan

Deployer: `0x17aB67E63c3881B095fe507B364Ca69e728B60ab` (session-generated; needs about 0.1 Sepolia ETH; the rehearsal used 7.0 M gas in total, of which 2.9 M for the Base Chart registration and 1.4 M for the close).

Live ERC-8454 registries on Sepolia (from the ERC-8454 evidence run):

- `AUFUnitRegistry`: `0xE4EcAf6f87A700962f33AAa1A8f4B8e02FA180f8`
- `AUFAssertionRegistry`: `0xC4f30AfAFFC9E5a7bDEd58c411B87ABe3FBbEd00`

Steps performed by `scripts/sepolia-evidence.js`:

1. Deploy `ATBRegistry` and `ATBJournal(registry)`.
2. Register the FOGA reference Unit on the live `AUFUnitRegistry` with the deployer as Definition Controller; the Unit Definition (minimal, with a `financial-reporting` authority) is written to `deployments/sepolia.json`.
3. Open a Self stream (authorization kind 1, verified on chain) bound to the journal; register the Base Chart v1; bind the stream.
4. Replay acceptance case 1 posting by posting; each on-chain posting hash equals the resolver's.
5. Close period 1 with the resolver's roots; the chain's seal and close hash must agree.
6. Record a recomputation review from a second key.
7. Publish the close as an ERC-8454 extension assertion (`kind = 4`, `contentHash = closeHash`, profile `x:finchtech.ai:atb:period-close@1`).

Run:

```
SEPOLIA_RPC_URL=<rpc> DEPLOYER_PK=<key> npx hardhat run scripts/sepolia-evidence.js --network sepolia
```

Outputs: `deployments/sepolia.json` (addresses, Unit, stream, posting hashes, close, review, assertion, every transaction hash) and `deployments/sepolia.period-close-1.json` (the close document whose canonical hash is the `documentHash` on chain).

## Record

To be filled after the run.
