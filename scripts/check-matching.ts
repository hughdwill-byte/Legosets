/** Prints the numbers in SPEC section 6 from the real set data. Run `npm run data` first. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Data } from '../src/data.ts';
import { addOwned, completion, type Owned } from '../src/match.ts';

const data = new Data(JSON.parse(readFileSync('public/data/sets.json', 'utf8'))), sets = data.raw.sets;
console.log(sets.length, 'eligible sets (expected about 12,757)');
for (const [list, wantExact, wantShape] of [[['10696-1'], 1, 11], [['10698-1', '10696-1', '31058-1', '60198-1'], 4, 186]] as const) {
  const own: Owned = new Map();
  for (const n of list) { const s = sets.find(s => s[0] === n)![6]; for (let i = 0; i < s.length; i += 3) addOwned(own, s[i], s[i + 1], s[i + 2]); }
  const start = performance.now(), all = sets.map(s => completion(own, s[6])), ms = performance.now() - start;
  const exact = all.filter(c => c.exact === c.total).length, shape = all.filter(c => c.shape === c.total).length;
  console.log(`${list.join(', ')}: ${exact} complete with colours (expected ${wantExact}), ${shape} ignoring colour (expected ${wantShape}), ${ms.toFixed(0)} ms`);
  assert.ok(exact >= list.length && shape >= exact);
}
