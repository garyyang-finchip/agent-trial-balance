'use strict';
// Agent Trial Balance reference resolver (Section 5 of the ERC).
//
// Replays a journal (an ordered list of postings) under a chart and a policy, and computes for each close:
// the quantity register, the trial balance, the roots (journal, trial balance, quantity register), the
// totals, the derived statements, the notes and the indicators, the canonical period-close document, its
// documentHash and the close hash. The same rules are enforced by the Tier B journal contract; a Tier A
// reader that replays the same postings obtains the same roots.

const { AbiCoder, keccak256, toUtf8Bytes, getBytes, concat, hexlify, zeroPadValue } = require('ethers');
const canonicalize = require('canonicalize');

const ZERO = '0x' + '0'.repeat(64);
const abi = AbiCoder.defaultAbiCoder();

const NATURE = { debit: 1, credit: 2 };
const CLASS = { asset: 1, liability: 2, 'net-assets': 3, income: 4, expense: 5, memorandum: 6 };
const FLAG = { 'cash-scope': 1, restricted: 2, custody: 4, capacity: 8 };
const KIND = { normal: 1, 'prior-period-adjustment': 2, elimination: 3, 'carry-over': 4, restatement: 5 };
const ACTIVITY = { none: 0, operating: 1, investing: 2, financing: 3 };
const SUPPORT = { none: 0, 'cash-contribution': 1, 'obligation-settled': 2, 'free-resource': 3 };
const CROSSING = { internal: 0, in: 1, out: 2, mint: 3, burn: 4, adjust: 5 };
const BASIS = { self: 1, observer: 2 };
const MEASUREMENT = { 'quantity-only': 1, financial: 2 };
const AUTHORIZATION = { none: 0, 'definition-controller': 1, 'delegated-by-controller': 2, 'unit-definition-authority': 3, 'external-document': 4 };
const PERIOD_ACTIVITY = { active: 1, 'no-activity': 2, 'data-missing': 3 };

const POSTING_TUPLE =
  'tuple(bytes32 postingRef,uint32 periodIndex,uint64 occurredAt,uint8 kind,uint8 cashActivity,uint8 support,' +
  'bytes32 correctionRef,bytes32 measurementHash,bytes32 evidenceHash,bytes32 dimensionsHash,bytes32 memoHash,' +
  'tuple(bytes32 accountId,int256 amount)[] amounts,tuple(bytes32 accountId,bytes32 seriesId,int256 quantity,uint8 crossing)[] quantities)';

// ------------------------------------------------------------------------------------------------
// identifiers and hashes
// ------------------------------------------------------------------------------------------------

const utf8Hash = (s) => keccak256(toUtf8Bytes(s));
const accountId = (code) => utf8Hash(code);
const seriesId = (identifier) => utf8Hash(identifier);
const denominationId = (d) => utf8Hash(d);
const canonicalHash = (obj) => (obj === undefined || obj === null ? ZERO : keccak256(toUtf8Bytes(canonicalize(obj))));
const refHash = (s) => (s ? utf8Hash(s) : ZERO);

function merkleRoot(leaves) {
  let level = leaves.slice();
  if (level.length === 0) return ZERO;
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(i + 1 < level.length ? pair(level[i], level[i + 1]) : level[i]);
    }
    level = next;
  }
  return level[0];
}

function pair(a, b) {
  const [x, y] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  return keccak256(concat([x, y]));
}

function merkleProof(leaves, index) {
  const proof = [];
  let level = leaves.slice();
  let i = index;
  while (level.length > 1) {
    const next = [];
    for (let j = 0; j < level.length; j += 2) {
      if (j + 1 < level.length) {
        if (j === i || j + 1 === i) proof.push(level[j === i ? j + 1 : j]);
        next.push(pair(level[j], level[j + 1]));
      } else {
        next.push(level[j]);
      }
    }
    i = Math.floor(i / 2);
    level = next;
  }
  return proof;
}

const toUnix = (iso) => (typeof iso === 'number' ? iso : Math.floor(Date.parse(iso) / 1000));

function parseAmount(str, decimals) {
  // "50.00" -> 5000n ; "-30" -> -3000n ; integers in minor units are also accepted as "@5000"
  if (typeof str === 'bigint') return str;
  if (typeof str === 'number') str = String(str);
  if (str.startsWith('@')) return BigInt(str.slice(1));
  const neg = str.startsWith('-');
  const s = neg ? str.slice(1) : str;
  const [whole, frac = ''] = s.split('.');
  if (frac.length > decimals) throw new Error(`amount ${str} has more than ${decimals} decimals`);
  const minor = BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((frac + '0'.repeat(decimals)).slice(0, decimals) || '0');
  return neg ? -minor : minor;
}

function formatAmount(minor, decimals) {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const s = abs.toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = s.slice(s.length - decimals);
  return (neg ? '-' : '') + whole + (decimals ? '.' + frac : '');
}

// ------------------------------------------------------------------------------------------------
// chart and policy
// ------------------------------------------------------------------------------------------------

