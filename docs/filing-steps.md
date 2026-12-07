# Filing steps

The order used for this proposal and the earlier ones of the family: repository, Magicians thread, `discussions-to`, fork branch, PR, PR link in the thread, Sepolia evidence, number assignment, rename.

## Status

| Step | Result |
|---|---|
| Repository | `garyyang-finchip/agent-trial-balance` (CC0-1.0, branch `main`) |
| Magicians thread | topic 30650, retitled `ERC-8548: Agent Trial Balance (ATB) - …` after the number was assigned |
| Fork branch and PR | `add-erc-agent-trial-balance`, ethereum/ERCs PR #2323 `Add ERC: Agent Trial Balance` |
| Sepolia evidence | 2026-12-06, see `docs/sepolia-evidence.md` and `deployments/sepolia.json` |
| Number | ERC-8548, assigned in a review conversation on PR #2323 on 2026-12-06 |

## 1. Repository

Create the public repository and upload the package. The web upload drops dotfiles that the file manager hides (`.gitignore`); add them through "Create new file". Verify from a fresh clone:

```
npm ci
npm run check
```

## 2. Magicians thread

Post `docs/magicians-post.md` (title, category ERCs, body) and note the topic URL.

## 3. discussions-to

Regenerate the filing package with the topic URL; the script prints the line to apply to the ERC source in the repository:

```
python3 scripts/make-filing-package.py --number <placeholder or number> --discussions-to https://ethereum-magicians.org/t/<slug>/<id>
```

## 4. Fork branch

On `ethereum/ERCs`, "Create new file" at `ERCS/erc-9999.md` (the placeholder before a number exists), paste the file and choose "Propose changes"; this cuts a branch in the fork from the current upstream master. Rename the branch to `add-erc-agent-trial-balance`, check with the compare URL that it is upstream master plus this file, and upload `assets/erc-<number>/` onto it. Asset links in the ERC text are written `../assets/eip-<number>/...`, as the ERCs site renames `erc-*` to `eip-*`.

## 5. Pull request

Open the PR to `ethereum/ERCs:master`, title `Add ERC: Agent Trial Balance`. Body: one paragraph (the Abstract's first sentence), the Magicians link and the repository link.

CI: EIP Walidator (eipw), Link Check, Markdown Linter, CodeSpell, HTMLProofer, GitGuardian.

## 6. Thread update

Edit the first post with the PR link. Later evidence goes into the first post by edit, not into a new reply.

## 7. Sepolia evidence

Run the evidence (`docs/sepolia-evidence.md`), add `deployments/` to the repository and edit the evidence paragraph into the first post.

## 8. Number assignment

The editor assigns the number with a suggestion in a review conversation on the ERC file. Do not commit the suggestion; instead:

1. Retitle the Magicians topic `ERC-<N>: …`.
2. On the branch, upload `ERCS/erc-<N>.md` and `assets/erc-<N>/` from `python3 scripts/make-filing-package.py --number <N> --discussions-to <new topic URL>`, then delete `ERCS/erc-9999.md` and `assets/erc-9999/`.
3. In the repository, the ERC source and the assets carry the number too (`ERCS/erc-<N>.md`, `assets/erc-<N>/`); the ERC file is byte-identical to the one on the branch.
4. When CI is green, answer inside the editor's review conversation and resolve it.
