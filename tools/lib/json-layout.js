'use strict';
// Deterministic JSON layout for the expected vectors.
// An object or array is written on one line when all its members are scalars, or when it fits
// within maxLength columns at its indentation; otherwise it is expanded with two-space indentation.
// The output parses to the same value as JSON.stringify(value).

function flat(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(flat).join(', ') + ']';
  return '{' + Object.keys(v).map((k) => JSON.stringify(k) + ': ' + flat(v[k])).join(', ') + '}';
}

function scalarOnly(v) {
  return (Array.isArray(v) ? v : Object.values(v)).every((x) => x === null || typeof x !== 'object');
}

function stringifyRows(value, maxLength = 120) {
  const fmt = (v, cur) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    const line = flat(v);
    if (scalarOnly(v) || cur.length + line.length <= maxLength) return line;
    const next = cur + '  ';
    if (Array.isArray(v)) return '[\n' + v.map((x) => next + fmt(x, next)).join(',\n') + '\n' + cur + ']';
    return '{\n' + Object.keys(v).map((k) => next + JSON.stringify(k) + ': ' + fmt(v[k], next)).join(',\n') + '\n' + cur + '}';
  };
  return fmt(value, '');
}

module.exports = { stringifyRows };