function flagsOf(list) {
  return (list || []).reduce((acc, f) => {
    if (!(f in FLAG)) throw new Error(`unknown flag ${f}`);
    return acc | FLAG[f];
  }, 0);
}

function loadChart(chart) {
  const accounts = chart.accounts.map((a) => ({
    code: a.code,
    name: a.name,
    accountId: accountId(a.code),
    nature: NATURE[a.nature],
    class: CLASS[a.class],
    flags: flagsOf(a.flags),
    flagNames: a.flags || [],
    roles: a.roles || [],
    line: a.line,
  }));
  for (const a of accounts) {
    if (!a.nature || !a.class) throw new Error(`invalid account ${a.code}`);
  }
  accounts.sort((x, y) => (BigInt(x.accountId) < BigInt(y.accountId) ? -1 : 1));
  const byId = new Map(accounts.map((a) => [a.accountId, a]));
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const chartId = keccak256(
    abi.encode(['tuple(bytes32 accountId,uint8 nature,uint8 class,uint16 flags)[]'], [accounts.map((a) => [a.accountId, a.nature, a.class, a.flags])])
  );
  return { id: chart.id, chartId, accounts, byId, byCode, raw: chart };
}

const policyId = (policy) => canonicalHash(policy);

// ------------------------------------------------------------------------------------------------
// postings
// ------------------------------------------------------------------------------------------------

/** Normalizes a journal posting into the ABI struct and keeps the human-readable fields. */
function normalizePosting(p, ctx) {
  const { chart, decimals, series } = ctx;
  const code = (c) => {
    const a = chart.byCode.get(c);
    if (!a) throw new Error(`posting ${p.ref}: unknown account ${c}`);
    return a.accountId;
  };
  const seriesOf = (alias) => {
    const identifier = series[alias] || alias;
    return seriesId(identifier);
  };
  const amounts = (p.amounts || []).map((l) => [code(l.account), parseAmount(l.amount, decimals)]);
  const quantities = (p.quantities || []).map((l) => [code(l.account), seriesOf(l.series), BigInt(l.quantity), CROSSING[l.crossing ?? 'internal']]);
  const struct = {
    postingRef: utf8Hash(p.ref),
    periodIndex: p.period,
    occurredAt: toUnix(p.occurredAt),
    kind: KIND[p.kind || 'normal'],
    cashActivity: ACTIVITY[p.cashActivity || 'none'],
    support: SUPPORT[p.support || 'none'],
    correctionRef: refHash(p.correctionRef),
    measurementHash: canonicalHash(p.measurement),
    evidenceHash: canonicalHash(p.evidence),
    dimensionsHash: canonicalHash(p.dimensions),
    memoHash: p.memo ? utf8Hash(p.memo) : ZERO,
    amounts,
    quantities,
  };
  if (struct.kind === undefined || struct.cashActivity === undefined || struct.support === undefined) {
    throw new Error(`posting ${p.ref}: unknown kind, cashActivity or support`);
  }
  for (const q of quantities) if (q[3] === undefined) throw new Error(`posting ${p.ref}: unknown crossing`);
  return { ref: p.ref, raw: p, struct };
}

function structToAbi(s) {
  return [
    s.postingRef, s.periodIndex, s.occurredAt, s.kind, s.cashActivity, s.support, s.correctionRef,
    s.measurementHash, s.evidenceHash, s.dimensionsHash, s.memoHash,
    s.amounts.map((l) => [l[0], l[1]]),
    s.quantities.map((l) => [l[0], l[1], l[2], l[3]]),
  ];
}

const postingHash = (streamId, struct) => keccak256(abi.encode(['uint256', POSTING_TUPLE], [BigInt(streamId), structToAbi(struct)]));

