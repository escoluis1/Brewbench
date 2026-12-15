// Bolt the Bird smoke tests. Run: npm test (needs Playwright's Chromium: npx playwright install chromium)
// Each check opens a fresh copy of the app with a seeded deck and no network.
const assert = require('assert');
const { start, stop, open } = require('./helpers');

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

check('loads in every look, phone and computer, without errors', async () => {
  for (const look of ['', 'R', 'A', 'work']) for (const desk of [false, true]) {
    const { p, errs, close } = await open({ look, desk });
    const r = await p.evaluate(() => ({ v: VERSION, top: NEWS[0][0], secs: document.querySelectorAll('.sec').length }));
    assert.strictEqual(r.v, r.top, 'VERSION should match the newest NEWS entry');
    assert.ok(r.secs > 3, 'deck sections should render');
    await p.evaluate(() => { UI.dtab = 'stats'; rerender(); location.hash = 'decks'; route(); location.hash = 'play'; route(); location.hash = 'collection'; route(); });
    assert.deepStrictEqual(errs, [], `errors in look "${look || 'Original'}"${desk ? ' on a computer' : ''}`);
    await close();
  }
});

check('pasted lists: categories, set codes, commander and sideboard', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => parseList(['Commander', '1 Kydele, Chosen of Kruphix', 'Deck', '1x Beast Within (c21) 123 [Removal]', '1 Sol Ring [C21]', 'SIDEBOARD:', '1 Ponder'].join('\n')));
  assert.deepStrictEqual(r.map(x => [x.n, !!x.cmd, !!x.mb, x.sec || '']), [['Kydele, Chosen of Kruphix', true, false, ''], ['Beast Within', false, false, 'Removal'], ['Sol Ring', false, false, ''], ['Ponder', false, true, '']]);
  assert.deepStrictEqual(errs, []); await close();
});

check('export with sections reads back into the same sections', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const d = deck(); const back = parseList(deckExport(d, 'secs')); return { cmd: back.filter(x => x.cmd).map(x => x.n), sec: (back.find(x => x.n === 'Opt') || {}).sec, arch: deckExport(d, 'arch').split('\n')[0] }; });
  assert.deepStrictEqual(r.cmd, ["Muad'Dib, Prophet Foretold"]);
  assert.ok(/draw|advantage/i.test(r.sec), 'Opt should come back in its section');
  assert.ok(/\[Commander\{top\}\]$/.test(r.arch));
  assert.deepStrictEqual(errs, []); await close();
});

check('deck check finds banned, off-color and duplicate cards', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const d = deck();
    CARDS['Mana Crypt'] = { n: 'Mana Crypt', t: 'Artifact', o: '', ci: [], mc: '{0}', cmc: 0, img: '', p: 150, gc: true, lg: 'banned' };
    CARDS['Swords to Plowshares'] = { n: 'Swords to Plowshares', t: 'Instant', o: 'Exile target creature.', ci: ['W'], mc: '{W}', cmc: 1, img: '', p: 2, lg: 'legal' };
    d.cards.push({ n: 'Mana Crypt', s: 'u', q: 1 }, { n: 'Swords to Plowshares', s: 'u', q: 1 }); d.cards.find(c => c.n === 'Opt').q = 2;
    return deckCheck(d).filter(x => x.ok === 0 && !x.soft).map(x => x.t); });
  assert.ok(r.some(t => /banned/.test(t)) && r.some(t => /outside your commander/.test(t)) && r.some(t => /more than one copy/.test(t)), r.join(' | '));
  assert.deepStrictEqual(errs, []); await close();
});

check('the Maybeboard never counts toward the deck', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const d = deck(); const draw = d.sections.find(s => /draw|advantage/i.test(s.name)); const lands = d.sections.find(s => /land/i.test(s.name));
    const before = { t: total(d), l: cnt(inSec(d, lands.id)) };
    const opt = d.cards.find(c => c.n === 'Opt'); opt.s = 'm'; opt.x = [draw.id]; addCard(d, 'Island', 'm');
    return { before, t: total(d), l: cnt(inSec(d, lands.id)), drawHasOpt: inSec(d, draw.id).some(c => c.n === 'Opt') }; });
  assert.strictEqual(r.t, r.before.t - 1); assert.strictEqual(r.l, r.before.l); assert.strictEqual(r.drawHasOpt, false);
  assert.deepStrictEqual(errs, []); await close();
});

