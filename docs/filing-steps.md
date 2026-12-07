# Filing steps

The order used for the earlier proposals of this family: repository, Magicians thread, `discussions-to`, fork branch, PR, PR link in the thread, number assignment, rename.

## 1. Repository

Create the public repository `garyyang-finchip/agent-trial-balance` (CC0-1.0, default branch `main`) and upload the package. Nested dotfiles to add by hand through "Create new file" if the web upload drops them: none in this package (`.gitignore` is at the root).

Verify from a fresh clone:

```
npm ci
npm run check
```

## 2. Magicians thread

Post `docs/magicians-post.md` (title, category ERCs, body). Note the topic URL.

## 3. discussions-to

Regenerate the filing package and the ERC source with the topic URL:

```
python3 scripts/make-filing-package.py --number 9999 --discussions-to https://ethereum-magicians.org/t/<slug>/<id>
```

The script rewrites `discussions-to` in `ercs-pr-package/ERCS/erc-9999.md`; apply the same line to `ERCS/erc-8548.md` in the repository (the script prints the line).

## 4. Fork branch

On `ethereum/ERCs`, use "Create new file" at `ERCS/erc-9999.md`, paste the file, and choose "Propose changes"; this creates a branch in the fork cut from the current upstream master. Rename the branch from `patch-N` to `add-erc-agent-trial-balance`. Verify with the compare URL that the branch is upstream master plus this one file.

Upload `ercs-pr-package/assets/erc-9999/` onto the branch (folder upload; the web UI refuses a single commit above roughly 25 MB, this package is far below). The asset links in the ERC text are written `../assets/eip-9999/...`, as the ERCs site renames `erc-*` to `eip-*`.

## 5. Pull request

Open the PR from `add-erc-agent-trial-balance` to `ethereum/ERCs:master`, title `Add ERC: Agent Trial Balance`. Body: one paragraph (the Abstract's first sentence), the Magicians link and the repository link. No attribution lines.

CI to watch: EIP Walidator (eipw), Link Check, Markdown Linter, CodeSpell, HTMLProofer. The three red "Markdown Linter" annotations present on every ERC PR are the workflow's own grep bug.

## 6. Thread update

Edit the first post: replace "PR to be added after filing." with the PR link.

## 7. Number assignment

When an editor assigns the number in a review conversation on the ERC file, answer inside that conversation after CI is green and resolve it; then

```
python3 scripts/make-filing-package.py --number <N> --discussions-to https://ethereum-magicians.org/t/erc-<N>-agent-trial-balance/<id>
```

Delete `ERCS/erc-9999.md` and `assets/erc-9999/` on the branch, upload `ERCS/erc-<N>.md` and `assets/erc-<N>/`, retitle the Magicians topic `ERC-<N>: Agent Trial Balance`, and update `discussions-to` in the repository source. The repository keeps the source names `ERCS/erc-8548.md` and `assets/erc-8548/` with the number set inside.

## 8. Sepolia evidence

After the deployer is funded, run the evidence script (`docs/sepolia-evidence.md`), upload `deployments/sepolia.json` and `deployments/sepolia.period-close-1.json`, and post the evidence reply in the thread.