/** Checks one posting against the rules the journal contract enforces (Sections 5.3 and 6.3). */
function checkPosting(struct, ctx, state) {
  const { chart, measurement } = ctx;
  const errors = [];
  if (struct.postingRef === ZERO) errors.push('PostingRefRequired');
  if (state.postingRefs.has(struct.postingRef)) errors.push('DuplicatePostingRef');
  if (struct.kind < 1 || struct.kind > 5) errors.push('InvalidPostingKind');
  const current = state.periodCount + 1;
  const rev = state.revision;
  if (rev && struct.periodIndex === rev) {
    if (struct.kind !== KIND.restatement) errors.push('InvalidPostingKind:revision-requires-restatement');
  } else if (struct.periodIndex === current) {
    if (struct.kind === KIND.restatement) errors.push('InvalidPostingKind:restatement-outside-revision');
  } else {
    errors.push(`PeriodNotOpen:${struct.periodIndex}`);
  }
  if (struct.kind === KIND['prior-period-adjustment'] || struct.kind === KIND.restatement) {
    if (struct.correctionRef === ZERO) errors.push('CorrectionRefRequired');
    else if (state.corrections.has(struct.correctionRef)) errors.push('CorrectionAlreadyUsed');
  } else if (struct.correctionRef !== ZERO) errors.push('CorrectionRefNotAllowed');
  if (struct.amounts.length === 0 && struct.quantities.length === 0) errors.push('EmptyPosting');
  if (measurement === MEASUREMENT['quantity-only'] && struct.amounts.length) errors.push('AmountsNotPermitted');
  let sum = 0n;
  let cashMoved = false;
  for (const [acc, amt] of struct.amounts) {
    const a = chart.byId.get(acc);
    if (!a) errors.push('UnknownAccount');
    else if (a.flags & FLAG['cash-scope']) cashMoved = true;
    if (amt === 0n) errors.push('ZeroLeg');
    sum += amt;
  }
  if (sum !== 0n) errors.push(`AmountsUnbalanced:${sum}`);
  if (cashMoved && struct.kind !== KIND['carry-over'] && struct.cashActivity === 0) errors.push('CashActivityRequired');
  const internal = new Map();
  for (const [acc, ser, q, crossing] of struct.quantities) {
    if (!chart.byId.get(acc)) errors.push('UnknownAccount');
    if (q === 0n) errors.push('ZeroLeg');
    if ((crossing === CROSSING.in || crossing === CROSSING.mint) && q < 0n) errors.push('CrossingSign');
    if ((crossing === CROSSING.out || crossing === CROSSING.burn) && q > 0n) errors.push('CrossingSign');
    if (crossing === CROSSING.internal) internal.set(ser, (internal.get(ser) || 0n) + q);
  }
  for (const [ser, net] of internal) if (net !== 0n) errors.push(`InternalLegsUnbalanced:${ser}`);
  return errors;
}

// ------------------------------------------------------------------------------------------------
// replay
// ------------------------------------------------------------------------------------------------

const holdingKey = (acc, ser) => keccak256(abi.encode(['bytes32', 'bytes32'], [acc, ser]));

/** Balances of all accounts and holdings from the postings [0, cutoff) with periodIndex <= period. */
function balancesThrough(postings, cutoff, period) {
  const bal = new Map();
  const qbal = new Map();
  for (let i = 0; i < cutoff; i++) {
    const s = postings[i].struct;
    if (s.periodIndex > period) continue;
    for (const [acc, amt] of s.amounts) bal.set(acc, (bal.get(acc) || 0n) + amt);
    for (const [acc, ser, q] of s.quantities) {
      const k = holdingKey(acc, ser);
      qbal.set(k, (qbal.get(k) || 0n) + q);
    }
  }
  return { bal, qbal };
}

function movementsOf(postings, cutoff, period) {
  const mov = new Map(); // acc -> {debit, credit}
  const qmov = new Map(); // key -> counters
  const hashes = [];
  for (let i = 0; i < cutoff; i++) {
    const s = postings[i].struct;
    if (s.periodIndex !== period) continue;
    hashes.push(postings[i].hash);
    for (const [acc, amt] of s.amounts) {
      const m = mov.get(acc) || { debit: 0n, credit: 0n };
      if (amt > 0n) m.debit += amt;
      else m.credit += -amt;
      mov.set(acc, m);
    }
    for (const [acc, ser, q, crossing] of s.quantities) {
      const k = holdingKey(acc, ser);
      const m = qmov.get(k) || { inQty: 0n, outQty: 0n, mintQty: 0n, burnQty: 0n, adjustQty: 0n, internalNet: 0n };
      if (crossing === CROSSING.in) m.inQty += q;
      else if (crossing === CROSSING.out) m.outQty += -q;
      else if (crossing === CROSSING.mint) m.mintQty += q;
      else if (crossing === CROSSING.burn) m.burnQty += -q;
      else if (crossing === CROSSING.adjust) m.adjustQty += q;
      else m.internalNet += q;
      qmov.set(k, m);
    }
  }
  return { mov, qmov, hashes };
}

function holdingsKnown(postings, cutoff) {
  const map = new Map();
  for (let i = 0; i < cutoff; i++) {
    for (const [acc, ser] of postings[i].struct.quantities) {
      const k = holdingKey(acc, ser);
      if (!map.has(k)) map.set(k, { key: k, accountId: acc, seriesId: ser });
    }
  }
  const list = [...map.values()];
  list.sort((a, b) => {
    if (a.accountId !== b.accountId) return BigInt(a.accountId) < BigInt(b.accountId) ? -1 : 1;
    return BigInt(a.seriesId) < BigInt(b.seriesId) ? -1 : 1;
  });
  return list;
}

