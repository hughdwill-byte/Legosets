import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPartsCsv, parseCsv, writePartsCsv } from '../src/csv.ts';
import { Data, type RawData } from '../src/data.ts';
import { apply, invert, linkShots, mergeBoxes, placeShots, tiles, type Link, type Points, type Pose } from '../src/geometry.ts';
import { combine, interpret } from '../src/identify.ts';
import { choosePieces, completion, addOwned, toNeeds, type Owned } from '../src/match.ts';
import { cleanDesign, cleanSection, mergeSection, typedPiece, type Section } from '../src/store.ts';

const raw = (): RawData => ({
  date: '', translation: 'full', categories: {}, themes: [], sets: [], excluded: ['head'], parent: { '3001pr1': '3001', a: 'b', b: 'a' }, brickLink: { bl9: '3002' },
  colors: [[4, 'Red', 'C91A09', [5]], [1, 'Blue', '0055BF', [7]], [7, 'Light Gray', '9BA19D', [9]], [71, 'Light Bluish Gray', 'A0A5A9', [86]]],
  parts: [['3001', 'Brick 2 x 4', [4, 1, 7, 71]], ['3002', 'Brick 2 x 3', [1]]],
});
const own = (...l: [number, number, number][]) => { const o: Owned = new Map(); l.forEach(x => addOwned(o, ...x)); return o; };

test('completion counts colours, shapes and any-colour', () => {
  const needs = [0, 4, 3, 0, 1, 2, 1, 1, 1];
  assert.deepEqual(completion(own([0, 4, 5]), needs), { exact: 3, shape: 5, total: 6 });
  assert.deepEqual(completion(own([0, -1, 4]), needs), { exact: 4, shape: 4, total: 6 });
  assert.deepEqual(completion(own([0, 7, 1], [0, 4, 1]), [0, 9999, 1, 0, 4, 1]), { exact: 2, shape: 2, total: 2 });
});

test('prints become plain, excluded parts go, loops end', () => {
  const d = new Data(raw());
  assert.deepEqual(toNeeds(d, [['3001pr1', 4, 1], ['3001', 4, 2], ['head', 14, 1]]), [0, 4, 3]);
  assert.ok(d.canon('a'));
});

test('BrickLink numbers for prints, fitted pieces and other spellings find the plain piece', () => {
  const r = raw(); r.parts.push(['60592', 'Window', []], ['2476a', 'Plate Special', []], ['3245c', 'Brick', []], ['973c03', 'Known as it is', []]);
  const d = new Data(r);
  for (const [said, ours] of [['3001pb0937', '3001'], ['3001pb12L', '3001'], ['3001old2', '3001'], ['60592c05', '60592'], ['2476', '2476a'], ['3245cpb042', '3245c'], ['973c03', '973c03'], ['bl9', '3002'], ['x1299', 'x1299'], ['99999', '99999'], ['3245b', '3245b']]) assert.equal(d.partFromBrickLink(said), ours);
  const both = interpret(d, { items: [{ id: '2476', name: '', score: .9 }], colors: [{ id: '5', score: .9 }] }, { 2476: .95 });
  assert.equal(both.part, '2476a'); assert.equal(both.status, 'ok'); // ours spells it that way too
});

test('choosing pieces: colour first, fullest section, never twice', () => {
  const c = (id: string, section: string, color: number) => ({ id, section, part: 0, color });
  const pieces = [c('1', 'A', 4), c('2', 'B', 4), c('3', 'B', 4), c('4', 'A', 1)];
  assert.deepEqual(choosePieces([0, 4, 2], pieces, false).map(p => p.piece.id), ['2', '3']);
  const all = choosePieces([0, 4, 9], pieces, true);
  assert.equal(new Set(all.map(p => p.piece.id)).size, 4);
  assert.equal(all.at(-1)!.rightColor, false);
  assert.equal(choosePieces([0, 4, 2], pieces, false, new Map([[0, 2]])).length, 0);
});

test('Brickognize answers: translation, impossible colours, old and new gray', () => {
  const d = new Data(raw());
  const ask = (id: string, score: number, colors: [string, number][]) => interpret(d, { items: [{ id, name: 'x', score }], colors: colors.map(([id, score]) => ({ id, score })) });
  assert.deepEqual((({ part, color, status }) => ({ part, color, status }))(ask('3001', .9, [['5', .8]])), { part: '3001', color: 4, status: 'ok' });
  const only = ask('bl9', .9, [['5', .6], ['7', .35]]); // 3002 was never made in red
  assert.equal(only.part, '3002'); assert.equal(only.color, 1);
  const gray = ask('3001', .9, [['9', .41], ['86', .33]]); // the real answer noted in SPEC section 3
  assert.equal(gray.color, 71); assert.equal(gray.status, 'review');
  assert.equal(interpret(d, { items: [] }).status, 'not-lego');
  assert.equal(interpret(d, null).status, 'not-lego');
  const say = (...items: [string, number][]) => ({ items: items.map(([id, score]) => ({ id, score })), colors: [{ id: '7', score: .9 }] });
  assert.equal(interpret(d, say(['3001', .85], ['3002', .8])).status, 'review'); // too close to call
  assert.equal(interpret(d, say(['3001', .85], ['3001pr1', .84])).status, 'ok'); // only a print of the same part
  assert.equal(combine(d, say(['3001', .8]), say(['3001', .75])).status, 'ok');
  assert.equal(combine(d, say(['3001', .99], ['3002', .5]), say(['3002', .6], ['3001', .5])).status, 'review'); // the looks disagree
  const twin = say(['3001', .8], ['3002', .78]); // Brickognize can't tell these two apart; ours can
  assert.equal(interpret(d, twin, { 3001: .02, 3002: .97 }).part, '3002');
  assert.equal(interpret(d, say(['3001', .95]), { 3001: .02, 3002: .97 }).status, 'review'); // they disagree
  assert.equal(interpret(d, say(['999', .95]), { 3001: .02, 3002: .97 }).part, '999'); // a part ours never learned
  const r2 = raw(); r2.parts.push(['11', 'Mudguard Left', [71]], ['12', 'Mudguard Right', [71]], ['13', 'Pin', [1]]);
  const e = new Data(r2), seen = (...items: [string, number][]) => ({ items: items.map(([id, score]) => ({ id, score })), colors: [{ id: '86', score: .9 }] });
  assert.equal(interpret(e, seen(['11', .95], ['12', .3])).status, 'review'); // mirror images
  assert.equal(interpret(e, seen(['13', .7], ['11', .6])).part, '11'); // the pin was never made in gray
  assert.equal(combine(d, null, { items: 'junk' }).status, 'not-lego');
});

