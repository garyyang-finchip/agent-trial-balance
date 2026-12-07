#!/usr/bin/env node
'use strict';
// Lints the ERC text with eipw (the validator used by the ethereum/ERCs repository) in a scratch directory
// that mirrors the repository layout: ERCS/eip-<number>.md next to stub files for the proposals it links to.
//
//   node tools/lint-erc.js [--number 8548] [--source ERCS/erc-8548.md]

const fs = require('fs');
const os = require('os');
const path = require('path');
const eipw = require('eipw-lint-js');

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const NUMBER = arg('--number', '8548');
const SOURCE = path.resolve(arg('--source', path.join(__dirname, '..', 'ERCS', 'erc-8548.md')));

// Statuses of linked proposals (as published), used to satisfy the status lints offline.
const STUBS = {
  20: { title: 'Token Standard', status: 'Final', type: 'Standards Track', category: 'ERC' },
  165: { title: 'Standard Interface Detection', status: 'Final', type: 'Standards Track', category: 'ERC' },
  7776: { title: 'Transparent Financial Statements', status: 'Review', type: 'Standards Track', category: 'ERC' },
  8004: { title: 'Trustless Agents', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8338: { title: 'Token-Bound Executable Skills', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8414: { title: 'Token-Bound Task Tenders', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8434: { title: 'Agent Identity (AID)', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8447: { title: 'Swarm AI Framework', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8454: { title: 'AIFi Unit Framework', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8458: { title: 'Agent Income Statements', status: 'Draft', type: 'Standards Track', category: 'ERC' },
  8506: { title: 'AI Inference Token Onchain', status: 'Draft', type: 'Standards Track', category: 'ERC' },
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-eipw-'));
const ercs = path.join(dir, 'ERCS');
fs.mkdirSync(ercs);
let text = fs.readFileSync(SOURCE, 'utf8');
text = text.replace(/^eip: .*$/m, `eip: ${NUMBER}`).replace(/\.\.\/assets\/erc-8548\//g, `../assets/eip-${NUMBER}/`);
const target = path.join(ercs, `eip-${NUMBER}.md`);
fs.writeFileSync(target, text);
for (const [n, meta] of Object.entries(STUBS)) {
  fs.writeFileSync(path.join(ercs, `eip-${n}.md`), `---\neip: ${n}\ntitle: ${meta.title}\nauthor: Stub (@stub)\nstatus: ${meta.status}\ntype: ${meta.type}\ncategory: ${meta.category}\ncreated: 2020-01-01\n---\n\n## Abstract\n\nStub for offline linting.\n`);
}

(async () => {
  const result = await eipw.lint([target]);
  let errors = 0;
  let warnings = 0;
  let spelling = 0;
  const words = new Set();
  for (const snippet of result) {
    const level = snippet.level;
    const id = snippet.id;
    if (id === 'markdown-spell') {
      spelling++;
      const m = /the word `([^`]+)`/.exec(snippet.title || '');
      if (m) words.add(m[1]);
      continue;
    }
    if (level === 'Error') errors++; else warnings++;
    console.log(`${level} ${id}: ${snippet.title}`);
    for (const s of snippet.slices || []) if (s.source) console.log(`    line ${s.line_start}: ${(s.source || '').trim().slice(0, 160)}`);
    if (snippet.formatted) console.log(snippet.formatted.split('\n').slice(0, 12).join('\n'));
  }
  console.log(`eipw: ${errors} error(s), ${warnings} warning(s), ${spelling} spelling note(s)${words.size ? ' [' + [...words].join(', ') + ']' : ''}`);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(errors ? 1 : 0);
})();