/** Trial balance rows, quantity rows and roots of `period` as of posting cutoff `cutoff`. */
function tablesOf(postings, cutoff, period, chart, measurement) {
  const opening = period === 1 ? { bal: new Map(), qbal: new Map() } : balancesThrough(postings, cutoff, period - 1);
  const closing = balancesThrough(postings, cutoff, period);
  const { mov, qmov, hashes } = movementsOf(postings, cutoff, period);
  const rows = [];
  let debitTotal = 0n;
  let creditTotal = 0n;
  const tbLeaves = [];
  if (measurement === MEASUREMENT.financial) {
    for (const a of chart.accounts) {
      const m = mov.get(a.accountId) || { debit: 0n, credit: 0n };
      const row = {
        code: a.code,
        accountId: a.accountId,
        opening: opening.bal.get(a.accountId) || 0n,
        debit: m.debit,
        credit: m.credit,
        closing: closing.bal.get(a.accountId) || 0n,
      };
      if (row.opening + row.debit - row.credit !== row.closing) throw new Error(`roll-forward broken for ${a.code}`);
      debitTotal += m.debit;
      creditTotal += m.credit;
      tbLeaves.push(keccak256(abi.encode(['bytes32', 'int256', 'uint256', 'uint256', 'int256'], [row.accountId, row.opening, row.debit, row.credit, row.closing])));
      rows.push(row);
    }
  }
  const qrows = [];
  const qLeaves = [];
  for (const h of holdingsKnown(postings, cutoff)) {
    const m = qmov.get(h.key) || { inQty: 0n, outQty: 0n, mintQty: 0n, burnQty: 0n, adjustQty: 0n, internalNet: 0n };
    const row = {
      accountId: h.accountId,
      seriesId: h.seriesId,
      opening: opening.qbal.get(h.key) || 0n,
      ...m,
      closing: closing.qbal.get(h.key) || 0n,
    };
    const check = row.opening + row.inQty - row.outQty + row.mintQty - row.burnQty + row.adjustQty + row.internalNet;
    if (check !== row.closing) throw new Error(`quantity roll-forward broken for holding ${h.key}`);
    qLeaves.push(
      keccak256(
        abi.encode(
          ['bytes32', 'bytes32', 'int256', 'uint256', 'uint256', 'uint256', 'uint256', 'int256', 'int256', 'int256'],
          [row.accountId, row.seriesId, row.opening, row.inQty, row.outQty, row.mintQty, row.burnQty, row.adjustQty, row.internalNet, row.closing]
        )
      )
    );
    qrows.push(row);
  }
  return {
    rows,
    qrows,
    journalRoot: merkleRoot(hashes),
    postingCount: hashes.length,
    trialBalanceRoot: merkleRoot(tbLeaves),
    quantityRoot: merkleRoot(qLeaves),
    debitTotal,
    creditTotal,
    tbLeaves,
    qLeaves,
    hashes,
  };
}

function closeHashOf(f) {
  const head = keccak256(
    abi.encode(
      ['uint256', 'uint32', 'uint32', 'uint64', 'uint64', 'bytes32', 'bytes32', 'uint32', 'bytes32', 'bytes32'],
      [f.streamId, f.periodIndex, f.version, f.periodStart, f.periodEnd, f.prevCloseHash, f.revises, f.unitVersion, f.boundaryHash, f.policyId]
    )
  );
  const body = keccak256(
    abi.encode(
      ['bytes32', 'uint32', 'bytes32', 'bytes32', 'uint256', 'uint256', 'uint8', 'bytes32'],
      [f.journalRoot, f.postingCount, f.trialBalanceRoot, f.quantityRoot, f.debitTotal, f.creditTotal, f.activity, f.documentHash]
    )
  );
  return keccak256(abi.encode(['bytes32', 'bytes32'], [head, body]));
}

// ------------------------------------------------------------------------------------------------
// statements (Section 5.4)
// ------------------------------------------------------------------------------------------------