check('Scryfall searches stay under 1,000 characters', async () => {
  const { p, errs, close } = await open();
  const max = await p.evaluate(() => { const q = 'o:"destroy target" or '.repeat(20) + 'o:"exile target"'; const names = Array.from({ length: 150 }, (_, i) => 'A Rather Long Card Name Number ' + i);
    return Math.max(...qChunks(q, names).map(ch => ('(' + q + ') (' + qNames(ch) + ')').length)); });
  assert.ok(max <= 1000, 'longest search was ' + max);
  assert.deepStrictEqual(errs, []); await close();
});

check('deck links round-trip', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => { const d = deck(); const url = await deckLink(d); const back = await readLink(url.split('#v=')[1]); return { same: back.cards.length === d.cards.length && back.cmd[0] === d.cmd[0] && back.sections.length === d.sections.length, len: url.length }; });
  assert.ok(r.same); assert.ok(r.len < 4000, 'link too long: ' + r.len);
  assert.deepStrictEqual(errs, []); await close();
});

check('lands from the curve follow Karsten\'s formula and only move when switched on', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const d = deck(); for (let i = 0; i < 20; i++) { const n = 'Filler ' + i; CARDS[n] = { n, t: 'Sorcery', o: '', ci: ['U'], mc: '{3}', cmc: 3, img: '', p: 1 }; d.cards.push({ n, s: 'u', q: 1 }); }
    const lc = landCurve(d); const ls = landSecOf(d); const t0 = ls.target; landFollow(d); const t1 = ls.target; d.autoLands = true; landFollow(d); return { lc, t0, t1, t2: ls.target }; });
  assert.ok(r.lc && r.lc.n >= 28 && r.lc.n <= 42); assert.strictEqual(r.t1, r.t0, 'should not move while off'); assert.strictEqual(r.t2, r.lc.n);
  assert.deepStrictEqual(errs, []); await close();
});

check('new deck goals reach the deck and Autofill', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { A.newDeck(); UI.nd.cmd = ["Muad'Dib, Prophet Foretold"]; UI.nd.br = 2; UI.nd.goal = { cap: 5, own: 1 }; A.createDeck(); closeSheet(); const d = deck(); afAsk(); const o = { ...UI.af }; closeSheet(); return { br: d.bracket, goal: d.goal, own: o.ownOnly, cap: o.cap }; });
  assert.deepStrictEqual(r, { br: 2, goal: { cap: 5, own: 1 }, own: true, cap: 5 });
  assert.deepStrictEqual(errs, []); await close();
});

check('recap cards draw for a game and a month', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => { S.games = [{ id: 'g1', date: new Date().toISOString().slice(0, 10), players: [{ pid: 'me', deck: 'Desert slinger' }], winner: 'me', turns: 7, how: [] }];
    const a = await recapRender(S.games[0]); const ym = S.games[0].date.slice(0, 7); const b = await recapMonthRender(ym); return [a.width, a.height, b.width, b.height]; });
  assert.deepStrictEqual(r, [1080, 1350, 1080, 1350]);
  assert.deepStrictEqual(errs, []); await close();
});

check('goes-first reasons and the life counter', async () => {
  const { p, errs, close } = await open();
  const n = await p.evaluate(async () => { location.hash = 'play'; route(); A.qStart({ dataset: { n: '4' } }); await new Promise(r => setTimeout(r, 300)); return FIRST_WHY.length; });
  assert.ok(n >= 30);
  assert.deepStrictEqual(errs, []); await close();
});

(async () => {
  await start(); let failed = 0;
  for (const c of checks) {
    try { await c.fn(); console.log('✓ ' + c.name); }
    catch (e) { failed++; console.log('✗ ' + c.name + '\n    ' + (e && e.message || e)); }
  }
  await stop();
  console.log(`\n${checks.length - failed} of ${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})();
