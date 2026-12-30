import { readFileSync } from 'node:fs';

function read(path) {
  const run = JSON.parse(readFileSync(path, 'utf8'));
  const rows = new Map(run.results.map((row) => [row.id, row]));
  if (rows.size !== 10 || rows.size !== run.results.length)
    throw new Error('Expected ten distinct scenarios in each run.');
  return { ...run, rows };
}

const [before, after] = process.argv.slice(2).map(read);
if (!before || !after)
  throw new Error('Pass the paths of two coaching reports.');
if (before.mode !== after.mode || before.corpusHash !== after.corpusHash)
  throw new Error(
    'Compare the same scenario set and mode. Separate live and scripted runs.'
  );

function summary(run) {
  const passed = run.results.filter(
    (r) => !r.error && r.observed === r.expected
  ).length;
  const errors = run.results.filter((r) => r.error).length;
  const flags =
    run.mode === 'live' ? `, ${run.totals.repliesFlagged} replies flagged` : '';
  return `${run.model} @ ${run.revision.slice(0, 7)}: ${passed}/10 state checks, ${errors} incomplete${flags}`;
}

function describe(row) {
  if (row.error) return `ERROR ${row.error}`;
  const verdict = row.expected === row.observed ? 'PASS' : 'FAIL';
  const flags = Object.entries(row.replyChecks ?? {})
    .filter(([, ok]) => !ok)
    .map(([name]) => name);
  return `${verdict} ${row.observed}${flags.length ? ` [flagged: ${flags.join(', ')}]` : ''}`;
}

process.stdout.write(
  `${before.mode}\nA  ${summary(before)}\nB  ${summary(after)}\n`
);
for (const [id, a] of before.rows) {
  const b = after.rows.get(id);
  if (!b || a.expected !== b.expected)
    throw new Error(`Mismatched decision: ${id}`);
  const changed = (key) =>
    a.requests.length !== b.requests.length ||
    a.requests.some((request, i) => request[key] !== b.requests[i][key]);
  const inputs = changed('inputHash') ? ' [request inputs changed]' : '';
  const config = changed('promptHash') ? ' [prompt/config changed]' : '';
  process.stdout.write(
    `${id}  ${describe(a)} -> ${describe(b)}${inputs}${config}\n`
  );
  if (
    a.error ||
    b.error ||
    (a.expected === a.observed && b.expected !== b.observed)
  )
    process.exitCode = 1;
}