test('merge: newest piece wins both ways, deletions stick, hostile files are cleaned', () => {
  const p = { ...typedPiece('3001', 4), id: 'p', updatedAt: 1 }, q = { ...p, id: 'q' };
  const s: Section = { id: 's', name: 'A', createdAt: 0, updatedAt: 1, deleted: false, picture: null, pieces: [p, q] };
  const a = { ...s, pieces: [{ ...p, color: 1, updatedAt: 5 }, q] };
  const b = { ...s, name: 'B', updatedAt: 9, pieces: [p, { ...q, deleted: true, updatedAt: 7 }] };
  const m = mergeSection(a, b);
  assert.deepEqual(m, mergeSection(b, a));
  assert.equal(m.name, 'B'); assert.equal(m.pieces[0].color, 1); assert.equal(m.pieces[1].deleted, true);
  assert.deepEqual(cleanSection(JSON.parse(JSON.stringify(s))), s); // or every sync would write again
  assert.throws(() => cleanSection({ id: '../x' }));
  assert.equal(cleanDesign({ id: 'd', link: 'javascript:alert(1)' }).link, '');
  assert.ok(cleanSection({ ...s, updatedAt: 9e15 }).updatedAt <= Date.now());
});

test('CSV: quotes, line breaks, spares', () => {
  assert.deepEqual([...parseCsv('a,b\r\n"x, ""y""\nz",2\r\n')], [{ a: 'x, "y"\nz', b: '2' }]);
  assert.deepEqual(readPartsCsv('Part,Color,Quantity,Is Spare\n3001,4,2,False\n3001,4,1,True\n'), [['3001', 4, 2]]);
  assert.equal(writePartsCsv([['3001', 4, 2]]), 'Part,Color,Quantity\n3001,4,2\n');
  assert.throws(() => readPartsCsv('hello'));
});

test('shots land where they were taken, despite wrong matches and an unrelated shot', () => {
  let seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const world: Points = Array.from({ length: 3000 }, () => [rnd() * 3000, rnd() * 2000]);
  const poses: Pose[] = [[1, 0, 0, 0], [.99, .05, 600, 30], [1.02, -.04, 1200, 10], [1, .02, 1250, 600], [.98, 0, 500, 650]];
  const links: Link[] = [];
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) {
    const pa: Points = [], pb: Points = [];
    for (const w of world) {
      const u = apply(invert(poses[a]), ...w), v = apply(invert(poses[b]), ...w);
      if ([u, v].every(([x, y]) => x > 0 && y > 0 && x < 1200 && y < 900)) { pa.push(u); pb.push(rnd() < .4 ? [rnd() * 1200, rnd() * 900] : [v[0] + rnd() - .5, v[1] + rnd() - .5]); }
    }
    const l = linkShots(a, b, pa, pb); if (l) links.push(l);
  }
  const got = placeShots(6, links);
  assert.equal(got.size, 5); assert.ok(!got.has(5));
  const base = got.get(0)!;
  for (const [i, p] of got) { // compare relative to shot 0
    const [x, y] = apply(invert(base), ...apply(p, 600, 450)), [u, v] = apply(poses[i], 600, 450);
    assert.ok(Math.hypot(x - u, y - v) < 2, `shot ${i} is off by ${Math.hypot(x - u, y - v)}`);
  }
});

test('tiles cover everything, and a piece needs votes from the tiles that show it', () => {
  const t = tiles(1600, 1200);
  for (let x = 0; x < 1600; x += 50) for (let y = 0; y < 1200; y += 50) assert.ok(t.some(b => x >= b[0] && x < b[2] && y >= b[1] && y < b[3]));
  assert.deepEqual(tiles(500, 400), [[0, 0, 640, 640]]);
  // Tiles 0 and 1 overlap from 320 to 640, and tile 2 is the whole picture. One piece seen whole by both, half a piece, and a shadow only tile 0 believes in.
  const two = tiles(960, 640), m = mergeBoxes([
    { box: [400, 100, 500, 200], score: .9, tile: 0 }, { box: [402, 100, 502, 200], score: .8, tile: 1 }, { box: [350, 400, 450, 440], score: .7, tile: 0 },
    { box: [600, 300, 700, 360], score: .9, tile: 1 }, { box: [600, 300, 640, 360], score: .95, tile: 0 },
    { box: [400, 100, 500, 200], score: .8, tile: 2 }, { box: [600, 300, 700, 360], score: .7, tile: 2 },
  ], two, 960, 640);
  assert.deepEqual(m.map(x => x.box).sort((a, b) => a[0] - b[0]), [[400, 100, 500, 200], [600, 300, 700, 360]]);
});