function statementsOf(ctx, tables, postings, cutoff, period) {
  const { chart, decimals } = ctx;
  const fmt = (v) => formatAmount(v, decimals);
  const byCode = new Map(tables.rows.map((r) => [r.code, r]));
  const acct = (code) => chart.byCode.get(code);
  const natural = (row) => (acct(row.code).nature === NATURE.credit ? -row.closing : row.closing); // positive in the account's nature
  const naturalOpening = (row) => (acct(row.code).nature === NATURE.credit ? -row.opening : row.opening);
  const periodNet = (row) => (acct(row.code).nature === NATURE.credit ? row.credit - row.debit : row.debit - row.credit);

  // --- position
  const position = { assets: {}, liabilities: {}, netAssets: {}, totals: {} };
  let totalAssets = 0n, totalLiabilities = 0n, netAssetsOther = 0n, accumulatedResults = 0n;
  let openingAccumulatedResults = 0n, openingNetAssetsOther = 0n;
  const rights = { ownedFree: 0n, ownedRestricted: 0n, heldForOthers: 0n, owedForFundsHeld: 0n, futureDelivery: 0n };
  for (const row of tables.rows) {
    const a = acct(row.code);
    const v = natural(row);
    if (a.class === CLASS.asset) {
      if (v !== 0n) position.assets[row.code] = { name: a.name, line: a.line, amount: fmt(v) };
      totalAssets += v;
      if (a.flags & FLAG.custody) rights.heldForOthers += v;
      else if (a.flags & FLAG.restricted) rights.ownedRestricted += v;
      else rights.ownedFree += v;
    } else if (a.class === CLASS.liability) {
      if (v !== 0n) position.liabilities[row.code] = { name: a.name, line: a.line, amount: fmt(v) };
      totalLiabilities += v;
      if (a.flags & FLAG.custody) rights.owedForFundsHeld += v;
    } else if (a.class === CLASS['net-assets']) {
      if (v !== 0n) position.netAssets[row.code] = { name: a.name, line: a.line, amount: fmt(v) };
      netAssetsOther += a.nature === NATURE.debit ? -v : v;
      openingNetAssetsOther += a.nature === NATURE.debit ? -naturalOpening(row) : naturalOpening(row);
    } else if (a.class === CLASS.income) {
      accumulatedResults += v;
      openingAccumulatedResults += naturalOpening(row);
    } else if (a.class === CLASS.expense) {
      accumulatedResults -= v;
      openingAccumulatedResults -= naturalOpening(row);
    } else if (a.class === CLASS.memorandum && a.nature === NATURE.debit) {
      rights.futureDelivery += v;
    }
  }
  position.netAssets.accumulatedResults = { name: 'Accumulated results (result accounts kept open)', amount: fmt(accumulatedResults) };
  const netAssets = netAssetsOther + accumulatedResults;
  position.totals = { assets: fmt(totalAssets), liabilities: fmt(totalLiabilities), netAssets: fmt(netAssets) };
  if (totalAssets - totalLiabilities !== netAssets) throw new Error('position does not balance');

  // --- result
  const result = { income: {}, expenses: {}, totals: {} };
  let income = 0n, expenses = 0n;
  for (const row of tables.rows) {
    const a = acct(row.code);
    const v = periodNet(row);
    if (a.class === CLASS.income) {
      if (v !== 0n) result.income[row.code] = { name: a.name, line: a.line, amount: fmt(v) };
      income += v;
    } else if (a.class === CLASS.expense) {
      if (v !== 0n) result.expenses[row.code] = { name: a.name, line: a.line, amount: fmt(v) };
      expenses += v;
    }
  }
  const netResult = income - expenses;
  result.totals = { income: fmt(income), expenses: fmt(expenses), netResult: fmt(netResult) };

  // --- flows (cash scope), external support, net-assets change, capacity, gaps, intra-group
  const cashAccounts = new Set(chart.accounts.filter((a) => a.flags & FLAG['cash-scope']).map((a) => a.accountId));
  const flows = { operating: 0n, investing: 0n, financing: 0n, carriedIn: 0n };
  const flowLines = { operating: [], investing: [], financing: [], carriedIn: [] };
  const support = { cashContributions: [], obligationsSettled: [], freeResources: [] };
  const naChange = { contributionsCash: 0n, contributionsNonCash: 0n, contributionsOther: 0n, distributions: 0n, carriedIn: 0n, boundary: 0n, other: 0n };
  const gaps = [];
  const intra = [];
  const eliminations = [];
  for (let i = 0; i < cutoff; i++) {
    const p = postings[i];
    const s = p.struct;
    if (s.periodIndex !== period) continue;
    let cashDelta = 0n;
    let debitSum = 0n;
    let netAssetsCredit = 0n;
    for (const [acc, amt] of s.amounts) {
      if (cashAccounts.has(acc)) cashDelta += amt;
      if (amt > 0n) debitSum += amt;
      const a = chart.byId.get(acc);
      if (a.class === CLASS['net-assets']) netAssetsCredit += -amt;
    }
    if (cashDelta !== 0n) {
      const bucket = s.kind === KIND['carry-over'] ? 'carriedIn' : ['none', 'operating', 'investing', 'financing'][s.cashActivity];
      flows[bucket] += cashDelta;
      flowLines[bucket].push({ posting: p.ref, amount: fmt(cashDelta) });
    }
    if (s.support === SUPPORT['cash-contribution']) support.cashContributions.push({ posting: p.ref, amount: fmt(debitSum), payer: p.raw.dimensions && p.raw.dimensions.payer });
    if (s.support === SUPPORT['obligation-settled']) support.obligationsSettled.push({ posting: p.ref, amount: fmt(debitSum), payer: p.raw.dimensions && p.raw.dimensions.payer });
    if (s.support === SUPPORT['free-resource']) {
      support.freeResources.push({
        posting: p.ref,
        quantities: s.quantities.map((q) => ({ account: chart.byId.get(q[0]).code, seriesId: q[1], quantity: q[2].toString() })),
        provider: p.raw.dimensions && p.raw.dimensions.provider,
        terms: p.raw.dimensions && p.raw.dimensions.terms,
      });
    }
    if (netAssetsCredit !== 0n) {
      if (s.kind === KIND['carry-over']) naChange.carriedIn += netAssetsCredit;
      else if (s.support === SUPPORT['cash-contribution']) naChange.contributionsCash += netAssetsCredit;
      else if (s.support === SUPPORT['obligation-settled']) naChange.contributionsNonCash += netAssetsCredit;
      else if (netAssetsCredit < 0n && s.amounts.some(([acc]) => chart.byId.get(acc).code === '3100')) naChange.distributions += -netAssetsCredit;
      else if (s.amounts.some(([acc]) => chart.byId.get(acc).code === '3900')) naChange.boundary += netAssetsCredit;
      else naChange.contributionsOther += netAssetsCredit;
    }
    if (p.raw.measurement && p.raw.measurement.status === 'gap') {
      gaps.push({ posting: p.ref, reason: p.raw.measurement.reason, affects: p.raw.measurement.affects || ['position', 'result'] });
    }
    if (p.raw.dimensions && p.raw.dimensions.intraGroup) intra.push(p);
    if (s.kind === KIND.elimination) eliminations.push(p);
  }
  const openingCash = tables.rows.filter((r) => cashAccounts.has(r.accountId)).reduce((x, r) => x + r.opening, 0n);
  const closingCash = tables.rows.filter((r) => cashAccounts.has(r.accountId)).reduce((x, r) => x + r.closing, 0n);
  if (openingCash + flows.carriedIn + flows.operating + flows.investing + flows.financing !== closingCash) throw new Error('flows do not reconcile');
  const flowsStatement = {
    cashScope: chart.accounts.filter((a) => a.flags & FLAG['cash-scope']).map((a) => a.code).sort(),
    opening: fmt(openingCash),
    carriedIn: fmt(flows.carriedIn),
    operating: fmt(flows.operating),
    investing: fmt(flows.investing),
    financing: fmt(flows.financing),
    closing: fmt(closingCash),
    lines: Object.fromEntries(Object.entries(flowLines).filter(([, v]) => v.length)),
    nonCashSupport: fmt(support.obligationsSettled.reduce((x, s) => x + parseAmount(s.amount, decimals), 0n)),
  };

  const openingNetAssets = openingNetAssetsOther + openingAccumulatedResults;
  const netAssetsChange = {
    opening: fmt(openingNetAssets),
    carriedIn: fmt(naChange.carriedIn),
    contributionsCash: fmt(naChange.contributionsCash),
    contributionsNonCash: fmt(naChange.contributionsNonCash),
    contributionsOther: fmt(naChange.contributionsOther),
    distributions: fmt(naChange.distributions),
    boundaryAdjustments: fmt(naChange.boundary),
    netResult: fmt(netResult),
    closing: fmt(netAssets),
  };
  const naCheck =
    openingNetAssets + naChange.carriedIn + naChange.contributionsCash + naChange.contributionsNonCash + naChange.contributionsOther -
    naChange.distributions + naChange.boundary + netResult;
  if (naCheck !== netAssets) throw new Error(`net assets change does not reconcile (${naCheck} vs ${netAssets})`);

  // capacity: holdings on capacity accounts with their carrying amounts
  const capacity = [];
  for (const q of tables.qrows) {
    const a = chart.byId.get(q.accountId);
    if (!(a.flags & FLAG.capacity)) continue;
    const carrying = byCode.get(a.code) ? natural(byCode.get(a.code)) : 0n;
    capacity.push({
      account: a.code,
      seriesId: q.seriesId,
      opening: q.opening.toString(),
      acquired: (q.inQty + q.mintQty).toString(),
      consumed: q.burnQty.toString(),
      released: q.outQty.toString(),
      adjusted: (q.adjustQty + q.internalNet).toString(),
      closing: q.closing.toString(),
      carryingAmountOfAccount: fmt(carrying),
    });
  }

  // intra-group reconciliation for consolidated streams
  let consolidation = null;
  if (intra.length || eliminations.length) {
    const pairs = new Map();
    for (const p of intra) {
      const d = p.raw.dimensions;
      const key = [d.member, d.counterparty].sort().join('|');
      const e = pairs.get(key) || { members: key.split('|'), income: 0n, expense: 0n };
      for (const [acc, amt] of p.struct.amounts) {
        const a = chart.byId.get(acc);
        if (a.class === CLASS.income) e.income += -amt;
        if (a.class === CLASS.expense) e.expense += amt;
      }
      pairs.set(key, e);
    }
    let eliminated = 0n;
    for (const p of eliminations) for (const [acc, amt] of p.struct.amounts) if (chart.byId.get(acc).class === CLASS.income && amt > 0n) eliminated += amt;
    const unmatched = [...pairs.values()].filter((e) => e.income !== e.expense).map((e) => ({ members: e.members, incomeBooked: fmt(e.income), expenseBooked: fmt(e.expense), difference: fmt(e.income - e.expense) }));
    consolidation = {
      intraGroupPairs: [...pairs.values()].map((e) => ({ members: e.members, incomeBooked: fmt(e.income), expenseBooked: fmt(e.expense) })),
      eliminatedIncome: fmt(eliminated),
      unmatched,
    };
  }

  // indicators (informative, Section 12): at most four, null when not computable
  const freeLiquidFunds = tables.rows.filter((r) => cashAccounts.has(r.accountId) && !(acct(r.code).flags & FLAG.restricted)).reduce((x, r) => x + r.closing, 0n);
  const burn = flows.operating < 0n ? -flows.operating : 0n;
  const indicators = {
    freeLiquidFunds: fmt(freeLiquidFunds),
    operatingNetCash: fmt(flows.operating),
    runwayPeriods: burn > 0n ? (Number(freeLiquidFunds) / Number(burn)).toFixed(2) : null,
    externalSupport: {
      cash: fmt(support.cashContributions.reduce((x, s) => x + parseAmount(s.amount, decimals), 0n)),
      nonCash: flowsStatement.nonCashSupport,
      freeResources: support.freeResources.length,
    },
    coverage: gaps.length || expenses === 0n ? null : (Number(income) / Number(expenses)).toFixed(4),
    note: 'Ratios are omitted when a denominator is zero or a measurement gap affects the period.',
  };

  return {
    position,
    result,
    flows: flowsStatement,
    netAssetsChange,
    notes: {
      rightsRestrictionsCommitments: Object.fromEntries(Object.entries(rights).map(([k, v]) => [k, fmt(v)])),
      externalSupport: support,
      capacity,
      measurementGaps: gaps,
    },
    consolidation,
    indicators,
  };
}

function emptyStatements() {
  return {
    position: { assets: {}, liabilities: {}, netAssets: {}, totals: {} },
    result: { income: {}, expenses: {}, totals: {} },
    flows: {},
    netAssetsChange: {},
    notes: { rightsRestrictionsCommitments: {}, externalSupport: {}, capacity: [], measurementGaps: [] },
    consolidation: null,
    indicators: null,
  };
}

// ------------------------------------------------------------------------------------------------
// journal resolution
// ------------------------------------------------------------------------------------------------

function resolveJournal(journal, { chart: chartDoc, policy }) {
  const chart = loadChart(chartDoc);
  const st = journal.stream;
  const measurement = MEASUREMENT[st.measurement];
  const decimals = st.amountDecimals ?? policy.amountDecimals ?? 0;
  const ctx = { chart, decimals, series: journal.series || {}, measurement };
  const streamId = BigInt(st.streamId || 1);
  const postings = journal.postings.map((p) => normalizePosting(p, ctx));
  for (const p of postings) p.hash = postingHash(streamId, p.struct);

  const state = { periodCount: 0, revision: 0, postingRefs: new Set(), corrections: new Set() };
  const violations = [];
  // posting-time checks follow the sequence of postings and closes: a close spec says how many postings precede it
  const closes = [];
  let posted = 0;
  const latest = new Map(); // periodIndex -> close
  const periods = new Map(); // periodIndex -> {start,end}
  const openedFrom = toUnix(st.openedFrom);
  const asBytes32 = (v) => (/^0x[0-9a-fA-F]{64}$/.test(String(v)) ? v : utf8Hash(String(v)));
  const unitBoundary = asBytes32(st.unit.boundaryHash);
  const postUpTo = (n) => {
    for (; posted < n; posted++) {
      const p = postings[posted];
      const errs = checkPosting(p.struct, ctx, state);
      if (errs.length) violations.push({ posting: p.ref, errors: errs });
      state.postingRefs.add(p.struct.postingRef);
      if (p.struct.correctionRef !== ZERO) state.corrections.add(p.struct.correctionRef);
    }
  };
  for (const spec of journal.closes || []) {
    if (spec.openRevision) {
      postUpTo(spec.cutoff ?? posted);
      state.revision = spec.openRevision;
      continue;
    }
    const cutoff = spec.cutoff ?? postings.length;
    postUpTo(cutoff);
    const periodIndex = spec.period;
    const isRevision = !!spec.revises;
    if (!isRevision && periodIndex !== state.periodCount + 1) violations.push({ close: spec, errors: ['PeriodOutOfSequence'] });
    if (isRevision && state.revision !== periodIndex && journal.stream.journal !== false) violations.push({ close: spec, errors: ['RevisionNotOpen'] });
    const t = tablesOf(postings, cutoff, periodIndex, chart, measurement);
    const prevClose = periodIndex > 1 ? latest.get(periodIndex - 1) : null;
    const prior = latest.get(periodIndex) || null;
    const version = isRevision ? prior.version + 1 : 1;
    const periodStart = isRevision ? prior.periodStart : periodIndex === 1 ? openedFrom : prevClose.periodEnd;
    const periodEnd = isRevision ? prior.periodEnd : toUnix(spec.periodEnd);
    if (spec.periodStart !== undefined && toUnix(spec.periodStart) !== periodStart) violations.push({ close: spec, errors: ['PeriodStartMismatch'] });
    let statements;
    try {
      statements = statementsOf(ctx, t, postings, cutoff, periodIndex);
    } catch (e) {
      // statements are only derivable from a journal that respects the posting rules; report and continue
      violations.push({ close: { period: periodIndex, cutoff }, errors: [`StatementsNotDerivable:${e.message}`] });
      statements = emptyStatements();
    }
    const activity = PERIOD_ACTIVITY[spec.activity || (t.postingCount ? 'active' : 'no-activity')];
    const document = {
      atb: '1.0',
      kind: 'period-close',
      stream: {
        streamId: streamId.toString(),
        unit: { ...st.unit, boundaryHash: unitBoundary, boundaryLabel: st.unit.boundaryHash },
        basis: st.basis,
        measurement: st.measurement,
        unitOfAccount: st.unitOfAccount || null,
        amountDecimals: decimals,
        policy: policy.id,
        policyId: policyId(policy),
        chart: chart.id,
        chartId: chart.chartId,
      },
      period: { index: periodIndex, version, start: periodStart, end: periodEnd, activity: spec.activity || (t.postingCount ? 'active' : 'no-activity') },
      succession: { prevCloseHash: prevClose ? prevClose.closeHash : ZERO, revises: isRevision ? prior.closeHash : ZERO },
      unitVersion: spec.unitVersion ?? st.unit.version,
      boundaryHash: spec.boundaryHash ? asBytes32(spec.boundaryHash) : unitBoundary,
      journalCutoff: cutoff,
      roots: { journalRoot: t.journalRoot, trialBalanceRoot: t.trialBalanceRoot, quantityRoot: t.quantityRoot },
      totals: { postingCount: t.postingCount, debitTotal: t.debitTotal.toString(), creditTotal: t.creditTotal.toString() },
      trialBalance: t.rows.map((r) => ({ account: r.code, opening: r.opening.toString(), debit: r.debit.toString(), credit: r.credit.toString(), closing: r.closing.toString() })),
      quantityRegister: t.qrows.map((r) => ({
        accountId: r.accountId, seriesId: r.seriesId, opening: r.opening.toString(), in: r.inQty.toString(), out: r.outQty.toString(),
        mint: r.mintQty.toString(), burn: r.burnQty.toString(), adjust: r.adjustQty.toString(), internalNet: r.internalNet.toString(), closing: r.closing.toString(),
      })),
      statements: { position: statements.position, result: statements.result, flows: statements.flows, netAssetsChange: statements.netAssetsChange },
      notes: { ...statements.notes, coverage: spec.coverage || st.coverage || null, consolidation: spec.consolidation ? { ...spec.consolidation, reconciliation: statements.consolidation } : statements.consolidation },
      indicators: statements.indicators,
      authorization: st.authorization || null,
    };
    if (prevClose && isRevision === false && prior === null && periodIndex > 1) {
      // nothing extra; the opening bridge is only reported on revisions
    }
    if (isRevision && prior) {
      document.openingBridge = t.rows
        .filter((r) => prior.tables.rows.find((o) => o.code === r.code && o.opening !== r.opening))
        .map((r) => ({ account: r.code, previousOpening: prior.tables.rows.find((o) => o.code === r.code).opening.toString(), opening: r.opening.toString() }));
    }
    const documentHash = canonicalHash(document);
    const fields = {
      streamId, periodIndex, version, periodStart, periodEnd,
      prevCloseHash: document.succession.prevCloseHash, revises: document.succession.revises,
      unitVersion: document.unitVersion, boundaryHash: document.boundaryHash, policyId: document.stream.policyId,
      journalRoot: t.journalRoot, postingCount: t.postingCount, trialBalanceRoot: t.trialBalanceRoot, quantityRoot: t.quantityRoot,
      debitTotal: t.debitTotal, creditTotal: t.creditTotal, activity, documentHash,
    };
    const closeHash = closeHashOf(fields);
    const close = { spec, periodIndex, version, periodStart, periodEnd, cutoff, tables: t, statements, document, documentHash, closeHash, fields, prevCloseHash: fields.prevCloseHash, revises: fields.revises, activity };
    closes.push(close);
    latest.set(periodIndex, close);
    periods.set(periodIndex, { start: periodStart, end: periodEnd });
    if (!isRevision) state.periodCount = periodIndex;
    else state.revision = 0;
  }
  // flag closes whose prev is no longer the latest version of the previous period (affected)
  for (const c of closes) c.affected = c.periodIndex > 1 ? latest.get(c.periodIndex - 1).closeHash !== c.prevCloseHash : false;
  return { chart, policyId: policyId(policy), streamId, postings, closes, violations, ctx };
}

module.exports = {
  ZERO, NATURE, CLASS, FLAG, KIND, ACTIVITY, SUPPORT, CROSSING, BASIS, MEASUREMENT, AUTHORIZATION, PERIOD_ACTIVITY, POSTING_TUPLE,
  utf8Hash, accountId, seriesId, denominationId, canonicalHash, merkleRoot, merkleProof, pair, toUnix, parseAmount, formatAmount,
  loadChart, policyId, normalizePosting, structToAbi, postingHash, checkPosting, tablesOf, closeHashOf, statementsOf, resolveJournal,
};
