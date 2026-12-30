// Bolt the Bird smoke tests. Run: npm test (needs Playwright's Chromium: npx playwright install chromium)
// Each check opens a fresh copy of the app with a seeded deck and no network.
const assert = require('assert');
const { start, stop, open } = require('./helpers');
const { readFileSync, writeFileSync, mkdtempSync } = require('fs'), { tmpdir } = require('os'), { execFileSync } = require('child_process');

const checks = [];
const check = (name, fn) => checks.push({ name, fn });

check('loads in every look, phone and computer, without errors', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) for (const desk of [false, true]) {
    const { p, errs, close } = await open({ look, desk });
    const r = await p.evaluate(() => ({ v: VERSION, top: NEWS[0][0], secs: document.querySelectorAll('.sec').length }));
    assert.strictEqual(r.v, r.top, 'VERSION should match the newest NEWS entry');
    assert.ok(r.secs > 3, 'deck sections should render');
    await p.evaluate(() => { UI.dtab = 'stats'; rerender(); location.hash = 'decks'; route(); location.hash = 'play'; route(); location.hash = 'collection'; route(); });
    assert.deepStrictEqual(errs, [], `errors in look "${look}"${desk ? ' on a computer' : ''}`);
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

// cards with real Oracle wording, for the damage clock checks
const DMG_CARDS = [
  ['Guttersnipe', 'Creature — Goblin Shaman', '{2}{R}', 3, 'Whenever you cast an instant or sorcery spell, Guttersnipe deals 2 damage to each opponent.', '2/2'],
  ['Tunneling Geopede', 'Creature — Insect', '{2}{R}', 3, 'Landfall — Whenever a land you control enters, Tunneling Geopede deals 1 damage to each opponent.', '3/2'],
  ['Fiery Confluence', 'Sorcery', '{2}{R}{R}', 4, 'Choose three. You may choose the same mode more than once.\n• Fiery Confluence deals 1 damage to each creature.\n• Fiery Confluence deals 2 damage to each opponent.\n• Destroy target artifact.'],
  ['Crackle with Power', 'Sorcery', '{X}{X}{X}{R}{R}', 2, 'Crackle with Power deals five times X damage to each of up to X targets.'],
  ['Torbran, Thane of Red Fell', 'Legendary Creature — Dwarf Noble', '{1}{R}{R}{R}', 4, 'If a red source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus 2 instead.', '2/4'],
  ["Artist's Talent", 'Enchantment — Class', '{1}{R}', 2, "(Gain the next level as a sorcery to add its ability.)\nWhenever you cast a noncreature spell, you may discard a card. If you do, draw a card.\n{2}{R}: Level 2\nNoncreature spells you cast cost {1} less to cast.\n{2}{R}: Level 3\nIf a source you control would deal noncombat damage to an opponent or a permanent an opponent controls, it deals that much damage plus 2 instead."],
  ['Sheoldred, the Apocalypse', 'Legendary Creature — Phyrexian Praetor', '{2}{B}{B}', 4, 'Deathtouch\nWhenever you draw a card, you gain 2 life.\nWhenever an opponent draws a card, they lose 2 life.', '4/5'],
  ['Blood Artist', 'Creature — Vampire', '{1}{B}', 2, 'Whenever Blood Artist or another creature dies, target player loses 1 life and you gain 1 life.', '0/1'],
  ['Thermo-Alchemist', 'Creature — Human Shaman', '{1}{R}', 2, 'Defender\n{T}: Thermo-Alchemist deals 1 damage to each opponent.\nWhenever you cast an instant or sorcery spell, untap Thermo-Alchemist.', '0/3'],
  ['Harrow', 'Instant', '{2}{G}', 3, 'As an additional cost to cast this spell, sacrifice a land.\nSearch your library for up to two basic land cards, put them onto the battlefield, then shuffle.'],
  ['Wooded Foothills', 'Land', '', 0, '{T}, Pay 1 life, Sacrifice Wooded Foothills: Search your library for a Mountain or Forest card, put it onto the battlefield, then shuffle.'],
];
const seedDmg = (p, list) => p.evaluate(([L, cards]) => {
  cards.forEach(([n, t, mc, cmc, o, pt]) => { CARDS[n] = { n, t, mc, cmc, o, ci: (mc.match(/[WUBRG]/g) || []), img: '', p: 0.25, lg: 'legal', pm: [], fx: [{ n, mc, t, o, pt: pt || '' }] }; });
  CARDS.Mountain.pm = ['R']; CARDS.Island.pm = ['U'];
  const d = deck(); if (L) d.cards = L.map(([n, q]) => ({ n, q, s: 'u' }));
  for (const k in DSIM) delete DSIM[k];
}, [list, DMG_CARDS]);

check('the damage clock reads pingers, burn, amplifiers and Class levels', async () => {
  const { p, errs, close } = await open();
  await seedDmg(p, null);
  const r = await p.evaluate(() => { const c = n => dmgCard(n); const one = (n, k) => c(n).parts.find(q => q.k === k) || null;
    return { snipe: one('Guttersnipe', 'trig'), geo: one('Tunneling Geopede', 'trig').on, conf: c('Fiery Confluence').burn, crackle: c('Crackle with Power').burn[0], xN: c('Crackle with Power').xN,
      torb: one('Torbran, Thane of Red Fell', 'amp'), talent: c("Artist's Talent").parts.map(q => q.k + q.lv), talentLv: c("Artist's Talent").lv, sheol: c('Sheoldred, the Apocalypse').parts.find(q => q.on === 'opd'),
      blood: [c('Blood Artist').dmg, c('Blood Artist').skip], bolt: c('Lightning Bolt').burn, thermo: c('Thermo-Alchemist').parts.map(q => q.k + (q.tap ? ':tap' : '') + (q.un ? ':untap' : '')),
      harrow: c('Harrow').ramp, archer: one('Firebrand Archer', 'trig').f({ cre: true, tl: 'creature', col: [] }) }; });
  assert.strictEqual(r.snipe.on, 'cast'); assert.deepStrictEqual(r.snipe.e, { n: 2, each: 1 });
  assert.strictEqual(r.geo, 'land');
  assert.deepStrictEqual(r.conf, [{ n: 2, each: 1, rep: 3 }], 'Fiery Confluence: three times 2 to each opponent');
  assert.deepStrictEqual([r.crackle.n, r.crackle.xm, r.crackle.upx, r.xN], ['x', 5, 1, 3]);
  assert.deepStrictEqual([r.torb.add, r.torb.c], [2, 'R']);
  assert.deepStrictEqual(r.talent, ['trig1', 'red2', 'amp3']); assert.deepStrictEqual(r.talentLv, { 2: 3, 3: 3 });
  assert.deepStrictEqual([r.sheol.on, r.sheol.e.n, r.sheol.e.loss], ['opd', 2, 1]);
  assert.deepStrictEqual(r.blood, [true, false], 'death triggers are read');
  assert.deepStrictEqual(r.bolt, [{ n: 3, that: 0 }]);
  assert.deepStrictEqual(r.thermo, ['act:tap', 'trig:untap']);
  assert.deepStrictEqual([r.harrow.bf, r.harrow.sac, r.harrow.tap], [2, 1, false]);
  assert.strictEqual(r.archer, false, 'Firebrand Archer only counts noncreature spells');
  assert.deepStrictEqual(errs, []); await close();
});

check('the damage clock plays out the same way twice and shows in Deck stats', async () => {
  const { p, errs, close } = await open();
  await seedDmg(p, [['Mountain', 34], ['Wooded Foothills', 4], ['Guttersnipe', 1], ['Tunneling Geopede', 1], ['Thermo-Alchemist', 1], ['Torbran, Thane of Red Fell', 1], ["Artist's Talent", 1],
    ['Fiery Confluence', 1], ['Crackle with Power', 1], ['Harrow', 1], ['Lightning Bolt', 20], ['Opt', 24], ['Firebrand Archer', 10]]);
  const r = await p.evaluate(() => { const d = deck(); const a = dmgSim(d); for (const k in DSIM) delete DSIM[k]; const b = dmgSim(d);
    UI.dtab = 'stats'; S.simple = true; rerender(); const tile = document.querySelector('[data-act="dsSheet"][data-k="dmg"]'); tile.click(); const sheetText = document.querySelector('#sheet').textContent; closeSheet();
    S.simple = false; UI.ds = { dmg: true }; rerender(); const open = !!document.querySelector('.dsr.open table.odds');
    d.cards = d.cards.filter(c => c.n !== 'Firebrand Archer'); d.cards.find(c => c.n === 'Guttersnipe').q = 11; const more = dmgSim(d);
    return { same: JSON.stringify(a) === JSON.stringify(b), cum: a.cum, med: a.med, more: more.cum[10], src: a.src.length, pieces: a.pieces.length, tier: tile.textContent, sheet: /All three dead/.test(sheetText) && /Where the damage comes from/i.test(sheetText), open }; });
  assert.ok(r.same, 'the same deck gives the same answer');
  assert.ok(r.cum.every((v, i) => v >= 0 && v <= 1 && (i === 0 || v >= r.cum[i - 1])), 'kill chance only goes up');
  assert.ok(r.med.every((v, i) => i === 0 || v >= r.med[i - 1]), 'damage only goes up');
  assert.ok(r.cum[12] > 0.2 && r.cum[5] < 0.05, 'kills sometimes, but not by turn 5: ' + r.cum[12] + ' / ' + r.cum[5]);
  assert.ok(r.more > r.cum[10] + 0.1, `Guttersnipes (2 a spell) should be faster than Firebrand Archers (1 a spell): ${r.more} vs ${r.cum[10]}`);
  assert.ok(r.src >= 4 && r.pieces >= 8);
  assert.ok(/Damage clock\s*T\d+/.test(r.tier), r.tier); assert.ok(r.sheet); assert.ok(r.open);
  assert.deepStrictEqual(errs, []); await close();
});

check('the damage clock stays out of decks without pingers or burn', async () => {
  const { p, errs, close } = await open();
  await seedDmg(p, [['Island', 36], ['Opt', 40], ['Rhystic Study', 1], ['Lightning Bolt', 1]]);
  const r = await p.evaluate(() => { UI.dtab = 'stats'; rerender(); return { row: !!document.querySelector('[data-k="dmg"]'), clock: dmgRow(deck()) }; });
  assert.deepStrictEqual(r, { row: false, clock: null });
  assert.deepStrictEqual(errs, []); await close();
});

check('the damage clock counts combat, tokens, counters, poison and combos', async () => {
  const { p, errs, close } = await open();
  await seedDmg(p, null);
  const r = await p.evaluate(() => {
    const mk = (n, t, mc, cmc, o, pt) => { CARDS[n] = { n, t, mc, cmc, o, ci: (mc.match(/[WUBRG]/g) || []), img: '', p: 0.25, lg: 'legal', pm: [], fx: [{ n, mc, t, o, pt: pt || '' }] }; };
    mk('Grizzly Bears', 'Creature — Bear', '{1}{G}', 2, '', '2/2'); mk('Raging Goblin', 'Creature — Goblin Berserker', '{R}', 1, 'Haste', '1/1'); mk('Goblin Piker', 'Creature — Goblin Warrior', '{R}', 1, '', '1/1');
    mk('Glorious Anthem', 'Enchantment', '{1}{W}{W}', 3, 'Creatures you control get +1/+1.');
    mk('Young Pyromancer', 'Creature — Human Shaman', '{1}{R}', 2, 'Whenever you cast an instant or sorcery spell, create a 1/1 red Elemental creature token.', '2/1');
    mk('Hunger of the Howlpack', 'Instant', '{G}', 1, 'Put a +1/+1 counter on target creature.\nMorbid — Put three +1/+1 counters on that creature instead if a creature died this turn.');
    mk('Spike Feeder', 'Creature — Spike', '{1}{G}', 2, 'This creature enters with two +1/+1 counters on it.', '0/0'); mk('Glistener Elf', 'Creature — Phyrexian Elf Warrior', '{G}', 1, 'Infect', '1/1');
    const c = n => dmgCard(n); const out = { anth: c('Glorious Anthem').parts.find(q => q.k === 'anth'), pyro: c('Young Pyromancer').parts[0].tok, hunger: c('Hunger of the Howlpack').ctrs, spike: c('Spike Feeder').ctr0, elf: c('Glistener Elf').inf, gob: c('Raging Goblin').haste };
    const d = deck(); const run = (L, o = {}) => { d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); Object.assign(d, { dmgCombat: true, dmgCombo: true }, o); for (const k in DSIM) delete DSIM[k]; return dmgSim(d); };
    const bears = run([['Mountain', 38], ['Grizzly Bears', 30], ['Opt', 31]]); const off = run([['Mountain', 38], ['Grizzly Bears', 30], ['Opt', 31]], { dmgCombat: false });
    const haste = run([['Mountain', 38], ['Raging Goblin', 30], ['Opt', 31]]), slow = run([['Mountain', 38], ['Goblin Piker', 30], ['Opt', 31]]);
    const anth = run([['Mountain', 38], ['Grizzly Bears', 30], ['Glorious Anthem', 10], ['Opt', 21]]);
    const pois = run([['Mountain', 38], ['Glistener Elf', 30], ['Opt', 31]]), plain = run([['Mountain', 38], ['Goblin Piker', 30], ['Opt', 31]]);
    const ctr = run([['Mountain', 38], ['Spike Feeder', 30], ['Opt', 31]]);
    COMBOS[d.cmd.join('|')] = [{ cards: ['Opt', 'Ponder'], n: 500 }]; const combo = run([['Mountain', 38], ['Opt', 30], ['Ponder', 31]]); delete COMBOS[d.cmd.join('|')];
    // the toggle in the stats sheet
    d.cards = [['Mountain', 38], ['Grizzly Bears', 30], ['Opt', 31]].map(([n, q]) => ({ n, q, s: 'u' })); d.dmgCombat = true; UI.dtab = 'stats'; S.simple = true; rerender();
    document.querySelector('[data-act="dsSheet"][data-k="dmg"]').click(); document.querySelector('#sheet [data-act="dmgOpt"][data-k="dmgCombat"]').click(); out.toggled = d.dmgCombat; closeSheet();
    return { ...out, bears: bears.cum[12], bearsCmb: bears.cmb, off: off.cum[12], haste: haste.med[4], slow: slow.med[4], anthKill: anth.med[8], bears9: bears.med[8], pois: pois.cum[10], plain: plain.cum[10], ctr: ctr.med[6], bearsMed6: bears.med[6], combo: combo.cw, comboT: combo.topC }; });
  assert.deepStrictEqual([r.anth.n, r.anth.w], [1, '']); assert.deepStrictEqual([r.pyro.c, r.pyro.pw], [1, 1]);
  assert.deepStrictEqual(r.hunger[0], { n: 1, t: 'one', other: 0, w: '' }); assert.strictEqual(r.spike, 2); assert.ok(r.elf && r.gob);
  assert.ok(r.bears > 0.02 && r.bearsCmb > 0.9, 'bears kill by turn 12: ' + r.bears); assert.strictEqual(r.off, 0, 'combat off: bears deal nothing');
  assert.ok(r.haste > r.slow, `haste hits a turn earlier: ${r.haste} vs ${r.slow}`); assert.ok(r.anthKill > r.bears9, `anthems speed it up: ${r.anthKill} vs ${r.bears9}`);
  assert.ok(r.pois > r.plain, `infect 1/1s beat plain 1/1s: ${r.pois} vs ${r.plain}`); assert.ok(r.ctr >= r.bearsMed6 * 0.9, `0/0s with two counters hit like bears: ${r.ctr} vs ${r.bearsMed6}`);
  assert.ok(r.combo > 0.5 && r.comboT === 'Opt + Ponder', 'combo wins: ' + r.combo); assert.strictEqual(r.toggled, false);
  assert.deepStrictEqual(errs, []); await close();
});

check('combos say what they do, once per set of cards', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const l = { header: 'A + B (1,200 decks)', cardviews: [{ name: 'A', url: '/cards/a' }], combo: { results: ['Infinite mana', 'Infinite ETB'], prerequisites: 'A on the battlefield.\nB in hand.', steps: ['1. Cast B.', '2. Repeat.'], href: '/combos/g/1-2' } };
    const i = cbInfo(l); const g = cbGroup([{ cards: ['A', 'B'], n: 10, ...i }, { cards: ['B', 'A'], n: 20, res: ['Infinite tokens'], pre: [], steps: [], href: '' }, { cards: ['C', 'D'], n: 5, res: [], pre: [], steps: [], href: '' }]);
    const sp = await csbFetch(['C', 'D']);
    return { i, g: g.map(x => [x.cards.join('+'), x.n, x.vers.length, x.res.join(',')]), sp, link: csbLink(['C', 'D']) }; });
  assert.deepStrictEqual(r.i, { res: ['Infinite mana', 'Infinite ETB'], pre: ['A on the battlefield.', 'B in hand.'], steps: ['Cast B.', 'Repeat.'], href: 'https://edhrec.com/combos/g/1-2' });
  assert.deepStrictEqual(r.g, [['A+B', 20, 2, 'Infinite mana,Infinite ETB,Infinite tokens'], ['C+D', 5, 1, '']]);
  assert.strictEqual(r.sp, false, 'no Commander Spellbook in tests: it says so instead of hanging');
  assert.ok(r.link.startsWith('https://commanderspellbook.com/search/?q='));
  assert.deepStrictEqual(errs.filter(e => !/Failed to load resource/.test(e)), []); await close();
});

check('audit fixes: offline cache, adding cards, versions and pasted lists', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const mk = (n, t, o) => CARDS[n] = { n, t: t || 'Creature', o: o || '', ci: [], mc: '{2}', cmc: 2, img: '', p: 1, lg: 'legal' };
    ['Bcard', 'Bcmd', 'Vcard', 'Tcmd', 'Tcard', 'Wcard'].forEach(n => mk(n));
    S.decks.push({ id: 'x2', name: 'Other', cmd: ['Bcmd'], arch: '', themes: [], sections: [], cards: [], av: 'v1', vbase: { cards: [{ n: 'Bcard', q: 1, s: 'u' }], cmd: ['Bcmd'] }, vars: [{ id: 'v1', name: 'B3', add: [{ n: 'Vcard', q: 1, s: 'u' }], rem: {}, cmd: null }] });
    S.trash = [{ at: Date.now(), deck: { name: 'Old', cmd: ['Tcmd'], cards: [{ n: 'Tcard', q: 1, s: 'u' }] } }]; S.tr = { have: {}, want: { Wcard: 1 }, give: {}, get: {}, log: [] };
    writeNow(); const cache = ['Bcard', 'Bcmd', 'Vcard', 'Tcmd', 'Tcard', 'Wcard'].filter(n => !S.cards[n]);
    S.decks = S.decks.filter(x => x.id !== 'x2'); S.trash = [];
    // adding cards
    const d = deck(); const land = d.cards.find(c => c.n === 'Island').s; mk('Relentless Rats', 'Creature — Rat', 'A deck can have any number of cards named Relentless Rats.');
    addCard(d, d.cmd[0], land); const cmdTwice = d.cards.filter(c => c.n === d.cmd[0]).length;
    addCard(d, 'Relentless Rats', 'u'); addCard(d, 'Relentless Rats', 'u'); const rats = d.cards.filter(c => c.n === 'Relentless Rats').map(c => c.q);
    d.cards.push({ n: 'Island', q: 1, s: 'm' }); addCard(d, 'Island', land); const isl = d.cards.filter(c => c.n === 'Island').map(c => [c.s === 'm', c.q]);
    d.cards = d.cards.filter(c => !(c.n === 'Island' && c.s === 'm') && c.n !== 'Relentless Rats');
    // a card moved to the Maybeboard in a version stays there
    d.vars = [{ id: 'v1', name: 'Bracket 2', rem: {}, add: [], cmd: null }]; vSwitch(d, 'v1'); maybeIn(d.cards.find(c => c.n === 'Rhystic Study')); vSync(d);
    vSwitch(d, ''); const inBase = d.cards.find(c => c.n === 'Rhystic Study').s !== 'm'; vSwitch(d, 'v1'); const inV1 = d.cards.find(c => c.n === 'Rhystic Study').s;
    const pull = vPull(d, '', 'v1'); const hasBefore = vHas(d, 'v1', 'Rhystic Study'); vSetCard(d, 'v1', 'Rhystic Study', true, ''); const hasAfter = vHas(d, 'v1', 'Rhystic Study');
    const copies = vList(d, 'v1').cards.filter(c => c.n === 'Rhystic Study').length; vSwitch(d, ''); d.vars = [];
    // pasted lists and CSV
    const L1 = parseList('1 sol ring\n1 Sol Ring').map(x => [x.n, x.q]); const L2 = parseList('Deck\n1 Opt\nMaybeboard\n1 Opt').map(x => [x.n, !!x.mb]);
    const csv = 'Quantity,Name,Set code,Collector number,Foil\n2,Sol Ring,C21,263,\n1,Sol Ring,CMM,400,Foil';
    const L3 = parseList(csv).map(x => [x.n, x.q, x.fq, x.prs.map(g => [g.set, g.cn, g.q, g.f])]);
    mk('Sol Ring', 'Artifact'); const real = window.sf;
    window.sf = async (path, body) => ({ data: (body.identifiers || []).filter(x => x.set).map(x => ({ id: x.set + x.collector_number, name: 'Sol Ring', set: x.set, set_name: x.set.toUpperCase(), collector_number: x.collector_number, image_uris: { normal: '' }, prices: { usd: '1.00', usd_foil: '2.00' }, released_at: '2021-01-01' })) });
    await importList(csv, 'coll', '', 'add'); window.sf = real;
    const coll = { owned: owned('Sol Ring'), main: (S.prt['Sol Ring'] || {}).s, px: pxOf('Sol Ring').map(g => [g.p.s, g.q, g.f]), foil: foilQ('Sol Ring') };
    // other checks
    const ds = d.sections.find(s => /draw|advantage/i.test(s.name)); ds.odds = { mv: [5] }; const mv = oddsCfg(d, ds).mv; delete ds.odds;
    const keepCmd = d.cmd; d.cmd = []; const isl2 = d.cards.find(c => c.n === 'Island'); isl2.q += 100 - total(d); const hundred = deckCheck(d).find(x => /100 cards/.test(x.t)); d.cmd = keepCmd; isl2.q = 8;
    drawSheet(''); const back = [...document.querySelectorAll('#sheet button')].some(b => /Back to chance of drawing/.test(b.textContent)); closeSheet();
    const tried = []; window.sf = async path => { const q = decodeURIComponent(path.split('q=')[1].split('&')[0]); tried.push(q); return { total_cards: /^\(mv=1\) f:commander$/.test(q) ? 300 : 0 }; };
    const sec1 = await resolveSecQ('1-drops'); window.sf = real;
    return { cache, cmdTwice, rats, isl, inBase, inV1, pull, hasBefore, hasAfter, copies, L1, L2, L3, coll, mv, hundred, back, sec1 }; });
  assert.deepStrictEqual(r.cache, [], 'every version, the trash and trade wants stay in the offline cache');
  assert.strictEqual(r.cmdTwice, 0, 'the commander never goes into the 99');
  assert.deepStrictEqual(r.rats, [2], 'Relentless Rats stack');
  assert.deepStrictEqual(r.isl.sort(), [[false, 9], [true, 1]], 'the deck gets the Island, not the Maybeboard');
  assert.deepStrictEqual([r.inBase, r.inV1], [true, 'm'], 'a Maybeboard move in a version sticks');
  assert.deepStrictEqual(r.pull, { out: [['Rhystic Study', 1]], inn: [] });
  assert.deepStrictEqual([r.hasBefore, r.hasAfter, r.copies], [false, true, 1], 'turning it back on moves the Maybeboard copy in');
  assert.deepStrictEqual(r.L1, [['sol ring', 2]]); assert.deepStrictEqual(r.L2, [['Opt', false], ['Opt', true]]);
  assert.deepStrictEqual(r.L3, [['Sol Ring', 3, 1, [['c21', '263', 2, 0], ['cmm', '400', 1, 1]]]]);
  assert.deepStrictEqual(r.coll, { owned: 3, main: 'c21', px: [['cmm', 1, 1]], foil: 1 });
  assert.deepStrictEqual(r.mv, [], 'a mana value filter with no cards left is dropped');
  assert.strictEqual(r.hundred.ok, 0); assert.ok(/no commander/.test(r.hundred.t));
  assert.strictEqual(r.back, false, 'no Back button that goes nowhere');
  assert.deepStrictEqual(r.sec1, { q: 'mv=1', n: 300 });
  assert.deepStrictEqual(errs, []); await close();
});

check('audit fixes: looks, life counter ring and steady desktop columns', async () => {
  const out = {};
  for (const look of ['A', 'R', 'plain']) {
    const { p, errs, close } = await open({ look });
    out[look] = await p.evaluate(() => { drawSheet(''); const on = document.querySelector('#sheet .seg button.on'), off = document.querySelector('#sheet .seg button:not(.on)');
      const c = e => getComputedStyle(e); const el = document.createElement('div'); el.className = 'pan first'; document.body.appendChild(el); const ring = c(el).outlineStyle + ' ' + c(el).outlineWidth; el.remove();
      return { differ: c(on).backgroundImage + c(on).backgroundColor !== c(off).backgroundImage + c(off).backgroundColor, ink: c(on).color, ring }; });
    assert.deepStrictEqual(errs, []); await close();
  }
  for (const k in out) { assert.ok(out[k].differ, k + ': the picked rating stands out'); assert.strictEqual(out[k].ring, 'solid 6px', k + ': gold ring on the panel'); }
  const { p, errs, close } = await open({ desk: true });
  const r = await p.evaluate(() => { const d = deck(); rerender(); const cols = () => [...document.querySelectorAll('.secs.two>.scol')].map(c => [...c.querySelectorAll(':scope>.sec')].length);
    const before = cols(); const tracks = getComputedStyle(document.querySelector('.secs.two')).gridTemplateColumns.split(' ').length;
    d.sections.forEach(s => { UI.closed[d.id + s.id] = true; }); rerender(); const after = cols(); d.sections.forEach(s => { delete UI.closed[d.id + s.id]; }); rerender(); return { before, after, tracks }; });
  assert.strictEqual(r.before.length, 2); assert.deepStrictEqual(r.after, r.before, 'closing sections never moves the others'); assert.strictEqual(r.tracks, 2);
  assert.deepStrictEqual(errs, []); await close();
});

check('brackets follow the December 14, 2026 rules', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const d = deck(); d.cards = d.cards.filter(c => c.n !== 'Rhystic Study'); const base = d.cards.slice();
    const mk = (n, o, ci) => { if (!CARDS[n]) CARDS[n] = { n, t: 'Sorcery', o: o || '', ci: ci || [], mc: '{2}', cmc: 2, img: '', p: 1, lg: 'legal' }; };
    const est = (names, o) => { names.forEach(n => mk(n, o)); d.cards = base.concat(names.map(n => ({ n, s: 'u', q: 1 }))); return brEst(d).b; };
    // cards saved before the update still carry Scryfall's old flags
    CARDS['Consecrated Sphinx'] = { n: 'Consecrated Sphinx', t: 'Creature', o: '', ci: ['U'], mc: '{4}{U}{U}', cmc: 6, img: '', p: 30, gc: true, lg: 'legal' };
    CARDS['Entomb'] = { n: 'Entomb', t: 'Instant', o: '', ci: ['B'], mc: '{B}', cmc: 1, img: '', p: 10, gc: false, lg: 'legal' };
    CARDS['Griselbrand'] = { n: 'Griselbrand', t: 'Legendary Creature', o: '', ci: ['B'], mc: '{4}{B}{B}{B}{B}', cmc: 8, img: '', p: 5, gc: false, lg: 'banned' };
    const out = { names: BRACKETS.slice(1), count: Object.keys(GC_OF).length, fastCount: GC_CATS['Permanent Fast Mana'].length,
      sphinx: card('Consecrated Sphinx').gc, entomb: card('Entomb').gc, gris: [card('Griselbrand').lg, card('Griselbrand').gc], cat: gcCat('Mox Opal'),
      none: est([]), two: est(['Demonic Tutor', 'Smothering Tithe']), fast: est(['Mana Vault']),
      five: est(['Demonic Tutor', 'Smothering Tithe', 'Cyclonic Rift', 'Force of Will', 'Necropotence']),
      seven: est(['Demonic Tutor', 'Smothering Tithe', 'Cyclonic Rift', 'Force of Will', 'Necropotence', 'Vampiric Tutor', 'Rhystic Study']),
      fourFast: est(['Mana Vault', 'Ancient Tomb', 'Chrome Mox', 'Mox Diamond']),
      mld: est(['Armageddon'], 'Destroy all lands.'),
      oneTurn: est(['Time Warp'], 'Target player takes an extra turn after this one.'),
      twoTurns: est(['Time Warp', 'Temporal Manipulation'], 'Target player takes an extra turn after this one.') };
    // a two-card combo is High-Power or higher, and the deck check names its cards
    d.cards = base.slice(); COMBOS[d.cmd.join('|')] = [{ cards: ['Opt', 'Ponder'], n: 500 }];
    out.combo = brEst(d).b; d.bracket = 3; const row = deckCheck(d).find(x => /Plays above/.test(x.t)); out.comboRow = row ? row.t + ' | ' + row.list.map(x => x.n).join(',') : '';
    out.why = brWhy(brEst(d)); delete COMBOS[d.cmd.join('|')];
    // Pick them myself goes by the same rules
    d.cards = base.concat(['Demonic Tutor', 'Smothering Tithe', 'Cyclonic Rift'].map(n => ({ n, s: 'u', q: 1 })));
    out.b3 = { fourthGC: gpOk(d, 'Necropotence'), fastGC: (d.cards = base.slice(), gpOk(d, 'Mana Vault')), plain: gpOk(d, 'Ponder2') };
    d.bracket = 4; d.cards = base.concat(['Mana Vault', 'Ancient Tomb', 'Chrome Mox'].map(n => ({ n, s: 'u', q: 1 })));
    out.b4 = { fourthFast: gpOk(d, 'Mox Diamond'), otherGC: gpOk(d, 'Demonic Tutor'), mld: gpOk(d, 'Armageddon') };
    d.bracket = 2; d.cards = base.concat([{ n: 'Time Warp', s: 'u', q: 1 }]);
    out.b2 = { gc: gpOk(d, 'Demonic Tutor'), secondTurn: gpOk(d, 'Temporal Manipulation') };
    // Add Game Changers uses the built-in list and the commander's colors
    d.cards = base.slice(); d.bracket = 0;
    Object.keys(GC_OF).forEach(n => { mk(n); CARDS[n].ci = n === 'Enlightened Tutor' ? ['W'] : n === 'Demonic Tutor' ? ['B'] : []; });
    A.gcAdd(); await new Promise(res => setTimeout(res, 300)); out.add = R.cards.map(c => c.n); closeSheet();
    // saved data moves once: the old Bracket 4 (Optimized) joined the old 5 (cEDH) in Unlimited
    d.bracket = 4; S.games.push({ id: 'g1', date: '2026-12-01', players: [{ pid: 'me', deck: d.name }], bracket: 4 }, { id: 'g2', date: '2026-12-02', players: [{ pid: 'me', deck: d.name }], bracket: 3 });
    S.lastBracket = 4; S.mBr26 = 0; norm(); const once = [d.bracket, S.games.find(g => g.id === 'g1').bracket, S.games.find(g => g.id === 'g2').bracket, S.lastBracket];
    d.bracket = 4; norm(); out.migrate = { once, again: d.bracket };
    return out; });
  assert.deepStrictEqual(r.names, ['Exhibition', 'Battlecruiser', 'Clash', 'High-Power', 'Unlimited']);
  assert.strictEqual(r.count, 59); assert.strictEqual(r.fastCount, 12);
  assert.strictEqual(r.sphinx, false, 'Consecrated Sphinx left the list'); assert.strictEqual(r.entomb, true, 'Entomb joined the list');
  assert.deepStrictEqual(r.gris, ['legal', true], 'Griselbrand is unbanned and a Game Changer'); assert.strictEqual(r.cat, 'Permanent Fast Mana');
  assert.deepStrictEqual([r.none, r.two, r.fast, r.five, r.seven, r.fourFast, r.mld, r.oneTurn, r.twoTurns], [2, 3, 4, 4, 5, 5, 5, 2, 4]);
  assert.strictEqual(r.combo, 4); assert.ok(/Plays above Bracket 3 Clash \| .*Opt.*Ponder|Plays above Bracket 3 Clash \| .*Ponder.*Opt/.test(r.comboRow), r.comboRow);
  assert.ok(/two-card combo/.test(r.why) && !/undefined/.test(r.why), r.why);
  assert.deepStrictEqual(r.b3, { fourthGC: false, fastGC: false, plain: true });
  assert.deepStrictEqual(r.b4, { fourthFast: false, otherGC: true, mld: false });
  assert.deepStrictEqual(r.b2, { gc: false, secondTurn: false });
  assert.strictEqual(r.add.length, 57); assert.ok(!r.add.includes('Enlightened Tutor') && !r.add.includes('Demonic Tutor'));
  assert.deepStrictEqual(r.migrate, { once: [5, 5, 3, 5], again: 4 }, 'moves once, and a deck set to the new High-Power stays there');
  assert.deepStrictEqual(errs, []); await close();
});

check('v5.102 follow-ups: version counts, history, auto-share, Types columns', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const d = deck(), out = {};
    // version chips count only the deck's own changes, like the pull list
    out.count = [vCount({ rem: { [MBK + 'Opt']: 1, Opt: 1 }, add: [{ n: 'Opt', q: 1, s: 'm' }] }), vCount({ rem: { [MBK + 'Opt']: 1 }, add: [] }), vCount({ rem: { Opt: 2 }, add: [{ n: 'Ponder', q: 1, s: 'u' }] })];
    // an Island in the Maybeboard doesn't overwrite the deck's 8 Islands in the history
    d.hist = []; addCard(d, 'Island', 'm'); save();
    out.isl = d.hist.map(h => [h.n, h.q, h.s]);
    d.hist = []; const o = d.cards.find(c => c.n === 'Opt'); maybeIn(o); save();
    out.mv = d.hist.map(h => [h.n, h.q, h.mv || '']);
    // a multi-copy card added to a section is offered to other matching sections; basics aren't
    CARDS['Hare Apparent'] = { n: 'Hare Apparent', t: 'Creature — Rabbit Noble', mc: '{1}{W}', cmc: 2, o: 'A deck can have any number of cards named Hare Apparent.', ci: ['W'], img: '', lg: 'legal' };
    SHAREQ.clear(); const sid = d.sections.find(s => s.id !== 'u').id;
    addCard(d, 'Hare Apparent', sid); addCard(d, 'Mountain', sid);
    out.share = [...SHAREQ].map(k => k.split('|')[1]); SHAREQ.clear(); clearTimeout(shareT);
    return out;
  });
  assert.deepStrictEqual(r.count, [1, 0, 3]);
  assert.deepStrictEqual(r.isl, [['Island', 1, 'm']], 'only the Maybeboard Island is logged');
  assert.deepStrictEqual(r.mv, [['Opt', 0, 'maybe']], 'a move to the Maybeboard is one move');
  assert.deepStrictEqual(r.share, ['Hare Apparent']);
  assert.deepStrictEqual(errs, []); await close();
  // computer: Types view splits into two steady columns
  const dk = await open({ desk: true });
  const cols = await dk.p.evaluate(() => {
    UI.group = 'type'; rerender(); const where = () => [...document.querySelectorAll('.secs.two .scol')].map(c => [...c.querySelectorAll('.sec .ttl')].map(b => b.textContent.replace(/[▸▾]/g, '').trim()).join(','));
    const a = where(); document.querySelector('.secs.two .sec .ttl').click(); const b = where(); return { a, b };
  });
  assert.strictEqual(cols.a.length, 2, 'two columns'); assert.deepStrictEqual(cols.a, cols.b, 'closing a type keeps the columns');
  assert.deepStrictEqual(dk.errs, []); await dk.close();
});

check('phone deck screen: one control row, Unsorted starts higher, art keeps its shape', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) for (const w of [390, 375]) {
    const { p, errs, close } = await open({ look });
    await p.setViewportSize({ width: w, height: w === 390 ? 844 : 812 }); await p.evaluate(() => rerender());
    const r = await p.evaluate(() => {
      const s = [...document.querySelectorAll('.sec')].find(x => /Unsorted/.test(x.textContent)); const a = document.querySelector('.cmd .art');
      const rows = document.querySelectorAll(".dctl").length, ab = a && a.getBoundingClientRect();
      return { uns: s.getBoundingClientRect().top + scrollY, ratio: ab && ab.height ? ab.width / ab.height : 1.37, h: ab ? ab.height : 0, rows, wide: document.documentElement.scrollWidth };
    });
    assert.ok(r.uns < 540, `Unsorted starts at ${r.uns} in ${look} at ${w}`); assert.strictEqual(r.rows, 1);
    assert.ok(r.h <= 186 && Math.abs(r.ratio - 1.37) < 0.03, `art ${r.h}px tall, ratio ${r.ratio}`);
    assert.strictEqual(r.wide, w, `nothing sticks out sideways in ${look} at ${w}`);
    if (look !== 'work') assert.ok(await p.evaluate(() => document.querySelector('.dctl').getBoundingClientRect().height < 50), `controls fit on one line in ${look} at ${w}`);
    assert.deepStrictEqual(errs, []); await close();
  }
});

check('phase 2 audit fixes: new deck, importer, camera, trades, tester, life counter', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = {}, w = ms => new Promise(res => setTimeout(res, ms));
    // new deck: tapping a goal keeps the commander search you typed
    window.sf = async () => ({ data: [] }); A.newDeck(); $('#ndQ').value = 'Kraum'; document.querySelector('[data-act=ndBr][data-v="3"]').click(); out.ndQ = $('#ndQ').value; closeSheet(); UI.nd = null;
    // CSV import: two printings with a foil, then a second import of another printing keeps the first one as main
    const pr = (set, cn) => ({ name: 'Sol Ring', set, collector_number: cn, id: set + cn, type_line: 'Artifact', oracle_text: '', color_identity: [], mana_cost: '{1}', cmc: 1, legalities: { commander: 'legal' }, image_uris: { small: '', normal: '', art_crop: '' }, prices: { usd: '1' } });
    window.sf = async (u, b) => ({ data: b && b.identifiers ? b.identifiers.map(i => i.name ? pr('c21', '125') : pr(i.set, i.collector_number)) : [] });
    await importList('Name,Set code,Collector number,Foil,Quantity\nSol Ring,c21,125,normal,2\nSol Ring,cmr,472,foil,1', 'coll', '');
    await importList('Name,Set code,Collector number,Foil,Quantity\nSol Ring,2xm,270,foil,1', 'coll', '');
    out.imp = [owned('Sol Ring'), prtKey(prtOf('Sol Ring')), pxOf('Sol Ring').map(g => [prtKey(g.p), g.q, g.f]), foilQ('Sol Ring')]; closeSheet();
    // trade undo puts printings and foils back exactly
    const t = TR(); t.give = { 'Sol Ring': 4 }; t.get = {}; trApply(); out.gone = [owned('Sol Ring'), pxOf('Sol Ring').length]; trUndoGo();
    out.back = [owned('Sol Ring'), pxOf('Sol Ring').map(g => [prtKey(g.p), g.q, g.f]), foilQ('Sol Ring')];
    // camera: closing the scanner before the camera starts turns it off
    let stopped = 0, go; navigator.mediaDevices.getUserMedia = () => new Promise(res => { go = () => res({ getTracks: () => [{ stop: () => stopped++ }] }) });
    const sp = scOpen('coll'); await w(50); scClose(); go(); await sp; out.cam = [stopped, SC.stream];
    // tester: a transforming card can't be played as its back from the hand; a modal one can
    CARDS['Delver of Secrets // Insectile Aberration'] = { n: 'Delver of Secrets // Insectile Aberration', t: 'Creature — Human Wizard // Creature — Human Insect', mc: '{U}', cmc: 1, o: '', ci: ['U'], img: 'a', img2: 'b', ly: 'transform', lg: 'legal' };
    CARDS['Shatterskull Smashing // Shatterskull, the Hammer Pass'] = { n: 'Shatterskull Smashing // Shatterskull, the Hammer Pass', t: 'Sorcery // Land', mc: '{X}{R}{R}', cmc: 2, o: '', ci: ['R'], img: 'a', img2: 'b', ly: 'modal_dfc', lg: 'legal' };
    const d = deck(); d.cards.push({ n: 'Delver of Secrets // Insectile Aberration', q: 1, s: 'u' }, { n: 'Shatterskull Smashing // Shatterskull, the Hammer Pass', q: 1, s: 'u' }); save();
    A.test(); await w(50); const back = n => { const c = T.lib.concat(T.hand).find(c => c.n === n); T.hand.push(...T.lib.splice(T.lib.indexOf(c), T.lib.includes(c) ? 1 : 0)); tHandSheet(c.id); return /(Play|Cast) (Insectile Aberration|Shatterskull, the Hammer Pass)/.test($('#sheet').textContent) };
    out.dfc = [back('Delver of Secrets // Insectile Aberration'), back('Shatterskull Smashing // Shatterskull, the Hammer Pass')]; closeSheet();
    // life counter: damage already dealt follows "Has partners?" and "Make it one"
    location.hash = 'play'; route(); A.qStart({ dataset: { n: '2' } }); await w(200); closeSheet();
    const L = S.live, me = L.players[0], opp = L.players[1];
    A.cdInc({ dataset: { pid: me.pid, from: opp.pid } }); A.cdInc({ dataset: { pid: me.pid, from: opp.pid } });
    A.livePartner({ dataset: { pid: me.pid, o: opp.pid } }); out.split = { ...me.cd };
    A.livePartner({ dataset: { pid: me.pid, o: opp.pid } }); out.one = { ...me.cd }; out.oppId = opp.pid; closeSheet();
    return out;
  });
  assert.strictEqual(r.ndQ, 'Kraum');
  assert.deepStrictEqual(r.imp, [4, 'c21125', [['cmr472', 1, 1], ['2xm270', 1, 1]], 2]);
  assert.deepStrictEqual(r.gone, [0, 0]); assert.deepStrictEqual(r.back, [4, [['cmr472', 1, 1], ['2xm270', 1, 1]], 2]);
  assert.deepStrictEqual(r.cam, [1, null], 'the late camera is turned off');
  assert.deepStrictEqual(r.dfc, [false, true]);
  assert.deepStrictEqual(r.split, { [r.oppId + '#0']: 2 }); assert.deepStrictEqual(r.one, { [r.oppId]: 2 });
  assert.deepStrictEqual(errs, []); await close();
});

check('partial or broken backups never break the app', async () => {
  for (const txt of ['{"v":1,"decks":[]}', '{"v":1,"decks":[{"id":"x","name":"Old","cards":[{"n":"Opt"},null]}],"games":[{"id":"g"}],"coll":null}', 'not a backup']) {
    const { p, errs, close } = await open();
    const r = await p.evaluate(async txt => {
      A.importOpen(); $('#imp').value = txt; await A.importGo(); const bad = [];
      for (const h of ['decks', 'deck', 'simulate', 'collection', 'play', 'trade', 'setup', 'packages']) { try { UI.deck = (S.decks[0] || {}).id; location.hash = h; route() } catch (e) { bad.push(h + ': ' + e.message) } }
      return { bad, decks: S.decks.map(d => d.name) };
    }, txt);
    assert.deepStrictEqual(r.bad, [], txt);
    if (txt === 'not a backup') assert.deepStrictEqual(r.decks, ['Desert slinger'], 'a broken backup leaves your data alone');
    assert.deepStrictEqual(errs, [], txt); await close();
  }
});

check('design pass: single rows in At work, roomy life counter, tapped card button', async () => {
  // At work: rows in a list show one line between them, never two
  { const { p, errs, close } = await open({ look: 'work' });
    const gaps = await p.evaluate(() => { A.deckMenu(); const rows = [...document.querySelectorAll('#sheet .list > *')]; const px = (e, k) => parseFloat(getComputedStyle(e)[k]) || 0;
      return rows.slice(1).map((e, i) => px(rows[i], 'borderBottomWidth') + px(e, 'borderTopWidth')) });
    assert.ok(gaps.length > 5, 'the deck menu has rows'); assert.ok(gaps.every(g => g === 1), `lines between rows: ${gaps}`);
    assert.deepStrictEqual(errs, []); await close(); }
  // hero: Set commander only shows for a deck without one; it lives in the Menu otherwise
  { const { p, errs, close } = await open();
    const r = await p.evaluate(() => { const has = !!document.querySelector('.dhead [data-act=setCmd]'); A.deckMenu(); const inMenu = !!document.querySelector('#sheet [data-act=setCmd]'); closeSheet();
      deck().cmd = []; rerender(); return { has, inMenu, empty: !!document.querySelector('[data-act=setCmd]') } });
    assert.deepStrictEqual(r, { has: false, inMenu: true, empty: true }); assert.deepStrictEqual(errs, []); await close(); }
  // life counter: 5 and 6 players with damage chips, poison and monarch never cover the life total
  for (const look of ['plain', 'R', 'A', 'work']) for (const n of [5, 6]) {
    const { p, errs, close } = await open({ look }); await p.setViewportSize({ width: 390, height: 844 });
    const bad = await p.evaluate(async n => {
      location.hash = 'play'; route(); A.qStart({ dataset: { n: String(n) } }); await new Promise(r => setTimeout(r, 200)); closeSheet();
      S.live.players.forEach((pl, i) => { S.live.players.filter(x => x !== pl).slice(0, 3).forEach((q, j) => pl.cd[q.pid] = 5 + j * 4); pl.poison = 4; pl.f = { monarch: i % 2 === 0 } }); drawLive();
      const box = e => { const b = e.getBoundingClientRect(); return b }, hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return [...document.querySelectorAll('#live .pan')].filter(pan => { const rg = document.createRange(); rg.selectNodeContents(pan.querySelector('.life')); const life = rg.getBoundingClientRect();
        const cdc = pan.querySelector('.cdc'), pb = pan.querySelector('.pbtns'), z = getComputedStyle(pan.querySelector('.zone')).backgroundColor;
        return !cdc || hit(life, box(cdc)) || hit(life, box(pb)) || life.top < box(pan).top || !/rgba\(0, 0, 0, 0\)|transparent/.test(z) }).length;
    }, n);
    assert.strictEqual(bad, 0, `${bad} of ${n} life totals covered in ${look}`); assert.deepStrictEqual(errs, []); await close();
  }
  // tester: the options button on a tapped card stays big enough and a tap there hits it, not the card; in a pile that's the card in front
  for (const [desk, art] of [[false, 'w'], [false, 't'], [true, 'w'], [true, 't']]) {
    const { p, errs, close } = await open({ desk });
    const r = await p.evaluate(async art => {
      A.test(); await new Promise(r => setTimeout(r, 100)); S.tArt = art; T.phase = 'play'; T.bf = ['Forest', 'Forest', 'Sol Ring', 'Mountain'].map((n, i) => ({ id: 'tb' + i, n, tapped: true, ctr: 0, cs: {} })); drawTest();
      return [...document.querySelectorAll('#test .tc.tap')].filter(e => { const st = e.closest('.tstk'); return !st || [...st.querySelectorAll('.tc')].pop() === e }).map(e => {
        e.scrollIntoView({ block: 'center' }); const m = e.querySelector('.tmore').getBoundingClientRect(), x = m.left + m.width / 2, y = m.top + m.height / 2, on = (a, b) => { const at = document.elementFromPoint(a, b); return !!(at && at.closest('.tmore') && at.closest('.tc') === e) }, far = (dx, dy) => { let k = 0; while (k < 40 && on(x + dx * k, y + dy * k)) k++; return k };
        /* the part that reacts to a tap, which is bigger than what you see */
        return { w: far(-1, 0) + far(1, 0) - 1, h: far(0, -1) + far(0, 1) - 1, hit: on(x, y) };
      });
    }, art);
    assert.strictEqual(r.length, 3, 'three cards in front'); for (const x of r) { assert.ok(x.w >= 26 && x.h >= 26, `tapped card button is ${x.w}x${x.h} (${desk ? 'computer' : 'phone'}, ${art})`); assert.ok(x.hit, 'a tap lands on the button') } assert.deepStrictEqual(errs, []); await close();
  }
});

check('scanner: the scanned list has room, keeps its place and opens full height', async () => {
  for (const look of ['A', 'plain', 'work']) {
    const { p, errs, close } = await open({ look }); await p.setViewportSize({ width: 390, height: 844 });
    const r = await p.evaluate(async () => {
      navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); scOpen(deck().id); await new Promise(r => setTimeout(r, 100));
      SC.list = ['Sol Ring', 'Arcane Signet', 'Cultivate', 'Opt', 'Ponder', 'Island', 'Mountain', 'Lotus Cobra', 'Rhystic Study', "Akroma's Will"].map(n => ({ n, q: 1 }));
      SC.res = 'Bojuka Bog'; SC.resAdded = true; SC.prtState = 'reading'; scDraw();
      const L = () => document.querySelector('#scan .sc-list'); const h = L().clientHeight; L().scrollTop = 150; const at = L().scrollTop; scDraw(); const kept = L().scrollTop === at && at > 0;
      const title = document.querySelector('#scan .sc-top b').clientWidth;
      A.scBig(); const big = [SC.big, $('#scan').classList.contains('big'), L().clientHeight];
      A.scBig(); const back = SC.big; scClose(); return { h, kept, title, big, back };
    });
    assert.ok(r.h >= 160, `list is ${r.h}px tall in ${look}`); assert.ok(r.kept, 'the list keeps its scroll place when the scanner updates');
    assert.ok(r.title > 120, 'the deck name shows at the top'); assert.ok(r.big[0] && r.big[1] && r.big[2] > 400, `Show all opens the list: ${r.big}`); assert.strictEqual(r.back, false);
    assert.deepStrictEqual(errs, []); await close();
  }
});

check('sorting: impulse draw counts as Draw and goad-all as Mass Disruption, old decks updated', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => {
    const d = deck(); d.sections.push({ id: 'cadv', name: 'Card Advantage', target: 10, q: 'otag:draw', qAuto: 1 }, { id: 'mold', name: 'Mass Disruption', target: 6, q: OLD_MASSQ2 });
    d.sections.push({ id: 'dold', name: 'Draw', target: 12, q: DRAWQ_PARA }); delete S.qFix104; delete S.qFix1044; norm(); const sec = id => d.sections.find(x => x.id === id).q;
    const rx = q => [...q.matchAll(/o:\/([^/]+)\//g)].map(m => new RegExp(m[1], 'i'));
    const capstone = 'Exile cards from the top of your library until you exile cards with total mana value 4 or greater. You may cast any number of spells from among them without paying their mana costs.';
    const taunt = 'Goad all creatures your opponents control. Until your next turn, those creatures can\'t block.';
    const dr = rx(DRAWQ);
    return { cadv: sec('cadv') === DRAWQ && sec('dold') === DRAWQ && !/paradigm/.test(DRAWQ), mold: sec('mold') === MASSQ, std: STD().find(x => x.name === 'Draw').q === DRAWQ,
      capstone: dr.every(x => x.test(capstone)), taunt: rx(MASSQ).some(x => x.test(taunt)), syn: TAGSYN.some(([re, q]) => re.test('mass disruption') && q === MASSQ) };
  });
  assert.deepStrictEqual(r, { cadv: true, mold: true, std: true, capstone: true, taunt: true, syn: true }); assert.deepStrictEqual(errs, []); await close();
});

check('draw rating: Paradigm spells that draw are engines, others are not draw', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => {
    const P = '\nParadigm (Then exile this spell. After you first resolve a spell with this name, you may cast a copy of it from exile without paying its mana cost at the beginning of each of your first main phases.)';
    const add = (n, o, cmc) => CARDS[n] = { n, t: 'Sorcery — Lesson', mc: '', cmc, o: o + P, ci: ['R'], lg: 'legal' };
    add('Decorum Dissertation', 'Target player draws two cards and loses 2 life.', 4);
    add('Improvisation Capstone', 'Exile cards from the top of your library until you exile cards with total mana value 4 or greater. You may cast any number of spells from among them without paying their mana costs.', 7);
    add('Germination Practicum', 'Put two +1/+1 counters on each creature you control.', 5);
    CARDS["Night's Whisper"] = { n: "Night's Whisper", t: 'Sorcery', mc: '{1}{B}', cmc: 2, o: 'You draw two cards and you lose 2 life.', ci: ['B'], lg: 'legal' };
    const k = n => { const x = drawAuto(n); return x ? x.k + x.r : null };
    return [k('Decorum Dissertation'), k('Improvisation Capstone'), k('Germination Practicum'), k("Night's Whisper")];
  });
  assert.deepStrictEqual(r, ['e2', 'e1.5', null, 'b2']); assert.deepStrictEqual(errs, []); await close();
});

check('card velocity: changing a rating keeps the card in place', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => {
    const d = deck(); ['Phyrexian Arena', 'Night\'s Whisper', 'Harmonize', 'Painful Truths', 'Sign in Blood', 'Read the Bones', 'Divination', 'Concentrate'].forEach((n, i) => {
      CARDS[n] = { n, t: i ? 'Sorcery' : 'Enchantment', mc: '', cmc: 3, o: i ? 'You draw ' + ['two', 'three'][i % 2] + ' cards.' : 'At the beginning of your upkeep, you draw a card and you lose 1 life.', ci: ['B'], lg: 'legal' };
      d.cards.push({ n, q: 1, s: 'u' }) }); save(); UI.drawAll = true;
    drawSheet(d.sections.find(x => /draw/i.test(x.name)).id);
    const B = () => $('#sheet .body'), order = () => [...B().querySelectorAll('[data-act=drawSet][data-v=A]')].map(x => x.dataset.n);
    const before = order(), n = before[Math.floor(before.length / 2)];
    const btn = () => [...B().querySelectorAll('[data-act=drawSet][data-v=H]')].find(x => x.dataset.n === n);
    btn().scrollIntoView({ block: 'center' }); const y0 = btn().getBoundingClientRect().top; btn().click();
    const y1 = btn().getBoundingClientRect().top, same = JSON.stringify(order()) === JSON.stringify(before), set = deck().drawOv[n];
    closeSheet(); drawSheet(UI.drawBack); const resorted = order()[0] === n || JSON.stringify(order()) !== JSON.stringify(before); closeSheet();
    return { moved: Math.abs(y1 - y0), same, set, resorted, many: before.length };
  });
  assert.ok(r.many >= 6, `${r.many} cards in the list`); assert.ok(r.moved < 2, `the card moved ${r.moved}px`); assert.ok(r.same, 'order kept'); assert.strictEqual(r.set, 'H'); assert.ok(r.resorted, 'reopening sorts again');
  assert.deepStrictEqual(errs, []); await close();
});

check('a card can count as a different mana value in a deck', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => {
    const d = deck(); CARDS['Blasphemous Act'] = { n: 'Blasphemous Act', t: 'Sorcery', mc: '{8}{R}', cmc: 9, o: 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.', ci: ['R'], lg: 'legal' };
    d.cards.push({ n: 'Blasphemous Act', q: 1, s: 'u' }); save(); rerender();
    const avg = () => main(d).filter(c => !/Land/.test(card(c.n).t)).reduce((a, c) => a + cmcD(d, c.n) * c.q, 0);
    const before = { avg: avg(), mv: mvOf('Blasphemous Act'), lands: (landCurve(d) || {}).n };
    cardSheet('Blasphemous Act'); const minus = () => document.querySelector('[data-act=mvStep][data-v="-1"]');
    for (let i = 0; i < 8; i++) minus().click();
    const after = { avg: avg(), mv: mvOf('Blasphemous Act'), lands: (landCurve(d) || {}).n, set: d.mv && d.mv['Blasphemous Act'], shown: /Counts as 1/.test($('#sheet').textContent), ramp: /mana with ramp/.test($('#sheet').textContent) };
    curveSheet(1); const inCurve = /Blasphemous Act/.test($('#sheet').textContent) && /counts as 1, printed 9/.test($('#sheet').textContent);
    cardSheet('Blasphemous Act'); document.querySelector('[data-act=mvReset]').click(); const reset = !d.mv && mvOf('Blasphemous Act') === 9;
    // a broken stored value is cleaned up
    d.mv = { 'Sol Ring': 'x', 'Blasphemous Act': 1 }; normShape(); const clean = JSON.stringify(d.mv);
    closeSheet(); return { before, after, inCurve, reset, clean };
  });
  assert.strictEqual(r.before.mv, 9); assert.strictEqual(r.after.mv, 1); assert.strictEqual(r.after.set, 1); assert.strictEqual(r.before.avg - r.after.avg, 8);
  assert.ok(r.after.shown && !r.after.ramp, 'the card sheet says what it counts as'); assert.ok(r.inCurve, 'the curve lists it at 1');
  assert.ok(r.reset, 'Use printed puts it back'); assert.strictEqual(r.clean, '{"Blasphemous Act":1}'); assert.deepStrictEqual(errs, []); await close();
});

check('keepable hand chance: matches exact math and updates after a swap', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => {
    const d = deck(); while (cnt(main(d)) < 99) d.cards.push({ n: 'Island', q: 1, s: 'u' });
    const isL = n => /Land/.test(frontOf(card(n).t || '')); const pool = keepPool(d), N = pool.length, L = pool.filter(isL).length;
    const C = (n, k) => { if (k < 0 || k > n) return 0; let x = 1; for (let i = 1; i <= k; i++) x = x * (n - k + i) / i; return x };
    const exact = (a, b) => { let x = 0; for (let k = a; k <= b; k++) x += C(L, k) * C(N - L, 7 - k) / C(N, 7); return x };
    const rule = { ...keepOf(d), early: 0, need: 'none', cmd: false, req: [], cz: false }; const sim = keepSim(d, rule, 1500).p, ex = exact(rule.minL, rule.maxL);
    const a = keepChance(d).p; const isl = d.cards.find(c => c.n === 'Island'); isl.q -= 7; d.cards.push({ n: 'Opt', q: 7, s: 'u' }); const b = keepChance(d).p;
    return { gap: Math.abs(sim - ex), a, b };
  });
  assert.ok(r.gap < 0.03, `simulation is ${r.gap} away from the exact chance`); assert.notStrictEqual(r.a, r.b, 'swapping lands for spells changes the chance');
  assert.deepStrictEqual(errs, []); await close();
});

check('opening hand: MDFCs with a land side count as lands when the hand is short', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    CARDS['Shatterskull Smashing // Shatterskull, the Hammer Pass'] = { n: 'Shatterskull Smashing // Shatterskull, the Hammer Pass', t: 'Sorcery // Land', mc: '{X}{R}{R} // ', cmc: 2, o: 'Shatterskull Smashing deals X damage... // As Shatterskull, the Hammer Pass enters, you may pay 3 life. If you don\'t, it enters tapped.\n{T}: Add {R}.', ci: ['R'], ly: 'modal_dfc', lg: 'legal' };
    CARDS['Bonecrusher Giant // Stomp'] = { n: 'Bonecrusher Giant // Stomp', t: 'Creature — Giant // Instant — Adventure', mc: '{2}{R} // {1}{R}', cmc: 3, o: '', ci: ['R'], ly: 'adventure', lg: 'legal' };
    const d = deck(), r = { ...keepOf(d), minL: 2, maxL: 5, early: 0, need: 'none', cmd: false, req: [] };
    const S1 = 'Shatterskull Smashing // Shatterskull, the Hammer Pass';
    const short = handCheck(['Island', S1, 'Opt', 'Ponder', 'Sol Ring', 'Cultivate', 'Lightning Bolt'], r, d);
    const full = handCheck(['Island', 'Mountain', S1, 'Opt', 'Ponder', 'Sol Ring', 'Cultivate'], r, d);
    const adv = handCheck(['Island', 'Bonecrusher Giant // Stomp', 'Opt', 'Ponder', 'Sol Ring', 'Cultivate', 'Lightning Bolt'], r, d);
    // the curve plays the MDFC as a land when there's no land left in hand
    A.test(); await new Promise(res => setTimeout(res, 100)); T.hand = [{ id: 'z1', n: S1 }, { id: 'z2', n: 'Opt' }]; T.drops = 0; const cv = tCurve(2);
    return { short: [short.lands, short.md, short.ok], full: [full.lands, full.md], adv: [adv.lands, adv.ok], note: cv[0].note || '' };
  });
  assert.deepStrictEqual(r.short, [2, 1, true]); assert.deepStrictEqual(r.full, [2, 0]); assert.deepStrictEqual(r.adv, [1, false]);
  assert.match(r.note, /land side/); assert.deepStrictEqual(errs, []); await close();
});

check('QA: sections save, names match and themes search for the right thing', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = {}, w = ms => new Promise(res => setTimeout(res, ms)), d = deck();
    // the section editor saves from the deck page and from Setup, even with other boxes on the page behind it
    A.editSecs(); const box = document.querySelector('#sheet .secbox'); $('.n', box).value = 'My ramp'; $('.t', box).value = '13'; A.edSave(); await w(50); out.sec = [d.sections[0].name, d.sections[0].target]; closeSheet();
    location.hash = 'setup'; route(); await w(50); A.editTemplate(); const b2 = document.querySelector('#sheet .secbox'); $('.t', b2).value = '14'; A.edSave(); out.tmpl = S.template[0].target; closeSheet();
    // names: slashes, accents and curly apostrophes
    const mk = (n, x) => CARDS[n] = { n, t: 'Instant', mc: '{1}', cmc: 1, o: '', ci: [], img: '', p: 1, lg: 'legal', ...x };
    ['Wear // Tear', 'Lim-Dûl the Necromancer', "Assassin's Trophy", 'Fire // Ice'].forEach(n => mk(n)); const ix = lowerIndex();
    out.names = ['Wear / Tear', 'Lim-Dul the Necromancer', 'Assassin’s Trophy', 'Fire/Ice', 'wear'].map(n => (idxGet(ix, n) || {}).n);
    // themes: never a keyword Scryfall doesn't know, which would match every card
    const raws = n => autoQueries(n).map(q => q.raw); out.vamp = raws('Vampires').includes('t:vampire') && raws('Vampire Kindred').includes('t:vampire') && raws('Zombies').includes('t:zombie');
    out.kw = ['Vampires', 'Stax', 'Curses', 'Vehicles', 'Big mana', 'Clues', 'Pirates', 'Dinosaurs'].flatMap(raws).filter(q => { const m = /keyword:"([^"]+)"/.exec(q); return m && !KWS.has(m[1]) }); out.flying = raws('Flying').includes('keyword:"flying"');
    // the one-time fix clears bad searches everywhere
    delete S.qFix106; d.themes = [{ name: 'Vampires', q: 'keyword:"vampires"', ok: 1 }, { name: 'Flyers', q: 'keyword:"flying"', ok: 1 }]; d.sections[1].q = 'otag:ramp'; S.template[1].q = 'otag:finisher'; S.packages.push({ id: 'pk1', name: 'r', type: 'scryfall', q: 'otag:ramp mv=2', cards: [] }, { id: 'pk2', name: 't', type: 'scryfall', q: 'otag:token-generator', cards: [] });
    norm(); const pk = id => S.packages.find(x => x.id === id).q; out.fix = [d.themes[0].q, d.themes[1].q, d.sections[1].q === RAMPQ, S.template[1].q === WINQ, pk('pk1') === RAMPQ + ' mv=2', pk('pk2') === TOKQ];
    // long combined searches go out in parts of at most 1,000 characters
    const asked = []; window.sf = async u => { asked.push(decodeURIComponent(u.split('q=')[1])); return { data: [] } }; await search('(' + TARGQ + ' or ' + MASSQ + ') id<=urg f:commander'); out.parts = [asked.length > 1, Math.max(...asked.map(q => q.length)) <= 1000];
    out.big = [moneyT(1986.2), moneyT(12.5), money(1986.2)]; out.wubrg = wubrg(['G', 'W', 'R']).join('');
    // Scryfall says it skipped a word: the player hears about it once
    qWarn({ warnings: ['Invalid expression “keyword:zzz” was ignored. Unknown keyword “zzz”.'] }); out.warn = document.body.innerText.includes('Scryfall skipped part of that search');
    return out;
  });
  assert.deepStrictEqual(r.sec, ['My ramp', 13]); assert.strictEqual(r.tmpl, 14);
  assert.deepStrictEqual(r.names, ['Wear // Tear', 'Lim-Dûl the Necromancer', "Assassin's Trophy", 'Fire // Ice', 'Wear // Tear']);
  assert.ok(r.vamp, 'creature type themes search for the type'); assert.deepStrictEqual(r.kw, []); assert.ok(r.flying);
  assert.deepStrictEqual(r.fix, ['', 'keyword:"flying"', true, true, true, true]); assert.deepStrictEqual(r.parts, [true, true]);
  assert.deepStrictEqual(r.big, ['$1,986', '$12.50', '$1,986.20']); assert.strictEqual(r.wubrg, 'WRG'); assert.ok(r.warn);
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(!/['(]otag:(finisher|token-generator)[^':]/.test(src.replace(/const M=\{[^}]*\}/, '')), 'no search uses a tag Scryfall dropped');
  assert.deepStrictEqual(errs, []); await close();
});

check('QA: commanders, pasted answers, fill, imports and delete questions', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = {}, w = ms => new Promise(res => setTimeout(res, ms)), d = deck(), sh = () => $('#sheet');
    const mk = (n, x) => CARDS[n] = { n, t: 'Legendary Creature — Human', mc: '{1}', cmc: 1, o: '', ci: [], img: '', p: 1, lg: 'legal', ...x };
    // changing commander: one that can't pair takes the spot, partners sit together
    mk('Solo Queen'); mk('Pal One', { o: 'Partner' }); mk('Pal Two', { o: 'Partner' }); const old = d.cmd[0];
    A.setCmd(); pick('Solo Queen'); out.solo = d.cmd.slice(); pick('Pal One'); pick('Pal Two'); out.pals = d.cmd.slice(); out.chips = sh().querySelectorAll('.chip.on[data-act=pick]').length; d.cmd = [old]; closeSheet();
    // Claude's answer: bullets, numbers, bold and reasons after the name
    ['Swords to Plowshares', 'Sol Ring', 'Krenko, Mob Boss', 'Path to Exile'].forEach(n => mk(n, { t: 'Instant' })); window.sf = async () => ({ data: [] });
    A.pasteOpen({ dataset: { sid: 'u' } }); $('#pasteT').value = 'Here you go!\n\n**CARDS TO ADD**\n1. **Swords to Plowshares**: cheap removal\n- Sol Ring - fast mana\n* Krenko, Mob Boss (makes goblins)\n• Path to Exile\n\n**CARDS TO CUT**\n- Opt'; await A.pasteGo({ dataset: { sid: 'u' } }); await w(100);
    out.paste = ['Swords to Plowshares', 'Sol Ring', 'Krenko, Mob Boss', 'Path to Exile'].filter(n => d.cards.some(c => c.n === n)).length; out.opt = d.cards.some(c => c.n === 'Opt'); closeSheet();
    // filling from the collection never shows search code or runs off the side
    location.hash = 'deck'; route(); S.coll = { 'Path to Exile': 1 }; const s = d.sections.find(s => /Target|Removal/.test(s.name)); await fillMine(s.id); await w(50); const b = sh().querySelector('.body'); out.mine = [/otag|o:\//.test(b.innerText), b.scrollWidth <= b.clientWidth + 1, /Add top 0/.test(b.innerText)]; closeSheet();
    // importing: switching to Replace keeps the chosen file
    A.collImport(); const dt = new DataTransfer(); dt.items.add(new File(['1 Sol Ring'], 'c.txt')); $('#ciF').files = dt.files; A.ciMode({ dataset: { v: 'replace' } }); out.file = $('#ciF').files.length; UI.ciMode = 'add'; closeSheet();
    // deleting a package or a game asks first
    S.packages.push({ id: 'pkx', name: 'Mine', type: 'custom', cards: ['Sol Ring'] }); S.games.push({ id: 'gx', date: '2026-12-01', players: [{ pid: 'me', deck: '' }], winner: 'me' });
    A.pkgDelAsk({ dataset: { id: 'pkx' } }); out.pk = [S.packages.some(x => x.id === 'pkx')]; sh().querySelector('[data-act=pkgDel]').click(); out.pk.push(S.packages.some(x => x.id === 'pkx'));
    A.gameDelAsk({ dataset: { id: 'gx' } }); out.gm = [S.games.some(x => x.id === 'gx')]; sh().querySelector('[data-act=gameDel]').click(); out.gm.push(S.games.some(x => x.id === 'gx')); closeSheet();
    // What's new gives each change its own line
    A.news(); const newest = document.querySelector('#sheet .rn').textContent; out.news = NEWS[0][2].every(x => newest.includes(x)); closeSheet();
    // a button that can't be used looks it
    const x = document.createElement('button'); x.disabled = true; document.body.append(x); out.dim = +getComputedStyle(x).opacity < .6; x.remove();
    // opening hand: a card you count as cheaper isn't cheap on turn 1
    mk('Big Act', { t: 'Sorcery', cmc: 9 }); d.cards.push({ n: 'Big Act', q: 1, s: 'u' }); d.mv = { 'Big Act': 1 }; location.hash = 'deck'; route(); out.early = [mvOf('Big Act'), mvEarly('Big Act')];
    return out;
  });
  assert.deepStrictEqual(r.solo, ['Solo Queen']); assert.deepStrictEqual(r.pals, ['Pal One', 'Pal Two']); assert.strictEqual(r.chips, 2);
  assert.strictEqual(r.paste, 4, 'every card in the answer is added'); assert.ok(r.opt, 'cards to cut are left alone');
  assert.deepStrictEqual(r.mine, [false, true, false]); assert.strictEqual(r.file, 1); assert.deepStrictEqual(r.pk, [true, false]); assert.deepStrictEqual(r.gm, [true, false]);
  assert.ok(r.news); assert.ok(r.dim); assert.deepStrictEqual(r.early, [1, 9]); assert.deepStrictEqual(errs, []); await close();
});

check('pasting a deck list: a basic on every line counts each time, and the clipboard button says what to do', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  // a whole list the way some sites copy it: every basic on its own line
  const list = ["1 Muad'Dib, Prophet Foretold", ...Array.from({ length: 45 }, (x, i) => '1 Test Card ' + String.fromCharCode(65 + i % 26) + (i > 25 ? 'x' : '')), ...Array(7).fill('1 Mountain'), ...Array(2).fill('1 Forest'), '1 Island', '1 Island'].join('\n');
  const r = await p.evaluate(async list => {
    const o = {}, d = deck(), w = ms => new Promise(res => setTimeout(res, ms)), mk = (n, t) => CARDS[n] = CARDS[n] || { n, t, mc: '', cmc: 0, o: '', ci: [], img: '', p: 0, lg: 'legal' };
    window.sf = async () => ({ data: [] }); mk('Forest', 'Basic Land — Forest'); parseList(list).forEach(x => mk(x.n, 'Artifact'));
    const count = () => ['Mountain', 'Forest', 'Island'].map(n => d.cards.filter(c => c.n === n).reduce((a, c) => a + c.q, 0)).join(), paste = async t => { A.pasteOpen({ dataset: { sid: 'u' } }); $('#pasteT').value = t; await A.pasteGo({ dataset: { sid: 'u' } }); await w(30) };
    d.cards = []; await paste(list); o.first = [count(), d.cards.reduce((a, c) => a + c.q, 0)]; o.says = $('#sheet').innerText.includes('Added 56 to') && $('#sheet').innerText.includes('7 Mountain');
    await paste(list); o.again = count(); await paste('1 Mountain\n1 Mountain\n2 Forest'); o.few = count(); closeSheet();
    d.cards = []; await importList(list, 'deck'); await w(30); o.imp = count(); await importList(list, 'deck'); await w(30); o.impAgain = count(); closeSheet(); return o;
  }, list);
  assert.deepStrictEqual(r, { first: ['7,2,2', 56], says: true, again: '7,2,2', few: '9,4,2', imp: '7,2,2', impAgain: '7,2,2' });
  // the clipboard button: it works, it waits for the phone's own Paste button, and it says what to do when it can't
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.evaluate(async () => { closeSheet(); await navigator.clipboard.writeText('1 Mountain\n1 Mountain\n'); A.pasteOpen({ dataset: { sid: 'u' } }) });
  const say = () => p.evaluate(() => [$('#pasteT').value, $('#pasteSay').innerText]), press = () => p.click('#sheet [data-act=pasteClip]');
  await press(); await p.waitForTimeout(150); const c = { ok: await say() };
  await p.evaluate(() => { $('#pasteT').value = 'mine'; navigator.clipboard.readText = () => new Promise((a, b) => { window.__no = b }) }); await press(); await p.waitForTimeout(500); c.wait = (await say())[1];
  await p.evaluate(() => window.__no(new Error('no'))); await p.waitForTimeout(50); c.no = await say();
  assert.deepStrictEqual(c.ok, ['1 Mountain\n1 Mountain\n', 'Pasted 2 lines.']); assert.match(c.wait, /tap the small Paste button/); assert.strictEqual(c.no[0], 'mine', 'what you typed stays'); assert.match(c.no[1], /Press and hold inside the box/);
  assert.deepStrictEqual(errs, []); await close();
});

check('QA: life counter panels stay clear of the turn button, tester land sides', async () => {
  for (const look of ['R', 'plain']) {
    const { p, errs, close } = await open({ look });
    const bad = await p.evaluate(async () => {
      const w = ms => new Promise(res => setTimeout(res, ms)), out = []; location.hash = 'play'; route();
      const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
      for (const n of [2, 3, 4, 5, 6]) for (const table of [false, true]) {
        S.live = null; A.qStart({ dataset: { n: String(n) } }); S.live.table = table; S.live.players.forEach((q, i) => { q.cd = { [S.live.players[(i + 1) % n].pid]: 7 + i }; q.poison = i }); drawLive(); await w(60);
        const hub = [...document.querySelectorAll('.lhub button')].map(e => e.getBoundingClientRect());
        document.querySelectorAll('#live .pan').forEach((pan, i) => ['.pbtns button', '.who', '.cdc span'].forEach(k => pan.querySelectorAll(k).forEach(e => { let q = e.getBoundingClientRect(); if (k === '.who') { const g = document.createRange(); g.selectNodeContents(e); q = g.getBoundingClientRect() } if (hub.some(h => hit(h, q))) out.push(n + (table ? 't' : '') + ' player ' + (i + 1) + ' ' + k) })));
      } return out;
    });
    assert.deepStrictEqual(bad, []); assert.deepStrictEqual(errs, []); await close();
  }
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const w = ms => new Promise(res => setTimeout(res, ms)), out = {};
    // starting a game over asks first
    location.hash = 'play'; route(); A.qStart({ dataset: { n: '4' } }); S.live.players[0].life = 12; S.live.turn = 5; A.liveResetAsk(); out.ask = S.live.players[0].life; document.querySelector('#sheet [data-act=liveReset]').click(); out.reset = [S.live.players[0].life, S.live.turn]; S.live = null; UI.liveOpen = false; closeSheet();
    // the land side of an MDFC uses the land drop and makes mana
    const N = 'Malakir Rebirth // Malakir Mire'; CARDS[N] = { n: N, t: 'Instant // Land', mc: '{B}', cmc: 1, o: '', ci: ['B'], img: 'a', img2: 'b', ly: 'modal_dfc', lg: 'legal', pm: ['B'], fx: [{ n: 'Malakir Rebirth', mc: '{B}', t: 'Instant', o: '' }, { n: 'Malakir Mire', mc: '', t: 'Land', o: '{T}: Add {B}.' }] };
    location.hash = 'deck'; route(); A.test(); await w(60); T.phase = 'play'; T.drops = 0; T.auto = true; T.hand.push({ id: 'zz1', n: N, flip: true }); tMove('zz1', 'bf'); out.drop = T.drops; const c = T.bf.find(c => c.id === 'zz1'); T.mana = {}; tTap(c); await w(20); out.mana = Object.values(T.mana).reduce((a, b) => a + b, 0) || /mana/i.test($('#sheet').innerText || '');
    // milling more cards than are left says how many really went
    T.lib = T.lib.slice(0, 3); tLibSheet(); $('#tN').value = '10'; A.tMill(); out.mill = document.body.innerText.includes('Milled 3'); return out;
  });
  assert.strictEqual(r.ask, 12); assert.deepStrictEqual(r.reset, [40, 1]); assert.strictEqual(r.drop, 1); assert.ok(r.mana); assert.ok(r.mill); assert.deepStrictEqual(errs, []); await close();
});

check('QA: sync keeps edits made during a download, and erasing signs out first', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    // a pretend online database
    const DB = {}, out = {}; let slow = 0; const w = ms => new Promise(res => setTimeout(res, ms)), copy = v => JSON.parse(JSON.stringify(v));
    CL.fb = { A: {}, D: {}, auth: { signOut: async () => { CL.user = null; CL.state = 'off'; CL.meta = null } }, fs: { doc: (D, ...a) => a.join('/'), getDoc: async k => { await w(slow); const v = DB[k]; return { exists: () => !!v, data: () => copy(v) } }, setDoc: async (k, v) => { DB[k] = copy(v) }, deleteDoc: async k => { delete DB[k] }, writeBatch: () => { const ops = []; return { set: (k, v) => ops.push(() => DB[k] = copy(v)), delete: k => ops.push(() => delete DB[k]), commit: async () => { await w(slow); ops.forEach(f => f()) } } }, onSnapshot: () => () => {}, collection: (D, ...a) => a.join('/'), getDocs: async () => ({ docs: [], forEach() {} }) } };
    CL.user = { uid: 'u1', email: 'x@example.com', providerData: [] }; S.syncAt = 0;
    await cloudCheck('start'); clearTimeout(CL.t); await w(20); const online = () => Object.keys(DB).filter(k => /\/c\d+$/.test(k)).sort((a, b) => a.match(/\d+$/) - b.match(/\d+$/)).map(k => DB[k].s).join('');
    // another device changes the deck; this one is edited while that copy downloads
    const o = JSON.parse(online()); o.decks[0].name = 'From the computer'; const str = JSON.stringify(o); Object.keys(DB).forEach(k => delete DB[k]); DB['users/u1/sync/c0'] = { s: str }; DB['users/u1/sync/meta'] = { n: 1, at: Date.now() + 5, dev: 'Mac', size: str.length };
    slow = 120; const run = cloudCheck('wake'); await w(150); S.coll.Forest = 9; save(); clearTimeout(CL.t); await run; out.keep = [S.coll.Forest, CL.state, !$('#sheet').hidden]; slow = 0; closeSheet();
    // erase: signs out, empties this device, leaves the online copy
    await A.cloudUseLocal(); clearTimeout(CL.t); await w(30); await A.reset(); out.erase = [CL.user, S.decks.length, online().includes('Desert slinger')]; return out;
  });
  assert.deepStrictEqual(r.keep, [9, 'conflict', true], 'the edit stays and the app asks which copy to keep');
  assert.deepStrictEqual(r.erase, [null, 0, true]); assert.deepStrictEqual(errs, []); await close();
});

check('scanner: finds tilted and upside-down cards, counts copies once, keeps every printing, speeds', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await p.setViewportSize({ width: 390, height: 844 });
  const r = await p.evaluate(async () => {
    const out = {}, W = 540, H = 960, cam = document.createElement('canvas'); cam.width = W; cam.height = H; const x = cam.getContext('2d', { willReadFrequently: true });
    let sd = 7; const rnd = () => (sd = (sd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    // made-up cards: a dark border, a name bar, an art box of random shapes and a text box
    const cards = Array.from({ length: 40 }, () => { const c = document.createElement('canvas'); c.width = 252; c.height = 352; const z = c.getContext('2d'); z.fillStyle = '#111'; z.fillRect(0, 0, 252, 352); const g = () => `hsl(${rnd() * 360},50%,${15 + rnd() * 70}%)`;
      z.fillStyle = g(); z.fillRect(12, 12, 228, 328); z.save(); z.beginPath(); z.rect(20, 40, 212, 156); z.clip(); for (let i = 0; i < 14; i++) { z.fillStyle = g(); z.beginPath(); z.ellipse(20 + rnd() * 212, 40 + rnd() * 156, 15 + rnd() * 70, 15 + rnd() * 60, rnd() * 3, 0, 7); z.fill() } z.restore();
      z.fillStyle = g(); z.fillRect(20, 214, 212, 110); for (let i = 0; i < 6; i++) { z.fillStyle = g(); z.fillRect(26 + rnd() * 60, 220 + i * 16, 40 + rnd() * 100, 8) } return c });
    const show = (i, o = {}) => { x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#cfc8ba'; x.fillRect(0, 0, W, H); if (i == null) return; const b = cam.box, w = b.w * (o.z || .95); x.translate(b.x + b.w / 2 + (o.x || 0), b.y + b.h / 2 + (o.y || 0)); x.rotate(o.a || 0); x.drawImage(cards[i], -w / 2, -w * 88 / 126, w, w * 88 / 63) };
    const names = cards.map((_, i) => 'Test card ' + i); names.forEach(n => CARDS[n] = { n, t: 'Creature', mc: '', cmc: 1, o: '', ci: [], img: '', p: 1, lg: 'legal' });
    navigator.mediaDevices.getUserMedia = async () => cam.captureStream(20); window.ocrWorker = async () => { throw new Error('no') }; show(null);
    FP.db = { N: 0, names: [], h: [], ids: [], nm: [] }; scOpen('coll'); for (let i = 0; i < 60 && !($('#scV').videoWidth); i++) await wait(50);
    // the fingerprint file, made from the cards lying straight in the frame; two printings of card 5 that look the same
    const real = $('#scV'); cam.box = scVideoRect($('#scan .sc-bar').getBoundingClientRect()); const N = 41, h = new Int32Array(N * 4), f = new Int32Array(4), ids = new Uint8Array(N * 36), nm = new Uint16Array(N);
    const look = i => { show(i, { z: 1 }); const k = 192 / (cam.box.w * 1.4), c = document.createElement('canvas'); c.width = 192; c.height = 264; const z = c.getContext('2d'); z.imageSmoothingQuality = 'high'; z.drawImage(cam, cam.box.x - cam.box.w * .2, cam.box.y - 60 / k, 192 / k, 264 / k, 0, 0, 192, 264); const d = z.getImageData(0, 0, 192, 264).data, L = new Float32Array(192 * 264); for (let q = 0; q < L.length; q++) L[q] = d[q * 4] * .299 + d[q * 4 + 1] * .587 + d[q * 4 + 2] * .114; return fpPose({ L, W: 192, H: 264 }, [96, 60 + cam.box.h * k / 2, cam.box.w * k, cam.box.h * k, 0, 0, 0], f) };
    for (let i = 0; i < N; i++) { const c = i === 40 ? 5 : i; h.set(look(c), i * 4); nm[i] = c; ids.fill(i + 1, i * 36 + 16, i * 36 + 32) } show(null);
    FP.db = { N, names, h, ids, nm }; const asked = []; let slow = 0;
    window.sf = async (u, b) => { asked.push(u); await wait(slow); return { data: b && b.identifiers ? b.identifiers.map(q => ({ id: q.id, name: 'x', set: 's' + parseInt(q.id.slice(0, 2), 16), set_name: 'Set', collector_number: '1', prices: {} })) : [] } };
    const until = async (fn, ms = 5000) => { const t = Date.now(); while (!fn() && Date.now() - t < ms) await wait(30); return !!fn() }, own = i => owned(names[i]);
    // upside down and tilted, wandering in the hand for a while: added once
    slow = 1200; const t0 = Date.now(); const wob = setInterval(() => show(3, { a: Math.PI + .07 + Math.sin(Date.now() / 200) * .03, x: Math.sin(Date.now() / 260) * 12, z: .9 }), 50); out.up = await until(() => own(3)); await wait(900); clearInterval(wob); out.once = own(3);
    // the next card comes while the first printing is still being looked up: both are kept
    show(null); await wait(150); show(8, { a: -.06 }); out.next = await until(() => own(8)); out.early = !S.prt[names[3]] || Date.now() - t0 > 1200; await until(() => S.prt[names[3]] && S.prt[names[8]]); out.prt = [3, 8].map(i => (S.prt[names[i]] || {}).s); slow = 0;
    // the same card again, after it was away
    show(null); await wait(900); show(8, { a: .05 }); out.again = await until(() => own(8) === 2);
    // undo doesn't add it straight back
    A.scUndo(); await wait(900); out.undo = own(8);
    // Show all pauses it, and so does the options pop-up
    A.scBig(); show(12); await wait(700); out.big = own(12); A.scBig(); A.scOpt(); await wait(500); out.opt = own(12);
    $('#sheet [data-act=scSpeed][data-v=fast]').click(); out.speed = [S.scSpeed, scSp().text, $('#sheet [data-act=scSpeed].on').textContent, LOCAL_ONLY.includes('scSpeed')]; $('#sheet [data-act=scOptSet][data-k=sound]').click(); out.sound = S.scSound; closeSheet(); out.after = await until(() => own(12));
    // two printings that look the same: not guessed, saved for later, also when the scanner closes right away
    show(null); await wait(600); slow = 300; show(5); await until(() => own(5)); scClose(); out.later = await until(() => (S.todo || []).some(t => t.kind === 'print' && t.n === names[5])); out.guess = S.prt[names[5]] || null; out.photo = /^data:image/.test((S.todo.find(t => t.n === names[5]) || {}).img || '');
    // foil belongs to the copy it was set on, also when that copy is another printing
    slow = 0; S.coll['Sol Ring'] = 1; S.prt['Sol Ring'] = { id: 'a', s: 'aaa', cn: '1' }; scOpen('coll'); scAddOne('Sol Ring'); scSetPrinting('Sol Ring', { id: 'b', s: 'bbb', cn: '2' }); A.scResFoil(); out.foil = pxOf('Sol Ring').map(g => [g.p.s, g.q, g.f]).concat([[(S.fq || {})['Sol Ring'] || 0]]); scClose();
    return out;
  });
  assert.ok(r.up, 'finds an upside-down card'); assert.strictEqual(r.once, 1, 'a card that stays is added once'); assert.ok(r.next, 'finds the next card'); assert.deepStrictEqual(r.prt, ['s4', 's9'], 'both printings are kept');
  assert.ok(r.again, 'a second copy counts'); assert.strictEqual(r.undo, 1, 'undo stays undone'); assert.ok(!r.big && !r.opt, 'paused by Show all and by the options'); assert.deepStrictEqual(r.speed, ['fast', false, 'Fast', true]); assert.strictEqual(r.sound, false); assert.ok(r.after, 'scans again after the options');
  assert.ok(r.later && r.photo, 'an unclear printing waits in To finish with its photo'); assert.strictEqual(r.guess, null); assert.deepStrictEqual(r.foil, [['bbb', 1, 1], [0]]);
  assert.deepStrictEqual(errs, []); await close();
});

check('QA: EDHREC moved pages, deck links, section targets, recap art and the scanner on short screens', async () => {
  const { p, errs, close } = await open(); await p.setViewportSize({ width: 390, height: 664 });
  const r = await p.evaluate(async () => {
    const out = {}, w = ms => new Promise(res => setTimeout(res, ms)), real = window.fetch, d = deck(), sh = () => $('#sheet'); delete S.noEdh;
    // EDHREC answers some addresses (split cards, partners in the other order) with only the address of the real page
    const pages = { 'cards/wear': { redirect: '/cards/wear-tear' }, 'cards/wear-tear': { similar: [{ name: 'Disenchant', sanitized: 'disenchant' }], container: { json_dict: { cardlists: [] } } }, 'commanders/b-a': { redirect: '/commanders/a-b' }, 'commanders/a-b': { panels: { taglinks: [{ value: 'Storm', slug: 'storm' }] }, container: { json_dict: { cardlists: [] } } }, 'commanders/loop': { redirect: '/commanders/loop' } };
    window.fetch = async (u, o) => { const m = /json\.edhrec\.com\/pages\/(.+)\.json/.exec(String(u)); if (!m) return real(u, o); const j = pages[m[1]]; return { ok: !!j, json: async () => j } };
    out.wear = ((await edhFetch('wear', 'cards') || {}).similar || []).map(x => x.name); const pd = { cmd: ['B', 'A'] }; await edhLoad(pd); out.pair = EDH['B|A'].tags.map(t => t.v); out.loop = await edhFetch('loop');
    // Archidekt and other links explain how to paste the list, and the message stays up long enough to read
    window.fetch = async () => { throw new Error('blocked') }; const say = async u => { try { await linkImport(u) } catch (e) { return e.message } }; out.arch = await say('https://archidekt.com/decks/12/x'); out.other = await say('https://example.com/deck'); window.fetch = real;
    toast(out.arch); await w(3200); out.long = !$('#toast').hidden;
    // a section at its target says so in words, and Unsorted (no target) says nothing
    CARDS['Fill Me'] = { n: 'Fill Me', t: 'Instant', mc: '{R}', cmc: 1, o: '', ci: ['R'], img: '', p: 1, lg: 'legal' }; const s = d.sections[0]; s.target = 0;
    R = { ctx: { k: 'deck', sid: s.id }, cards: [card('Fill Me')], fill: true, started: true, meta: {} }; sheet('x', '<div id="res"></div>'); drawRes(); const none = sh().innerText; s.target = 1; d.cards.push({ n: 'Opt', q: 1, s: s.id }); drawRes(); const met = sh().innerText; s.target = 30; drawRes();
    out.target = [/is at its target|to reach/.test(none), met.includes('is at its target of 1'), !!sh().querySelector('[data-act=fillTarget]:not(:disabled)')]; closeSheet(); R = null;
    // a recap shows the picture of a commander the app is seeing for the first time
    const asked = []; const rim = window.Image; window.Image = function () { const o = { set src(u) { asked.push(u); setTimeout(() => o.onerror && o.onerror()) } }; return o }; window.sf = async () => ({ data: [{ name: 'New Boss', type_line: 'Legendary Creature', oracle_text: '', color_identity: [], mana_cost: '', cmc: 1, legalities: { commander: 'legal' }, prices: {}, image_uris: { normal: 'https://x/normal/boss.jpg', art_crop: 'https://x/art_crop/boss.jpg' } }] });
    await recapRender({ id: 'g', date: '2026-12-19', winner: 'me', players: [{ pid: 'me', deck: d.name }, { pid: 'zz', deck: 'New Boss' }] }); window.Image = rim; out.recap = asked.some(u => /boss/.test(u || ''));
    // scanner: pictures match without the text reader, and the type row stays on screen after a scan
    navigator.mediaDevices.getUserMedia = async () => document.createElement('canvas').captureStream(1); FP.db = { N: 0, names: [], h: [], ids: [], nm: [] }; const oc = window.ocrWorker; window.ocrWorker = async () => { throw new Error('no') };
    scOpen('coll'); await w(300); out.scan = $('#scan .sc-st').innerText; ['Island', 'Opt', 'Ponder'].forEach(n => scFound(n)); await w(200); out.row = $('#scT').getBoundingClientRect().bottom <= innerHeight; scClose(); FP.db = null; window.ocrWorker = oc; return out;
  });
  assert.deepStrictEqual(r.wear, ['Disenchant']); assert.deepStrictEqual(r.pair, ['Storm']); assert.strictEqual(r.loop, null);
  assert.match(r.arch, /Export, copy the text and paste it here/); assert.match(r.other, /paste it here/); assert.ok(r.long, 'long messages stay up');
  assert.deepStrictEqual(r.target, [false, true, true]); assert.ok(r.recap, 'the recap draws a commander looked up just now');
  assert.strictEqual(r.scan, 'Point at a card'); assert.ok(r.row, 'the type-a-name row is on screen'); assert.deepStrictEqual(errs, []); await close();
});

check('undo a removed card, exact printings from pasted lists, trade values by printing and foil, six players', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = {}, w = ms => new Promise(res => setTimeout(res, ms)), d = deck(), undo = () => document.querySelector('#toast button').click(), key = L => JSON.stringify(L.map(c => [c.n, c.q, c.s, c.x || []])), same = x => key(d.cards) === key(JSON.parse(x));
    // Undo puts a card back in the same place, for one card, several, a commander and a tap in a search list
    location.hash = 'deck'; route(); d.cards[0].x = [d.sections[2].id]; const all = JSON.stringify(d.cards), n0 = d.cards[0].n, cmd = d.cmd.slice();
    cardSheet(n0); A.rmCard({ dataset: { n: n0 } }); const gone = !inDeck(d, n0); undo(); out.one = [gone, same(all)];
    UI.sel = new Set(d.cards.slice(0, 3).map(c => c.n)); UI.selDeck = d.id; A.selDel(); const left = JSON.parse(all).length - d.cards.length; undo(); out.many = [left, same(all)]; selEnd();
    A.rmCmd({ dataset: { n: cmd[0] } }); const c0 = d.cmd.length; undo(); out.cmd = [cmd.length - c0, d.cmd.join() === cmd.join()];
    const u = d.cards.find(c => !isBasic(c.n) && !(c.x || []).length); openSearch({ k: 'deck', sid: u.s }, 'Add'); R.cards = [card(u.n)]; R.started = true; drawRes(); pick(u.n); const pg = !inDeck(d, u.n); undo(); out.pick = [pg, same(all)]; closeSheet();
    cardSheet(n0); A.rmCard({ dataset: { n: n0 } }); toast('Something else'); out.plain = !document.querySelector('#toast button'); d.cards = JSON.parse(all);
    // set and number are read in every common format
    out.parse = ['1 Sol Ring (C21) 263', '2x Sol Ring (c21) 0263 *F* [Ramp]', '1 Sol Ring [C21] 263', '1 Sol Ring <263> [C21] (F)', '1 Sol Ring (PLST) C21-263', '1 Sol Ring [C21]', '1 Sol Ring [Ramp]', '1 Sol Ring'].map(l => { const i = parseList(l)[0], g = (i.prs || [])[0]; return i.n + '|' + (g ? g.set + '#' + g.cn : '') + (i.fq ? '|F' : '') });
    const P = { 'c21#263': ['Sol Ring', 2, 0], 'lea#269': ['Sol Ring', 1500, 0], 'cmr#472': ['Sol Ring', 1.5, 9], 'rtr#35': ['Cyclonic Rift', 30, 45] };
    window.sf = async (path, body) => { if (/^\/cards\/collection/.test(path)) return { data: body.identifiers.map(i => { const k = i.set + '#' + i.collector_number, v = P[k] || (!i.set && [i.name, 5, 7]); return v && { id: k, name: v[0], set: i.set || 'xxx', set_name: 'Set', collector_number: i.collector_number || '1', type_line: 'Artifact', oracle_text: '', color_identity: [], mana_cost: '', cmc: 1, legalities: { commander: 'legal' }, prices: { usd: v[1], usd_foil: v[2] || null } } }).filter(Boolean) }; return { data: [] } };
    const show = n => copyGroups(n).map(g => g.q + (g.foil ? 'F' : '') + ' ' + (prtLabel(g.p) || 'any') + ' ' + g.v).join(', ');
    S.coll = {}; S.prt = {}; S.px = {}; S.fq = {}; S.loc = {}; S.tr = {}; delete CARDS['Sol Ring']; delete CARDS['Cyclonic Rift'];
    await importList('2 Sol Ring\n1 Sol Ring (CMR) 472 *F*\n1 Cyclonic Rift (RTR) 35 *F*', 'coll', ''); out.imp = show('Sol Ring');
    await importList('1 Sol Ring (LEA) 269\n1 Cyclonic Rift (C21) 263', 'coll', ''); out.keep = show('Sol Ring'); out.wrong = [show('Cyclonic Rift'), /wasn't found/.test($('#toast').textContent)];
    S.impPrt = false; await importList('1 Sol Ring (C21) 263', 'coll', ''); out.off = show('Sol Ring'); delete S.impPrt;
    const nd = { id: 'nd', name: 'X', cmd: [], themes: [], sections: [], cards: [] }; S.decks.unshift(nd); const od = UI.deck; UI.deck = 'nd'; await importList('1 Sol Ring (C21) 263 *F*', 'deck'); out.deck = [prtLabel(nd.cards[0].prt), nd.cards[0].foil]; S.decks.shift(); UI.deck = od;
    // trades: regular copies count first, a picked foil counts as foil, and the exact copies change hands and come back on Undo
    const t = TR(), ring = copyGroups('Sol Ring'), foil = ring.find(g => g.foil).id; t.have = { 'Sol Ring': 1 }; out.v0 = trVal([['Sol Ring', 1]], 'have'); location.hash = 'trade'; route(); A.trCop({ dataset: { side: 'have', n: 'Sol Ring' } });
    const tap = (id, dd) => [...document.querySelectorAll('[data-act=trCopQ]')].find(b => b.dataset.id === id && b.dataset.d === dd).click(); tap(foil, '1'); tap('any', '-1'); out.v1 = [trVal([['Sol Ring', 1]], 'have'), t.have['Sol Ring']]; closeSheet();
    A.trTo({ dataset: { n: 'Sol Ring', side: 'give' } }); t.get = { 'Cyclonic Rift': 1 }; t.gs = { 'Cyclonic Rift': { p: prtFrom({ id: 'rtr#35', set: 'rtr', set_name: 'RTR', collector_number: '35', prices: { usd: '30', usd_foil: '45' } }), f: 1 } }; rerender(); out.bal = document.querySelector('.trbal b').textContent; out.sum = trSummary();
    t.share = true; CL.user = { uid: 'me' }; out.share = friendCard().trade.have[0]; CL.user = null; t.share = false; const b4 = [show('Sol Ring'), show('Cyclonic Rift')]; trApply(); out.after = [show('Sol Ring'), show('Cyclonic Rift'), t.log[0].give[0][2]]; trUndoGo(); out.undone = [show('Sol Ring'), show('Cyclonic Rift')].join() === b4.join() && t.gs['Cyclonic Rift'].f === 1;
    // taking the last main copy moves the next printing up
    S.coll = { A1: 2 }; S.prt = { A1: { id: 'x', s: 'aa', cn: '1', p: 1 } }; S.px = { A1: [{ p: { id: 'y', s: 'bb', cn: '2', p: 3 }, q: 1, f: 1 }] }; S.fq = {}; takeCopies('A1', [{ ...copyGroups('A1')[0], q: 1 }]); out.up = [show('A1'), owned('A1')];
    // six players around a table: the two at the bottom read it upright, everyone else sees it from their side
    S.live = null; location.hash = 'play'; route(); out.rot = [4, 5, 6].map(n => { S.live = null; A.qStart({ dataset: { n: String(n) } }); S.live.table = true; drawLive(); return [...document.querySelectorAll('#live .pan')].map(e => +e.classList.contains('rot')).join('') }); return out;
  });
  assert.deepStrictEqual(r.one, [true, true]); assert.deepStrictEqual(r.many, [3, true]); assert.deepStrictEqual(r.cmd, [1, true]); assert.deepStrictEqual(r.pick, [true, true]); assert.ok(r.plain, 'an ordinary message has no Undo');
  assert.deepStrictEqual(r.parse, ['Sol Ring|c21#263', 'Sol Ring|c21#263|F', 'Sol Ring|c21#263', 'Sol Ring|c21#263|F', 'Sol Ring|plst#c21-263', 'Sol Ring|c21#', 'Sol Ring|', 'Sol Ring|']);
  assert.strictEqual(r.imp, '2 any 5, 1F CMR #472 9'); assert.strictEqual(r.keep, '2 any 5, 1 LEA #269 1500, 1F CMR #472 9', 'copies you already had keep their printing');
  assert.deepStrictEqual(r.wrong, ['1 RTR #35 30, 1F RTR #35 45', true], 'a number that belongs to another card is not used'); assert.strictEqual(r.off, '3 any 5, 1 LEA #269 1500, 1F CMR #472 9'); assert.deepStrictEqual(r.deck, ['C21 #263', true]);
  assert.strictEqual(r.v0, 5); assert.deepStrictEqual(r.v1, [9, 1]); assert.match(r.bal, /You get \$36\.00 more/); assert.match(r.sum, /Sol Ring \[foil CMR #472\] \(\$9\.00\)/);
  assert.deepStrictEqual([r.share.q, r.share.c.f, r.share.c.pf], [1, 1, 9]); assert.deepStrictEqual(r.after, ['3 any 5, 1 LEA #269 1500', '1 RTR #35 30, 2F RTR #35 45', 9]); assert.ok(r.undone); assert.deepStrictEqual(r.up, ['1F BB #2 3', 1]);
  assert.deepStrictEqual(r.rot, ['1100', '11000', '111100']); assert.deepStrictEqual(errs, []); await close();
});

/* real card text, so the tester's card reading is checked against what's printed */
const TC = {
  Plains: ['Basic Land — Plains', '', '({T}: Add {W}.)', ['W']], Swamp: ['Basic Land — Swamp', '', '({T}: Add {B}.)', ['B']], Mountain: ['Basic Land — Mountain', '', '({T}: Add {R}.)', ['R']], Forest: ['Basic Land — Forest', '', '({T}: Add {G}.)', ['G']],
  'Ancient Tomb': ['Land', '', '{T}: Add {C}{C}. This land deals 2 damage to you.', ['C']], 'Boros Garrison': ['Land', '', "This land enters tapped.\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {R}{W}.", ['R', 'W']],
  'Boros Signet': ['Artifact', '{2}', '{1}, {T}: Add {R}{W}.', ['R', 'W']], 'Sol Ring': ['Artifact', '{1}', '{T}: Add {C}{C}.', ['C']], 'Command Tower': ['Land', '', "{T}: Add one mana of any color in your commander's color identity.", ['W', 'U', 'B', 'R', 'G']],
  'Gilded Lotus': ['Artifact', '{5}', '{T}: Add three mana of any one color.', ['W', 'U', 'B', 'R', 'G']], 'Mana Vault': ['Artifact', '{1}', "This artifact doesn't untap during your untap step.\n{T}: Add {C}{C}{C}.", ['C']],
  'Temple of the False God': ['Land', '', '{T}: Add {C}{C}. Activate only if you control five or more lands.', ['C']], "Gaea's Cradle": ['Legendary Land', '', '{T}: Add {G} for each creature you control.', ['G']],
  'Temple of Triumph': ['Land', '', 'This land enters tapped.\nWhen this land enters, scry 1.\n{T}: Add {R} or {W}.', ['R', 'W']], 'Clifftop Retreat': ['Land', '', 'This land enters tapped unless you control a Mountain or a Plains.\n{T}: Add {R} or {W}.', ['R', 'W']],
  'Chandra, Torch of Defiance': ['Legendary Planeswalker — Chandra', '{2}{R}{R}', '+1: Add {R}{R}.', ['R'], 'Loyalty 4'], 'The Eldest Reborn': ['Enchantment — Saga', '{4}{B}', '(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — Each opponent sacrifices a creature or planeswalker.\nII — Each opponent discards a card.\nIII — Put target creature or planeswalker card from a graveyard onto the battlefield under your control.', []],
  Triskelion: ['Artifact Creature — Construct', '{6}', 'This creature enters with three +1/+1 counters on it.\nRemove a +1/+1 counter from this creature: It deals 1 damage to any target.', [], '1/1'], 'Goblin Guide': ['Creature — Goblin Scout', '{R}', 'Haste\nWhenever this creature attacks, defending player reveals the top card of their library.', [], '2/2'], 'Serra Angel': ['Creature — Angel', '{3}{W}{W}', 'Flying, vigilance', [], '4/4'],
  'Lightning Helix': ['Instant', '{R}{W}', 'Lightning Helix deals 3 damage to any target and you gain 3 life.', []], Fireball: ['Sorcery', '{X}{R}', 'Fireball deals X damage divided evenly.', []], Ornithopter: ['Artifact Creature — Thopter', '{0}', 'Flying', [], '0/2'],
};
const testerCards = p => p.evaluate(TC => {
  for (const n in TC) { const [t, mc, o, pm, pt] = TC[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || (/\d|X/.test(x) ? 0 : 1)), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
  CARDS["Muad'Dib, Prophet Foretold"].ci = ['W', 'B', 'R', 'G']; const d = deck(); d.keep = { ...KEEP0 }; A.test();
  window.put = (n, z, o) => { const c = { id: 'q' + (T.k++), n, tapped: false, ctr: 0, cs: {}, ...o }; T[z].push(c); return c }; window.wipe = () => { T.bf = []; T.hand = []; T.gy = []; T.mana = {}; T.drops = 0; closeSheet(); drawTest() };
  window.pool = () => Object.entries(T.mana).filter(e => e[1]).map(e => e[0] + e[1]).sort().join(' '); window.shText = () => ($('#sheet').hidden ? '' : $('#sheet').innerText.replace(/\s+/g, ' ')); A.tKeep();
}, TC);

check('tester: mana, casting and cards that come in the way they are printed', async () => {
  const { p, errs, close } = await open(); await testerCards(p);
  const r = await p.evaluate(async () => {
    const w = ms => new Promise(res => setTimeout(res, ms)), out = {}; out.first = T.hand.length;
    // what one tap makes; cards with a choice ask first
    const tap = async (n, o) => { wipe(); const c = put(n, 'bf', o); tTap(c); await w(5); return pool() + (c.tapped ? '' : ' asks') + ($('#sheet').hidden ? '' : ' ' + $('#sheet').querySelectorAll('.chip').length) };
    out.tap = []; for (const n of ['Mountain', 'Ancient Tomb', 'Boros Garrison', 'Sol Ring', 'Command Tower', 'Gilded Lotus', 'Temple of the False God', "Gaea's Cradle"]) out.tap.push(await tap(n));
    // tapping again takes the mana back, and a Signet is paid for
    wipe(); const m = put('Mountain', 'bf'), s = put('Boros Signet', 'bf'); tTap(m); tTap(m); out.back = [pool(), m.tapped]; tTap(m); tTap(s); out.signet = pool(); tTap(s); out.signetBack = pool();
    // casting taps what it needs, and says so when it can't be paid
    wipe(); ['Forest', 'Mountain', 'Plains', 'Sol Ring', 'Boros Signet'].forEach(n => put(n, 'bf')); const h = put('Lightning Helix', 'hand'); tHandSheet(h.id); out.note = /Taps Mountain and Plains/.test(shText()); tDo(() => A.tCastGo({ dataset: { id: h.id } })); out.cast = [T.gy.some(c => c.id === h.id), T.bf.filter(c => c.tapped).map(c => c.n).sort()]; A.tUndo(); out.castUndo = [T.hand.length, T.bf.filter(c => c.tapped).length];
    T.bf.forEach(c => c.tapped = false); T.mana = { R: 3 }; const f = put('Fireball', 'hand'); tHandSheet(f.id); out.x = /X is\W*2\b/.test(shText()); A.tCastGo({ dataset: { id: f.id } }); out.xLeft = pool();
    wipe(); put('Mountain', 'bf'); const a = put('Serra Angel', 'hand'); tHandSheet(a.id); out.poor = [/Costs 5 mana and you can make 1/.test(shText()), /Cast without paying/.test(shText())];
    // tapped lands, loyalty, counters, sagas and cards that stay tapped
    wipe(); const play = n => { const c = put(n, 'hand'); tMove(c.id, 'bf'); return c }; const t1 = play('Temple of Triumph'), c1 = play('Clifftop Retreat'); play('Plains'); const c2 = play('Clifftop Retreat'), ch = play('Chandra, Torch of Defiance'), el = play('The Eldest Reborn'), tr = play('Triskelion'), mv = play('Mana Vault');
    out.enter = [t1.tapped, c1.tapped, c2.tapped, ctrOf(ch).Loyalty, ctrOf(el).Lore, ctrOf(tr)['+1/+1']]; tBfSheet(tr.id); out.pt = $('#sheet h2').innerText; closeSheet(); mv.tapped = tr.tapped = true; tr.cs.Stun = 1; A.tNext(); out.next = [mv.tapped, tr.tapped, ctrOf(el).Lore]; A.tNext(); A.tNext(); out.saga = [T.bf.includes(el), T.gy.includes(el), tr.tapped, mv.tapped];
    // each automatic part has a switch
    A.tMenu(); $('#sheet [data-act=tSet]').click(); out.switches = ['auto', 'pay', 'enter', 'does', 'draw'].filter(k => $('#sheet [data-act=tOpt][data-k=' + k + ']')).length; A.tOpt({ dataset: { k: 'enter' } }); const t2 = play('Temple of Triumph'); A.tOpt({ dataset: { k: 'enter' } }); A.tOpt({ dataset: { k: 'pay' } }); closeSheet(); const g = put('Goblin Guide', 'hand'); tHandSheet(g.id); out.off = [t2.tapped, /Costs|Taps/.test(shText())]; A.tOpt({ dataset: { k: 'pay' } }); closeSheet();
    // treasures are sacrificed for their mana
    wipe(); A.tTokQuick({ dataset: { n: 'Treasure', t: 'Token Artifact — Treasure' } }); tTap(T.bf[0]); await w(5); $('#sheet .chip').click(); out.treasure = [T.bf.length, pool().slice(1)]; return out;
  });
  assert.strictEqual(r.first, 8); assert.deepStrictEqual(r.tap, ['R1', 'C2', 'R1 W1', 'C2', ' asks 4', ' asks 4', '', '']); assert.deepStrictEqual(r.back, ['', false]); assert.strictEqual(r.signet, 'R1 W1'); assert.strictEqual(r.signetBack, 'R1');
  assert.ok(r.note); assert.deepStrictEqual(r.cast, [true, ['Mountain', 'Plains']]); assert.deepStrictEqual(r.castUndo, [1, 0]); assert.ok(r.x); assert.strictEqual(r.xLeft, ''); assert.deepStrictEqual(r.poor, [true, true]);
  assert.deepStrictEqual(r.enter, [true, true, false, 4, 1, 3]); assert.strictEqual(r.pt, 'Triskelion 4/4'); assert.deepStrictEqual(r.next, [true, true, 2]); assert.deepStrictEqual(r.saga, [false, true, false, true]); assert.strictEqual(r.switches, 5); assert.deepStrictEqual(r.off, [false, false]); assert.deepStrictEqual(r.treasure, [0, '1']); assert.deepStrictEqual(errs, []); await close();
});

check('tester: command zone, library, undo, damage and the curve plan', async () => {
  const { p, errs, close } = await open({ desk: true }); await testerCards(p);
  const r = await p.evaluate(async () => {
    const out = {}, key = k => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    // the commander can go to the command zone from anywhere, and shortcuts can be undone
    const c = T.cmd[0]; tCastCard(c.id); out.cz = ['gy', 'ex', 'hand'].map(z => { tMove(c.id, z); if (z === 'hand') tHandSheet(c.id); else A.tPileCard({ dataset: { id: c.id, z } }); const b = [...document.querySelectorAll('#sheet .item')].find(x => /command zone/.test(x.innerText)); if (b) b.click(); return T.cmd.length }); closeSheet();
    TU = []; const n = T.hand.length; key('d'); key('n'); key('u'); out.keys = [TU.length, T.turn, T.hand.length - n]; key('z'); key('z'); out.undone = [T.turn, T.hand.length - n]; T.phase = 'open'; key('n'); out.open = T.turn; T.phase = 'play';
    // looked-at cards stay listed only while they're on top
    T.lib = ['Plains', 'Swamp', 'Mountain', 'Forest', 'Serra Angel'].map((n, i) => ({ id: 'L' + i, n, cs: {} })); tLibSheet(); $('#tN').value = '3'; A.tLook(); const top = () => tTop().map(c => c.n).join(); const a = top(); A.tDraw1({ dataset: {} }); const b = top(); A.tShuffle(); out.look = [a, b, top()];
    A.tGo({ dataset: { id: 'L4', to: 'lib', shuf: '1' } }); out.tutor = T.lib[0].n; const lib = T.lib; T.lib = []; tLibSheet(); A.tSS({ dataset: { m: 'scry' } }); out.empty = $('#sheet h2').innerText; T.lib = lib; closeSheet();
    // damage adds up after a correction and the winning turn follows the goal
    S.tGoal = 40; T.dlog = {}; T.turn = 3; A.tDmg({ dataset: { d: '20' } }); T.turn = 4; A.tDmg({ dataset: { d: '-1' } }); A.tDmg({ dataset: { d: '21' } }); out.dmg = [T.dmg, tWonOn(40), tWonOn(80)]; A.tDmg({ dataset: { d: '-1' } }); T.turn = 6; A.tDmg({ dataset: { d: '5' } }); out.dmg2 = [T.dmg, tWonOn(40)]; delete S.tGoal;
    wipe(); put('Goblin Guide', 'bf', { sick: T.turn }); put('Serra Angel', 'bf', { sick: T.turn }); const n0 = T.dmg; A.tAttack(); out.attack = T.dmg - n0; const an = T.bf[1]; an.sick = 0; T.bf[0].tapped = false; A.tAttack(); out.attack2 = [T.dmg - n0, an.tapped]; closeSheet();
    // curve plan: best land first, tapped lands a turn later, free spells, mana already used
    const H = (...ns) => { wipe(); T.phase = 'play'; T.turn = 1; T.cmd = []; ns.forEach(n => put(n, 'hand')) }; const cv = k => tCurve(k).map(x => x.total + ':' + x.cast.map(c => c.n).join('+'));
    H('Forest', 'Mountain', 'Goblin Guide'); out.best = cv(1); H('Temple of Triumph', 'Mountain', 'Goblin Guide', 'Lightning Helix'); out.tapped = cv(3).slice(0, 2); H('Ornithopter'); out.free = cv(1); H('Ancient Tomb', 'Sol Ring'); out.tomb = cv(1); H('Lightning Helix'); T.drops = 1; put('Mountain', 'bf'); put('Plains', 'bf', { tapped: true }); out.used = cv(1); T.mana = { W: 1 }; out.inPool = cv(1);
    // leaving can be undone, and a reload brings the game back
    T.turn = 7; drawTest(); A.tExit(); const gone = T === null && localStorage.getItem('brewbench.test') === null; $('#toast button').click(); out.leave = [gone, T && T.turn]; return out;
  });
  assert.deepStrictEqual(r.cz, [1, 1, 1]); assert.deepStrictEqual(r.keys, [2, 2, 2]); assert.deepStrictEqual(r.undone, [1, 0]); assert.strictEqual(r.open, 1); assert.deepStrictEqual(r.look, ['Plains,Swamp,Mountain', 'Swamp,Mountain', '']); assert.strictEqual(r.tutor, 'Serra Angel'); assert.match(r.empty, /^Library/);
  assert.deepStrictEqual(r.dmg, [40, 4, 0]); assert.deepStrictEqual(r.dmg2, [44, 6]); assert.strictEqual(r.attack, 2); assert.deepStrictEqual(r.attack2, [8, false]);
  assert.deepStrictEqual(r.best, ['1:Goblin Guide']); assert.deepStrictEqual(r.tapped, ['1:Goblin Guide', '1:']); assert.deepStrictEqual(r.free, ['0:Ornithopter']); assert.deepStrictEqual(r.tomb, ['2:Sol Ring']); assert.deepStrictEqual(r.used, ['1:']); assert.deepStrictEqual(r.inPool, ['2:Lightning Helix']); assert.deepStrictEqual(r.leave, [true, 7]);
  await p.reload(); await p.waitForFunction(() => typeof T !== 'undefined' && T && !document.querySelector('#test').hidden); assert.strictEqual(await p.evaluate(() => T.turn), 7); assert.deepStrictEqual(errs, []); await close();
});

check('tester: everything fits on small phones and nothing is hidden at work', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) {
    const { p, errs, close } = await open({ look }); await testerCards(p);
    const r = await p.evaluate(() => {
      wipe(); ['Plains', 'Mountain'].forEach(n => put(n, 'bf')); put('Sol Ring', 'bf'); put('Serra Angel', 'bf'); put('Goblin Guide', 'hand'); drawTest();
      const z = document.querySelector('.tzone').getBoundingClientRect(), last = [...document.querySelectorAll('.trow')].pop().getBoundingClientRect();
      return { h: innerHeight, cut: Math.round(last.bottom - z.bottom), wide: document.documentElement.scrollWidth - innerWidth, blank: [...document.querySelectorAll('#test button')].filter(b => { const s = b.querySelector('svg'); return !b.closest('.topen') && !b.innerText.trim() && !(s && s.getBoundingClientRect().width > 4) }).map(b => b.dataset.act) };
    });
    assert.ok(r.cut <= 1, `${look}: lands are cut off by ${r.cut}px at ${r.h}px tall`); assert.ok(r.wide <= 0, `${look} is ${r.wide}px too wide`); assert.deepStrictEqual(r.blank, [], `${look} has empty buttons`); assert.deepStrictEqual(errs, []); await close();
  }
});

check('phone sideways: every screen fits in every look, with the tabs on the left', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) for (const [width, height] of look === 'plain' ? [[844, 340], [667, 325], [932, 430]] : [[844, 340]]) {
    const { p, errs, close } = await open({ look }); await p.setViewportSize({ width, height }); await testerCards(p); const at = `${look} ${width}x${height}: `;
    const r = await p.evaluate(async () => {
      const w = ms => new Promise(res => setTimeout(res, ms)), box = e => e.getBoundingClientRect(), out = { bad: [] }, bad = (n, ok) => { if (!ok) out.bad.push(n) }, /* 3px of slack: a number's box is a little taller than its digits */ hit = (a, b) => a.left < b.right - 3 && b.left < a.right - 3 && a.top < b.bottom - 3 && b.top < a.bottom - 3;
      const text = e => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect() }, inside = e => { const b = box(e); return b.left >= -1 && b.right <= innerWidth + 1 && b.top >= -1 && b.bottom <= innerHeight + 1 };
      await w(80); bad('side layout is on', document.documentElement.classList.contains('side'));
      // tester: both battlefield rows, the hand and every button are on screen
      wipe(); ['Plains', 'Mountain', 'Sol Ring', 'Serra Angel'].forEach(n => put(n, 'bf')); put('Goblin Guide', 'hand'); T.cmd = [{ id: 'c1', n: d0(), cs: {} }]; drawTest();
      function d0() { return deck().cmd[0] } bad('tester rows', [...document.querySelectorAll('#test .trow,#test .thand .tc,#test .tzone .tc')].every(inside)); bad('tester buttons', [...document.querySelectorAll('#test button')].every(inside)); bad('tester cards are big enough to tap', box(document.querySelector('.tzone .tc')).height >= 56);
      // a full hand overlaps so every card shows, and a card drags straight across to the graveyard
      while (T.hand.length < 7) put('Mountain', 'hand'); drawTest(); bad('tester full hand', [...document.querySelectorAll('#test .thand .tc')].every(e => inside(e) && !hit(box(e), box($('#test .tact')))));
      { const e = document.querySelector('#test .thand .tc:not(.tx)'), a = box(e), b = box($('#test [data-z=gy]')), x = a.left + 15, y = a.top + 30, X = b.left + b.width / 2, Y = b.top + b.height / 2, ev = (t, on, px, py) => on.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: px, clientY: py, pointerType: 'touch', pointerId: 1 }));
        ev('pointerdown', e, x, y); for (let i = 1; i <= 6; i++) ev('pointermove', document.body, x + (X - x) * i / 6, y + (Y - y) * i / 6); ev('pointerup', document.body, X, Y); bad('tester drag across', T.gy.length === 1 && T.hand.length === 6); await w(420) }
      A.tExit(); A.test(); await w(20); bad('opening hand', [...document.querySelectorAll('.topen .ocard,.topen .ofoot button,.topen .ostat')].every(inside)); A.tExit(); $('#toast').hidden = true;
      // life counter: nothing covers the life totals
      for (const n of [2, 3, 4, 5, 6]) for (const table of [false, true]) { delete S.live; A.qStart({ dataset: { n: String(n) } }); S.live.table = table; S.live.players.forEach(pl => { pl.cd = {}; S.live.players.filter(x => x !== pl).slice(0, 3).forEach((q, j) => pl.cd[q.pid] = 5 + j * 4); pl.poison = 4 }); drawLive();
        const hub = box($('.lhub')); document.querySelectorAll('#live .pan').forEach(pan => { const life = text(pan.querySelector('.life')); bad(`life ${n}${table ? ' table' : ''}`, inside(pan) && !hit(life, box(pan.querySelector('.cdc span'))) && !hit(life, box(pan.querySelector('.pbtns button'))) && !hit(hub, box(pan.querySelector('.pbtns button'))) && !hit(hub, text(pan.querySelector('.who')))) }) }
      UI.liveOpen = false; delete S.live; drawLive();
      // scanner: the frame has the left half to itself
      navigator.mediaDevices.getUserMedia = () => new Promise(() => {}); scOpen('coll'); ['Plains', 'Mountain', 'Forest'].forEach(n => scFound(n)); await w(30); const f = box($('.sc-bar')); bad('scanner frame', inside($('.sc-bar')) && f.right < innerWidth / 2 && !['#scT', '.sc-list', '.sc-res', '#scTop button'].some(q => hit(f, box($(q)))) && inside($('#scT'))); scClose();
      // pages: tabs down the left side, nothing under them, nothing too wide
      for (const h of ['decks', 'deck', 'packages', 'research', 'simulate', 'collection', 'play', 'setup', 'trade']) { location.hash = h; route(); await w(10); const nav = box($('nav.tabs')); bad(h + ' tabs', nav.left === 0 && nav.width < 130 && [...document.querySelectorAll('nav.tabs a')].every(inside)); bad(h + ' beside the tabs', box($('#app .wrap')).left >= nav.right - 1); bad(h + ' width', document.documentElement.scrollWidth <= innerWidth) }
      location.hash = 'deck'; route(); cardSheet('Lightning Bolt'); await w(260); bad('card pop-up', [...document.querySelectorAll('#sheet .sheet,#sheet header button')].every(inside)); closeSheet(); return out.bad;
    });
    assert.deepStrictEqual([...new Set(r)], [], at + [...new Set(r)].join(', ')); assert.deepStrictEqual(errs, []); await close();
  }
});

check('turning the phone keeps your place, your typing and your game', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await testerCards(p); const up = { width: 390, height: 664 }, side = { width: 844, height: 340 }, isOn = () => p.evaluate(() => document.documentElement.classList.contains('side')), turn = async v => { await p.setViewportSize(v); await p.waitForTimeout(320) };
  await p.setViewportSize(up); await p.evaluate(() => { T.turn = 4; put('Mountain', 'bf', { tapped: true }); drawTest() }); await turn(side); assert.ok(await isOn());
  assert.deepStrictEqual(await p.evaluate(() => [T.turn, T.bf.length, T.bf[0].tapped, document.querySelectorAll('#test .tzone .tc').length]), [4, 1, true, 1]); await p.evaluate(() => A.tExit());
  // a deck page scrolled to a card stays near it, and a pop-up keeps what you typed
  await turn(up); assert.ok(!await isOn()); await p.evaluate(() => { for (let i = 0; i < 40; i++) { const n = 'Test card ' + i; CARDS[n] = { ...CARDS.Opt, n }; deck().cards.push({ n, q: 1, s: 'u' }) } location.hash = 'deck'; route(); document.querySelector('.crow[data-n="Test card 20"]').scrollIntoView(); scrollBy(0, -80) }); await turn(side);
  const y = await p.evaluate(() => { const b = document.querySelector('.crow[data-n="Test card 20"]').getBoundingClientRect(); return [b.top, innerHeight, document.querySelectorAll('.secs.two .scol').length] }); assert.ok(y[0] > 0 && y[0] < y[1], 'the card is still on screen: ' + y); assert.strictEqual(y[2], 2);
  await p.evaluate(() => { A.addSearch({ dataset: { sid: 'u' } }); $('#q').value = 'bolt' }); await turn(up); assert.strictEqual(await p.inputValue('#q'), 'bolt'); assert.strictEqual(await p.evaluate(() => document.querySelectorAll('.secs.two').length), 0); await p.evaluate(() => closeSheet());
  // the scanner frame is remembered separately for each way up
  assert.deepStrictEqual(await p.evaluate(() => { S.scanGuide = { x: .1, y: .2, w: .5 }; return scGK() }), 'scanGuide'); await turn(side); assert.strictEqual(await p.evaluate(() => scGK()), 'scanGuideL');
  // the switch in Setup, and shapes that are not a sideways phone
  await p.evaluate(() => { location.hash = 'setup'; route(); document.querySelector('[data-act=sideTog]').click() }); assert.ok(!await isOn()); await p.evaluate(() => document.querySelector('[data-act=sideTog]').click()); assert.ok(await isOn());
  for (const v of [{ width: 390, height: 300 }, { width: 1024, height: 768 }]) { await turn(v); assert.ok(!await isOn(), JSON.stringify(v)) } await turn(side); await p.evaluate(() => A.devMode({ dataset: { v: 'pc' } })); assert.ok(!await isOn()); assert.deepStrictEqual(errs, []); await close();
});

// cards for the ability checks, with Scryfall's wording
const TA = {
  'Bloodstained Mire': ['Land', '', '{T}, Pay 1 life, Sacrifice this land: Search your library for a Swamp or Mountain card, put it onto the battlefield, then shuffle.', []],
  'Fabled Passage': ['Land', '', '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle. Then if you control four or more lands, untap that land.', []],
  'Blood Crypt': ['Land — Swamp Mountain', '', "({T}: Add {B} or {R}.)\nAs this land enters, you may pay 2 life. If you don't, it enters tapped.", ['B', 'R']],
  'Undercity Sewers': ['Land — Island Swamp', '', '({T}: Add {U} or {B}.)\nThis land enters tapped.\nWhen this land enters, surveil 1. (Look at the top card of your library. You may put it into your graveyard.)', ['U', 'B']],
  Cultivate: ['Sorcery', '{2}{G}', 'Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.', []],
  'Demonic Tutor': ['Sorcery', '{1}{B}', 'Search your library for a card, put that card into your hand, then shuffle.', []], "Night's Whisper": ['Sorcery', '{1}{B}', 'You draw two cards and lose 2 life.', []],
  'Fierce Guardianship': ['Instant', '{2}{U}', "If you control a commander, you may cast this spell without paying its mana cost.\nCounter target noncreature spell.", []], 'Cut Down': ['Instant', '{B}', 'Destroy target creature with total power and toughness 5 or less.', []],
  'Rampaging Baloths': ['Creature — Beast', '{4}{G}{G}', 'Trample\nLandfall — Whenever a land you control enters, create a 4/4 green Beast creature token.', [], '6/6'],
  'Goblin Bombardment': ['Enchantment', '{1}{R}', 'Sacrifice a creature: This enchantment deals 1 damage to any target.', []], 'Ash Barrens': ['Land', '', '{T}: Add {C}.\nBasic landcycling {1} ({1}, Discard this card: Search your library for a basic land card, reveal it, put it into your hand, then shuffle.)', ['C']],
  'Garruk, Primal Hunter': ['Legendary Planeswalker — Garruk', '{2}{G}{G}{G}', '+1: Create a 3/3 green Beast creature token.\n−3: Draw cards equal to the greatest power among creatures you control.\n−6: Create a 6/6 green Wurm creature token for each land you control.', [], 'Loyalty 3']
};
const abilityCards = async p => { await testerCards(p); await p.evaluate(TC => {
  for (const n in TC) { const [t, mc, o, pm, pt] = TC[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || 1), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
  // a small known library: these cards only, on turn 3 with 40 life
  window.lib = (...l) => { T.lib = []; l.forEach(n => put(n, 'lib')) }; window.fresh = () => { wipe(); T.ex = []; T.life = 40; T.turn = 3; T.dmg = 0; T.dlog = {}; TU = []; drawTest() };
  window.tap = async c => { tDo(() => { tTap(c); drawTest() }); await new Promise(r => setTimeout(r, 8)) }; window.pick = n => { const b = [...document.querySelectorAll('[data-act=tAbPick]')].find(x => x.innerText.startsWith(n)); if (!b) throw new Error('no ' + n + ' in: ' + shText()); b.click() }; window.press = (a, i = 0) => { const b = document.querySelectorAll('#sheet [data-act=' + a + ']')[i]; if (!b) throw new Error('no ' + a + ' in: ' + shText()); b.click() };
  window.at = z => T[z].map(c => tFace(c).n + (c.tapped ? '*' : '')).join(','); window.now = () => `${T.life} bf:${at('bf')} hand:${at('hand')} gy:${at('gy')} ex:${at('ex')} lib:${T.lib.length}`; window.token = n => { A.tTokQuick({ dataset: { n, t: 'Token Artifact — ' + n } }); return T.bf[T.bf.length - 1] };
}, TA) };

// more wordings the tester reads, each with Scryfall's text
const TB = {
  "Sensei's Divining Top": ['Artifact', '{1}', "{1}: Look at the top three cards of your library, then put them back in any order.\n{T}: Draw a card, then put this artifact on top of its owner's library.", []],
  Skullclamp: ['Artifact — Equipment', '{1}', 'Equipped creature gets +1/-1.\nWhenever equipped creature dies, draw two cards.\nEquip {1}', []], 'Lightning Greaves': ['Artifact — Equipment', '{2}', 'Equipped creature has haste and shroud.\nEquip {0}', []],
  'Survival of the Fittest': ['Enchantment', '{1}{G}', '{G}, Discard a creature card: Search your library for a creature card, reveal that card, put it into your hand, then shuffle.', []],
  'Kiki-Jiki, Mirror Breaker': ['Legendary Creature — Goblin Shaman', '{2}{R}{R}{R}', "Haste\n{T}: Create a token that's a copy of target nonlegendary creature you control, except it has haste. Sacrifice it at the beginning of the next end step.", [], '2/2'],
  Necropotence: ['Enchantment', '{B}{B}{B}', 'Skip your draw step.\nPay 1 life: Exile the top card of your library face down. Put that card into your hand at the beginning of your next end step.', []],
  'Cryptic Command': ['Instant', '{1}{U}{U}{U}', "Choose two —\n• Counter target spell.\n• Return target permanent to its owner's hand.\n• Tap all creatures your opponents control.\n• Draw a card.", []],
  'Faithless Looting': ['Sorcery', '{R}', 'Draw two cards, then discard two cards.\nFlashback {2}{R} (You may cast this card from your graveyard for its flashback cost. Then exile it.)', []],
  'Miara, Thorn of the Glade': ['Legendary Creature — Elf Scout', '{1}{B}', 'Whenever Miara or another Elf you control dies, you may pay {1} and 1 life. If you do, draw a card.\nPartner (You can have two commanders if both have partner.)', [], '1/2'],
  'Knight of the Reliquary': ['Creature — Human Knight', '{1}{G}{W}', '{T}, Sacrifice a Forest or Plains: Search your library for a land card, put it onto the battlefield, then shuffle.', [], '2/2'],
  'Fractal Mascot': ['Creature — Fractal Elk', '{4}{G}{U}', 'Trample\nWhen this creature enters, tap target creature an opponent controls. Put a stun counter on it.', [], '6/6'],
  'Goblin Wizardry': ['Instant', '{3}{R}', 'Create two 1/1 red Goblin Wizard creature tokens with prowess.', []], 'Eldrazi Repurposer': ['Creature — Eldrazi Drone', '{2}{G}', 'When this creature enters, create a 0/1 colorless Eldrazi Spawn creature token with "Sacrifice this token: Add {C}."', [], '3/3'],
  'Mana Confluence': ['Land', '', '{T}, Pay 1 life: Add one mana of any color.', ['W', 'U', 'B', 'R', 'G']], 'Battlefield Forge': ['Land', '', '{T}: Add {C}.\n{T}: Add {R} or {W}. This land deals 1 damage to you.', ['C', 'R', 'W']],
  'Garruk Wildspeaker': ['Legendary Planeswalker — Garruk', '{2}{G}{G}', '+1: Untap two target lands.\n−1: Create a 3/3 green Beast creature token.\n−4: Creatures you control get +3/+3 and gain trample until end of turn.', [], 'Loyalty 3'],
  'Golos, Tireless Pilgrim': ['Legendary Artifact Creature — Scout', '{5}', 'When Golos enters, you may search your library for a land card, put that card onto the battlefield tapped, then shuffle.\n{2}{W}{U}{B}{R}{G}: Exile the top three cards of your library. You may play them this turn without paying their mana costs.', [], '3/5']
};
check('tester: equip, choices, optional payments, copies and boosts', async () => {
  const { p, errs, close } = await open(); await abilityCards(p);
  const r = await p.evaluate(async TC => {
    for (const n in TC) { const [t, mc, o, pm, pt] = TC[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (/\d/.test(x) ? +x.slice(1, -1) : 1), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
    const o = {}, bf = (...l) => l.map(n => put(n, 'bf')), ab = (c, i = 0) => A.tAb({ dataset: { id: c.id, i: String(i) } }), cast = c => tDo(() => A.tCastGo({ dataset: { id: c.id } })); let c, d;
    fresh(); lib('Forest', 'Plains', 'Swamp', 'Mountain'); bf('Plains'); c = put("Sensei's Divining Top", 'bf'); ab(c); press('tSSup'); press('tSSdone'); o.top = T.lib.map(x => x.n).join(); ab(c, 1); o.topDraw = now() + ' ' + T.lib[0].n;
    fresh(); bf('Plains'); d = put('Serra Angel', 'bf', { sick: 3 }); c = put('Skullclamp', 'bf'); ab(c, tAbils(c).findIndex(x => x.eq)); pick('Serra'); o.clamp = [tNow(d), tSick(d)]; ab(put('Lightning Greaves', 'bf')); pick('Serra'); drawTest(); o.greaves = [tSick(d), $('#test').innerText.includes('on Serra Angel')]; tMove(d.id, 'gy'); o.off = tHost(c) === null && !c.att;
    fresh(); lib('Serra Angel', 'Forest'); bf('Forest'); put('Forest', 'hand'); c = put('Survival of the Fittest', 'bf'); const s0 = now(); ab(c); o.noCreature = now() === s0 && !TRUN; put('Goblin Guide', 'hand'); ab(c); o.only = document.querySelectorAll('[data-act=tAbPick]').length; pick('Goblin'); pick('Serra'); o.survival = now();
    fresh(); lib('Forest', 'Forest'); bf('Serra Angel'); ab(put('Kiki-Jiki, Mirror Breaker', 'bf')); pick('Serra'); o.kiki = [at('bf'), tSick(T.bf[2])]; A.tNext(); o.kikiGone = at('bf');
    fresh(); lib('Forest', 'Plains', 'Swamp'); c = put('Necropotence', 'bf'); ab(c); ab(c); o.necro = now(); A.tNext(); o.necroHand = at('hand');
    fresh(); lib('Forest'); T.mana = { U: 4 }; cast(put('Cryptic Command', 'hand')); o.modes = document.querySelectorAll('[data-act=tMode]').length; press('tMode', 0); o.wait = $('[data-act=tModeGo]').disabled; press('tMode', 3); press('tModeGo'); o.cryptic = at('hand'); A.tUndo(); o.crypticUndo = at('hand');
    fresh(); lib('Forest', 'Plains'); T.mana = { R: 3 }; c = put('Faithless Looting', 'gy'); ab(c); pick('Forest'); pick('Plains'); press('tAbDone'); o.flash = now(); o.flashPaid = pool();
    fresh(); lib('Forest'); bf('Swamp'); c = put('Miara, Thorn of the Glade', 'bf'); ab(c); press('tMayB', 0); o.no = now(); ab(c); press('tMayB', 1); o.yes = now();
    fresh(); lib('Forest'); bf('Plains'); ab(put('Knight of the Reliquary', 'bf')); o.plains = /Plains/.test(shText()); closeSheet();
    fresh(); T.mana = { G: 1 }; cast(put('Fractal Mascot', 'hand')); o.mascot = [T.bf[0].tapped, ctrOf(T.bf[0]).Stun || 0];
    fresh(); cast(put('Eldrazi Repurposer', 'hand')); d = T.bf.find(x => x.token); ab(d); o.spawn = [at('bf'), T.mana.C]; fresh(); cast(put('Goblin Wizardry', 'hand')); o.prowess = tFace(T.bf[0]).o;
    fresh(); bf('Plains', 'Mana Confluence'); cast(put('Lightning Helix', 'hand')); o.conf = T.life; fresh(); c = put('Battlefield Forge', 'bf'); o.forge = tapOpts(c).map(x => Object.keys(x.m)[0] + (x.l || 0)).join(); fresh(); bf('Battlefield Forge', 'Mountain', 'Sol Ring'); cast(put('Goblin Guide', 'hand')); o.spare = T.life + at('bf');
    fresh(); bf('Goblin Guide'); c = put('Garruk Wildspeaker', 'bf', { cs: { Loyalty: 4 } }); ab(c, 2); o.over = tNow(T.bf[0]); A.tNext(); o.overDone = tNow(T.bf[0]); fresh(); put('Forest', 'bf', { tapped: true }); put('Plains', 'bf', { tapped: true }); c = put('Garruk Wildspeaker', 'bf', { cs: { Loyalty: 3 } }); ab(c); pick('Forest'); pick('Plains'); press('tAbDone'); tBfSheet(c.id); o.garruk = [at('bf'), /Already used a loyalty ability/.test(shText())]; closeSheet();
    fresh(); lib('Serra Angel', 'Forest', 'Forest'); ab(put('Golos, Tireless Pilgrim', 'bf'), 1); closeSheet(); c = T.ex.find(x => x.n === 'Serra Angel'); o.golos = [tCanPlay(c), tCost(c).n]; cast(c); o.golosCast = at('bf') + ' free:' + !!c.free; return o;
  }, TB);
  assert.deepStrictEqual(r, { top: 'Plains,Forest,Swamp,Mountain', topDraw: "40 bf:Plains* hand:Plains gy: ex: lib:4 Sensei's Divining Top", clamp: ['5/3', true], greaves: [false, true], off: true, noCreature: true, only: 1, survival: '40 bf:Forest*,Survival of the Fittest hand:Forest,Serra Angel gy:Goblin Guide ex: lib:1',
    kiki: ['Serra Angel,Kiki-Jiki, Mirror Breaker*,Serra Angel', false], kikiGone: 'Serra Angel,Kiki-Jiki, Mirror Breaker', necro: '38 bf:Necropotence hand: gy: ex:Forest,Plains lib:1', necroHand: 'Forest,Plains,Swamp', modes: 4, wait: true, cryptic: 'Forest', crypticUndo: 'Cryptic Command',
    flash: '40 bf: hand: gy:Forest,Plains ex:Faithless Looting lib:0', flashPaid: '', no: '40 bf:Swamp,Miara, Thorn of the Glade hand: gy: ex: lib:1', yes: '39 bf:Swamp*,Miara, Thorn of the Glade hand:Forest gy: ex: lib:0', plains: true, mascot: [false, 0], spawn: ['Eldrazi Repurposer', 1], prowess: 'Prowess', conf: 42, forge: 'C0,R-1,W-1', spare: '40Battlefield Forge,Mountain*,Sol Ring,Goblin Guide',
    over: '5/5', overDone: '2/2', garruk: ['Forest,Plains,Garruk Wildspeaker', true], golos: [true, 0], golosCast: 'Golos, Tireless Pilgrim,Serra Angel free:false' });
  assert.deepStrictEqual(errs, []); await close();
});

check('tester: sizes, the side panel and settings on a computer and a phone', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) {
    const { p, errs, close } = await open({ look, desk: true }); await testerCards(p);
    const r = await p.evaluate(async () => {
      const o = {}, box = q => $(q).getBoundingClientRect(), zone = () => { const z = $('.tzone'); return z.scrollHeight <= z.clientHeight + 1 };
      wipe(); T.ex = []; T.lib = []; ['Mountain', 'Plains', 'Forest'].forEach(n => put(n, 'lib')); ['Plains', 'Mountain', 'Sol Ring', 'Serra Angel'].forEach(n => put(n, 'bf')); put('Goblin Guide', 'gy'); drawTest();
      o.panel = ['cmd', 'lib', 'gy', 'ex'].every(z => { const e = $('.tside [data-drop=' + z + ']'), b = e && e.getBoundingClientRect(); return b && b.width > 60 && b.right <= innerWidth + 1 && b.bottom <= innerHeight + 1 }); o.cast = !!$('.tp-cmd [data-act=tCast]'); o.secret = !$('.tp-lib').innerHTML.includes('Mountain');
      const w1 = box('.tzone .tc').width; o.fits = zone(); for (let i = 0; i < 40; i++) put(['Goblin Guide', 'Mountain', 'Sol Ring'][i % 3], 'bf'); drawTest(); o.piles = [document.querySelectorAll('.tzone .tstk').length, zone()]; S.tStack = false; drawTest(); o.shrinks = zone() && box('.tzone .tc').width < w1; delete S.tStack;
      for (let i = 0; i < 16; i++) put('Forest', 'hand'); drawTest(); o.hand = [...document.querySelectorAll('.thand .tc')].every(e => e.getBoundingClientRect().right <= $('.tside').getBoundingClientRect().left + 1);
      // the settings and sliders
      A.tSet(); o.rows = document.querySelectorAll('#sheet [data-act=tOpt]').length; const h1 = box('.thand .tc').height, sl = $('#tsh'); sl.value = 60; sl.dispatchEvent(new Event('input', { bubbles: true })); sl.dispatchEvent(new Event('change', { bubbles: true })); o.slider = Math.round(box('.thand .tc').height / h1 * 100); o.saved = S.tSz.desk.h; o.local = !cloudPayload().includes('tSz');
      const b = $('#tsb'); b.value = 150; b.dispatchEvent(new Event('input', { bubbles: true })); o.fitOff = [S.tFit, Math.round(box('.tzone .tc').width)]; A.tOpt({ dataset: { k: 'panel' } }); o.noPanel = [!!$('.tside'), !!$('.tb2 [data-z=gy]')]; A.tOpt({ dataset: { k: 'panel' } }); A.tSzReset(); o.reset = [S.tSz.desk, S.tFit]; closeSheet();
      // dragging cards: from the library is a draw, and only a commander goes to the command zone
      const n = T.hand.length; tDropTo(T.lib[0].id, 'hand'); o.draw = T.hand.length - n; const g = T.bf.find(c => c.n === 'Goblin Guide'); tDropTo(g.id, 'cmd'); o.cmdOnly = T.bf.includes(g); return o;
    });
    assert.ok(r.fitOff[0] === false && r.fitOff[1] === 156, 'the slider sets the size: ' + r.fitOff); delete r.fitOff;
    assert.deepStrictEqual(r, { panel: true, cast: true, secret: true, fits: true, shrinks: true, hand: true, piles: [3, true], rows: 15, slider: 60, saved: .6, local: true, noPanel: [false, true], reset: [undefined, undefined], draw: 1, cmdOnly: true }, look);
    // dragging the lines
    const drag = async (q, dx, dy) => { const b = await p.locator(q).boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y + dy, { steps: 4 }); await p.mouse.up() };
    await drag('.tgrip:not(.v)', 0, -60); await drag('.tgrip.v', -50, 0); const z = await p.evaluate(() => S.tSz.desk); assert.ok(z.h > 1.2 && z.p === 290, look + ' dragged sizes ' + JSON.stringify(z)); assert.deepStrictEqual(errs, []); await close();
  }
  const { p, errs, close } = await open({ look: 'plain' }); await testerCards(p);
  const r = await p.evaluate(async () => {
    const o = {}, H = q => $(q).getBoundingClientRect(); wipe(); put('Plains', 'bf'); put('Goblin Guide', 'hand'); drawTest(); const w = H('.tzone .tc').width, h = H('.thand .tc').height;
    const tch = (t, d) => { const e = new Event(t, { bubbles: true, cancelable: true }), y = H('.tzone').top + 60; e.touches = d ? [{ clientX: 100, clientY: y }, { clientX: 100 + d, clientY: y }] : []; $('.tzone .tc').dispatchEvent(e) };
    tch('touchstart', 100); tch('touchmove', 150); tch('touchend', 0); o.pinch = Math.round(H('.tzone .tc').width / w * 100); o.noTap = !T.bf[0].tapped;
    const g = $('.tgrip'), ev = (t, y) => g.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, clientX: 195, clientY: y, pointerId: 1, pointerType: 'touch' })); ev('pointerdown', 500); ev('pointermove', 460); ev('pointerup', 460); o.taller = Math.round(H('.thand .tc').height - h); o.kept = Object.keys(S.tSz).join();
    await new Promise(res => setTimeout(res, 420)); $('#test .tb1 [data-act=tSet]').click(); o.open = [sheet.last, !!$('#tsb'), !!$('#sheet [data-k=panel]')]; A.tStart({ dataset: { v: '30' } }); o.life = T.life; A.tFoes({ dataset: { v: '40' } }); o.goal = S.tGoal; closeSheet(); A.tRestart(); o.next = T.life; return o;
  });
  assert.deepStrictEqual(r, { pinch: 142, noTap: true, taller: 40, kept: 'ph', open: ['Tester settings', true, false], life: 30, goal: 40, next: 30 }); assert.deepStrictEqual(errs, []); await close();
});

check('tester: fetch lands search, and one Undo takes it all back', async () => {
  const { p, errs, close } = await open(); await abilityCards(p);
  const r = await p.evaluate(async () => {
    const o = {}; let c;
    fresh(); lib('Blood Crypt', 'Undercity Sewers', 'Sol Ring', 'Mountain', 'Mountain'); c = put('Bloodstained Mire', 'bf'); drawTest(); const s0 = now(); await tap(c);
    o.offers = [...document.querySelectorAll('[data-act=tAbPick]')].map(x => x.innerText.split('\n')[0]); closeSheet(); o.closed = now() === s0 && !TU.length;
    await tap(c); pick('Blood Crypt'); o.shock = /Pay 2 life/.test(shText()); press('tShock', 1); o.paid = now(); A.tUndo(); o.undo = now() === s0 && !TU.length;
    await tap(T.bf[0]); pick('Blood Crypt'); press('tShock', 0); o.tapped = now(); A.tUndo();
    await tap(T.bf[0]); pick('Undercity'); o.surveil = sheet.last; press('tSSto', 1); press('tSSdone'); o.after = [T.gy.length, at('bf'), T.life, TU.length]; A.tUndo(); o.undo2 = now() === s0 && !TU.length;
    await tap(T.bf[0]); press('tAbTap'); o.justTap = now(); A.tUndo(); await tap(T.bf[0]); press('tAbAll'); pick('Sol Ring'); o.any = at('bf');
    // Fabled Passage untaps the land with four or more lands
    fresh(); lib('Forest'); ['Plains', 'Plains', 'Plains'].forEach(n => put(n, 'bf')); c = put('Fabled Passage', 'bf'); await tap(c); pick('Forest'); o.four = at('bf'); fresh(); lib('Forest'); put('Plains', 'bf'); c = put('Fabled Passage', 'bf'); await tap(c); pick('Forest'); o.two = at('bf');
    // the switch: a tap just turns it sideways
    fresh(); T.auto = false; c = put('Bloodstained Mire', 'bf'); await tap(c); o.off = at('bf') + ($('#sheet').hidden ? '' : ' asks'); T.auto = true; return o;
  });
  assert.deepStrictEqual(r, { offers: ['Blood Crypt', 'Mountain ×2', 'Undercity Sewers'], closed: true, shock: true, paid: '37 bf:Blood Crypt hand: gy:Bloodstained Mire ex: lib:4', undo: true, tapped: '39 bf:Blood Crypt* hand: gy:Bloodstained Mire ex: lib:4', surveil: 'Undercity Sewers: surveil 1', after: [2, 'Undercity Sewers*', 39, 1], undo2: true, justTap: '40 bf:Bloodstained Mire* hand: gy: ex: lib:5', any: 'Sol Ring', four: 'Plains,Plains,Plains,Forest', two: 'Plains,Forest*', off: 'Bloodstained Mire*' });
  assert.deepStrictEqual(errs, []); await close();
});

check('tester: tokens, planeswalkers, cycling and sacrifice outlets work from the card', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await abilityCards(p);
  const r = await p.evaluate(async () => {
    const o = {}; let c; const exile = () => $('#test [data-z=ex]').innerText;
    // Junk: the exiled card is marked while you can play it, and a land from there is your land for the turn
    fresh(); lib('Mountain', 'Forest'); c = token('Junk'); await tap(c); o.junkAsks = /Exile the top card/.test(shText()); press('tAb'); o.junk = now(); o.mark = exile(); { const e = [...document.querySelectorAll('.thand .tx')].pop(); o.beside = [e.title, e.querySelector('.tfrom').innerText, e.querySelector('.tgo').innerText].join(' ') } closeSheet(); A.tPile({ dataset: { z: 'ex' } }); o.pile = /Play it this turn/.test(shText()); press('tPileCard'); [...document.querySelectorAll('#sheet .pri')].pop().click(); o.played = [at('bf'), T.drops];
    fresh(); lib('Sol Ring', 'Forest', 'Forest'); await tap(token('Junk')); press('tAb'); closeSheet(); A.tNext(); o.late = exile();
    // costs are paid, and choices come first
    fresh(); lib('Forest', 'Forest'); put('Plains', 'bf'); put('Plains', 'bf'); await tap(token('Clue')); press('tAb'); o.clue = now(); A.tUndo(); o.clueUndo = at('bf');
    fresh(); ['Plains', 'Plains'].forEach(n => put(n, 'bf')); await tap(token('Food')); press('tAb'); o.food = T.life; fresh(); lib('Forest'); put('Plains', 'bf'); put('Sol Ring', 'hand'); await tap(token('Blood')); press('tAb'); pick('Sol Ring'); o.blood = now();
    fresh(); put('Goblin Guide', 'bf'); const g = put('Goblin Bombardment', 'bf'); tBfSheet(g.id); press('tAb'); pick('Goblin Guide'); o.bomb = [at('bf'), at('gy'), T.dmg];
    fresh(); lib('Forest', 'Plains'); put('Mountain', 'bf'); c = put('Ash Barrens', 'hand'); tHandSheet(c.id); press('tAb'); pick('Plains'); o.cycle = now();
    // loyalty: up, down by what you have, and never below zero
    fresh(); lib('Forest', 'Forest', 'Forest', 'Forest'); c = put('Garruk, Primal Hunter', 'bf', { cs: { Loyalty: 3 } }); tBfSheet(c.id); o.ult = document.querySelectorAll('#sheet [data-act=tAb]')[2].disabled; press('tAb'); o.plus = [at('bf'), T.bf[0].cs.Loyalty]; tBfSheet(c.id); press('tAb', 1); o.minus = [T.hand.length, T.bf[0].cs.Loyalty];
    // a trigger is a button; it happens when you press it
    fresh(); c = put('Rampaging Baloths', 'bf'); tBfSheet(c.id); o.trig = /Whenever a land you control enters/.test(shText()); press('tAb'); o.beast = at('bf'); return o;
  });
  assert.deepStrictEqual(r, { junkAsks: true, junk: '40 bf: hand: gy: ex:Mountain lib:1', mark: 'Exile 1', beside: 'Mountain Exile Play', pile: true, played: ['Mountain', 1], late: 'Exile 1', clue: '40 bf:Plains*,Plains* hand:Forest gy: ex: lib:1', clueUndo: 'Plains,Plains,Clue', food: 43, blood: '40 bf:Plains* hand:Forest gy:Sol Ring ex: lib:0', bomb: ['Goblin Bombardment', 'Goblin Guide', 1], cycle: '40 bf:Mountain* hand:Plains gy:Ash Barrens ex: lib:1', ult: true, plus: ['Garruk, Primal Hunter,Beast', 4], minus: [3, 1], trig: true, beast: 'Rampaging Baloths,Beast' });
  assert.deepStrictEqual(errs, []); await close();
});

check('tester: spells and arriving cards do what they say, or leave it to you', async () => {
  const { p, errs, close } = await open({ look: 'A' }); await abilityCards(p);
  const r = await p.evaluate(async () => {
    const o = {}; let c; const cast = n => { c = put(n, 'hand'); tDo(() => tCastCard(c.id)); return c }, lands = () => ['Swamp', 'Forest', 'Mountain'].forEach(n => put(n, 'bf'));
    CARDS.Swamp = CARDS.Swamp || { ...CARDS.Forest, n: 'Swamp', t: 'Basic Land — Swamp', o: '({T}: Add {B}.)', pm: ['B'], fx: [{ n: 'Swamp', mc: '', t: 'Basic Land — Swamp', o: '({T}: Add {B}.)', pt: '' }] };
    fresh(); lib('Forest', 'Plains', 'Sol Ring', 'Blood Crypt'); lands(); cast('Cultivate'); o.offers = [...document.querySelectorAll('[data-act=tAbPick]')].map(x => x.innerText.split('\n')[0]); pick('Plains'); pick('Forest'); press('tAbDone'); o.cultivate = now(); A.tUndo(); o.undo = at('hand') + ' ' + T.lib.length;
    fresh(); lib('Forest', 'Forest', 'Forest'); lands(); cast("Night's Whisper"); o.whisper = [T.hand.length, T.life]; fresh(); lib('Forest', 'Sol Ring'); lands(); cast('Demonic Tutor'); pick('Sol Ring'); o.tutor = at('hand');
    // nothing happens on its own for removal, or for wording the app can't be sure about
    fresh(); lands(); cast('Cut Down'); o.kill = [$('#sheet').hidden, T.life, at('gy')]; o.unsure = [tSpell({ id: 'x', n: 'Fierce Guardianship' }), tSteps('Draw a card if an opponent smiles.').full, tSteps('Search your library for a card, then draw seven cards.').full];
    // lands that ask as they come in, from the hand and by dragging
    fresh(); lib('Forest'); c = put('Undercity Sewers', 'hand'); tDo(() => tDropTo(c.id, 'bf')); o.drag = sheet.last; closeSheet();
    fresh(); S.tDoes = false; lib('Forest', 'Forest'); lands(); cast("Night's Whisper"); o.off = [T.hand.length, T.life]; c = put('Undercity Sewers', 'hand'); tDropTo(c.id, 'bf'); o.off2 = $('#sheet').hidden; delete S.tDoes;
    // reading what a search is after
    const fits = (w, n) => tWant(w).ok(tInfo(n)); o.want = [fits('a basic land card', 'Blood Crypt'), fits('a Swamp or Mountain card', 'Blood Crypt'), fits('a basic Swamp, Mountain, or Forest card', 'Blood Crypt'), fits('an artifact card with mana value 1 or less', 'Sol Ring'), fits('a nonland card', 'Forest'), fits('a creature card with power 2 or less', 'Goblin Guide'), tWant('up to two basic land cards').n, tWant('a Forest card and a Plains card').n]; return o;
  });
  assert.deepStrictEqual(r, { offers: ['Forest', 'Plains'], cultivate: '40 bf:Swamp*,Forest*,Mountain*,Plains* hand:Forest gy:Cultivate ex: lib:2', undo: 'Cultivate 4', whisper: [2, 38], tutor: 'Sol Ring', kill: [true, 40, 'Cut Down'], unsure: [null, false, false], drag: 'Undercity Sewers: surveil 1', off: [0, 40], off2: true, want: [false, true, false, true, false, true, 2, 2] });
  assert.deepStrictEqual(errs, []); await close();
});

// cards that act on their own, each with Scryfall's text
const TT = {
  'Impact Tremors': ['Enchantment', '{1}{R}', 'Whenever a creature you control enters, this enchantment deals 1 damage to each opponent.', []], 'Soul Warden': ['Creature — Human Cleric', '{W}', 'Whenever another creature enters, you gain 1 life.', [], '1/1'],
  'Scute Swarm': ['Creature — Insect', '{2}{G}', "Landfall — Whenever a land you control enters, create a 1/1 green Insect creature token. If you control six or more lands, create a token that's a copy of this creature instead.", [], '1/1'],
  'Sanguine Bond': ['Enchantment', '{3}{B}{B}', 'Whenever you gain life, target opponent loses that much life.', []], 'Exquisite Blood': ['Enchantment', '{4}{B}', 'Whenever an opponent loses life, you gain that much life.', []],
  'Dragon Tempest': ['Enchantment', '{1}{R}', 'Whenever a creature you control with flying enters, it gains haste until end of turn.\nWhenever a Dragon you control enters, it deals X damage to any target, where X is the number of Dragons you control.', []],
  'Shivan Dragon': ['Creature — Dragon', '{4}{R}{R}', 'Flying\n{R}: This creature gets +1/+0 until end of turn.', [], '5/5'], 'Utvara Hellkite': ['Creature — Dragon', '{6}{R}{R}', 'Flying\nWhenever a Dragon you control attacks, create a 6/6 red Dragon creature token with flying.', [], '6/6'],
  Hellrider: ['Creature — Devil', '{2}{R}{R}', "Haste\nWhenever a creature you control attacks, this creature deals 1 damage to the player or planeswalker it's attacking.", [], '4/3'], 'Glorious Anthem': ['Enchantment', '{1}{W}{W}', 'Creatures you control get +1/+1.', []],
  'Fencing Ace': ['Creature — Human Soldier', '{1}{W}', 'Double strike', [], '1/1'], 'Phyrexian Arena': ['Enchantment', '{1}{B}{B}', 'At the beginning of your upkeep, you draw a card and you lose 1 life.', []],
  'Ruby Medallion': ['Artifact', '{2}', 'Red spells you cast cost {1} less to cast.', []], 'Blasphemous Act': ['Sorcery', '{8}{R}', 'This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.', []],
  'Shivan Devastator': ['Creature — Dragon Hydra', '{X}{R}', 'Flying, haste\nThis creature enters with X +1/+1 counters on it.', [], '0/0'], Clone: ['Creature — Shapeshifter', '{3}{U}', 'You may have this creature enter as a copy of any creature on the battlefield.', [], '0/0'],
  'Season of Growth': ['Enchantment', '{1}{G}', 'Whenever a creature you control enters, scry 1.\nWhenever you cast a spell that targets a creature you control, draw a card.', []],
  'Den of the Bugbear': ['Land', '', 'If you control two or more other lands, this land enters tapped.\n{T}: Add {R}.\n{3}{R}: Until end of turn, this land becomes a 3/2 red Goblin creature with "Whenever this creature attacks, create a 1/1 red Goblin creature token that\'s tapped and attacking." It\'s still a land.', ['R']],
  Preordain: ['Sorcery', '{U}', 'Scry 2, then draw a card.', []], 'Young Pyromancer': ['Creature — Human Shaman', '{1}{R}', 'Whenever you cast an instant or sorcery spell, create a 1/1 red Elemental creature token.', [], '2/1']
};
const triggerCards = async p => { await abilityCards(p); await p.evaluate(TC => {
  for (const n in TC) { const [t, mc, o, pm, pt] = TC[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || (/X/.test(x) ? 0 : 1)), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
  CARDS['Fire // Ice'] = { n: 'Fire // Ice', ly: 'split', t: 'Instant // Instant', mc: '{1}{R}', cmc: 4, o: '', pm: [], ci: ['U', 'R'], lg: 'legal', img: '', fx: [{ n: 'Fire', mc: '{1}{R}', t: 'Instant', o: 'Fire deals 2 damage divided as you choose among one or two targets.', pt: '' }, { n: 'Ice', mc: '{1}{U}', t: 'Instant', o: 'Tap target permanent.\nDraw a card.', pt: '' }] };
  const w0 = wipe; window.wipe = () => { T.q = []; T.log = null; T.atk = null; T.com = 0; T.pc = {}; T.hist = []; T.ex = []; T.cmd = []; TEV = []; w0() };
  window.play = n => { const c = put(n, 'hand'); tDo(() => tDropTo(c.id, 'bf')); return c }; window.row = () => (T.q || []).map(w => w.nm + (w.hand ? ' (you)' : '') + ': ' + w.txt); window.said = () => ($('#toast').hidden ? '' : $('#toast').textContent);
  S.tPay = false;
}, TT) };

check('tester: triggers happen by themselves, choices wait above the hand, and one Undo takes it all back', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async () => {
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)); let c;
    // a creature sets off two cards at once, and one Undo takes back all of it
    fresh(); put('Impact Tremors', 'bf'); put('Soul Warden', 'bf'); play('Serra Angel'); o.enter = [T.dmg, T.life, said()]; A.tUndo(); o.enterUndo = [T.dmg, T.life, T.hand.length, T.bf.length];
    // landfall, and its "instead" once there are six lands
    fresh(); put('Scute Swarm', 'bf'); play('Forest'); o.landfall = at('bf'); for (let i = 0; i < 5; i++) put('Forest', 'bf'); T.drops = 0; play('Forest'); o.six = T.bf.filter(b => b.token).map(b => tFace(b).n).join();
    // casting, upkeep and a loop that would never end
    fresh(); put('Young Pyromancer', 'bf'); lib('Forest', 'Island', 'Plains'); play('Preordain'); await w(5); o.cast = [T.bf.filter(b => b.token).length, sheet.last, $('#sheet').hidden]; closeSheet();
    fresh(); put('Phyrexian Arena', 'bf'); lib('Forest', 'Island', 'Plains'); tDo(() => A.tNext()); o.upkeep = [T.hand.length, T.life];
    fresh(); ['Sanguine Bond', 'Exquisite Blood', 'Soul Warden'].forEach(n => put(n, 'bf')); const t0 = Date.now(); play('Goblin Guide'); o.loop = [Date.now() - t0 < 3000, T.life > 45, /stopped it/.test(said())];
    // a choice waits above the hand; skipping it and answering it
    fresh(); put('Season of Growth', 'bf'); lib('Forest', 'Island'); play('Serra Angel'); o.wait = row(); o.shown = document.querySelectorAll('#test .twait .twi').length; $('#test [data-act=tWait]').click(); o.ask = sheet.last; $('#sheet [data-act=close]').click(); o.closed = [row().length, $('#sheet').hidden]; $('#test [data-act=tWait]').click(); $('#sheet [data-act=tSSto][data-v=bottom]').click(); $('#sheet [data-act=tSSdone]').click(); o.done = [row().length, T.lib.map(c => c.n).join()]; A.tUndo(); o.back = [row().length, T.lib.map(c => c.n).join()]; $('#test [data-act=tWaitX]').click(); o.skip = row().length;
    // with the switch off nothing happens on its own
    fresh(); S.tTrig = false; put('Impact Tremors', 'bf'); play('Serra Angel'); o.off = [T.dmg, row().length]; delete S.tTrig;
    // the list of what happened, kept with the game
    fresh(); put('Impact Tremors', 'bf'); play('Serra Angel'); A.tLog(); o.log = [sheet.last, /Turn 3/i.test(shText()), /Impact Tremors/.test(shText())]; closeSheet(); A.tUndo(); o.logUndo = (T.hist || []).length; return o;
  });
  assert.deepStrictEqual(r, { enter: [3, 41, 'Impact Tremors: 3 damage · Soul Warden: gained 1 life'], enterUndo: [0, 40, 1, 2], landfall: 'Scute Swarm,Forest,Insect', six: 'Insect,Scute Swarm', cast: [1, 'Preordain: scry 2', false], upkeep: [2, 39], loop: [true, true, true], wait: ['Season of Growth: scry 1.'], shown: 1, ask: 'Season of Growth: scry 1', closed: [1, true], done: [0, 'Island,Forest'], back: [1, 'Forest,Island'], skip: 0, off: [0, 0], log: ['What happened', true, true], logUndo: 0 });
  assert.deepStrictEqual(errs, []); await close();
});

check('Valakut Exploration: the cards it exiles get played or deal damage, in play-outs and in the tester', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(() => { const o = {}, V = 'Valakut Exploration';
    CARDS[V] = { n: V, t: 'Enchantment', mc: '{2}{R}', cmc: 3, ci: ['R'], lg: 'legal', img: '', o: "Landfall — Whenever a land you control enters, exile the top card of your library. You may play that card for as long as it remains exiled.\nAt the beginning of your end step, if there are cards exiled with this enchantment, put them into their owner's graveyard, then this enchantment deals that much damage to each opponent." };
    const mk = (n, mv, x) => CARDS[n] = { n, t: 'Artifact', mc: '{' + mv + '}', cmc: mv, ci: [], lg: 'legal', img: '', o: '' }; mk('Free Thing', 0); mk('Big Thing', 14); mk('Blank', 3);
    // tester: a land exiles the top card, and what's left at the end of the turn hits everyone
    fresh(); put(V, 'bf'); lib('Shock', 'Forest', 'Shock'); play('Mountain'); o.ex = [T.ex.map(c => tFace(c).n).join(), tCanPlay(T.ex[0]), T.dmg]; A.tNext(); o.end = [T.ex.length, T.gy.map(c => tFace(c).n).join(), T.dmg / tFoeN()];
    // nothing exiled with it, nothing happens; a card something else exiled stays where it is
    fresh(); put(V, 'bf'); put('Shock', 'ex'); lib('Forest', 'Forest'); A.tNext(); o.none = [T.ex.length, T.dmg];
    // play-outs
    location.hash = 'deck'; route(); const d = deck(), run = L => { d.cmd = []; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); for (const k in DSIM) delete DSIM[k]; return dmgSim(d) };
    const c = dmgCard(V); o.read = [c.dmg, c.skip, c.miss.length, c.parts.map(q => q.on).join()];
    const big = run([['Mountain', 45], [V, 20], ['Big Thing', 35]]), free = run([['Mountain', 45], [V, 20], ['Free Thing', 35]]), off = run([['Mountain', 45], ['Blank', 20], ['Big Thing', 35]]);
    o.sim = [big.med[8] > 5, free.med[8] < big.med[8], off.med[8] === 0, big.src[0][0] === V, big.pieces.includes(V), big.perLand > 0]; o.med = [big.med[8], free.med[8]]; return o });
  const { med, ...x } = r;
  assert.deepStrictEqual(x, { ex: ['Shock', true, 0], end: [0, 'Shock', 1], none: [1, 0], read: [true, false, 0, 'land,end'], sim: [true, true, true, true, true, true] }, 'median by turn 8: ' + med);
  assert.deepStrictEqual(errs, []); await close();
});

check('play-outs read landfall, X counters, Spree, Offspring and tokens for others the way the cards say', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  const r = await p.evaluate(ROWS => { const o = {}; const mv = s => (s.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (/\d/.test(x) ? +x.slice(1, -1) : x === '{X}' ? 0 : 1), 0);
    for (const [n, t, mc, pt, tx] of ROWS) CARDS[n] = { n, t, mc, cmc: mv(mc), pt, ci: [], lg: 'legal', img: '', o: tx, pm: /Add \{C\}/.test(tx) ? ['C'] : [] };
    for (const n of ['Mountain', 'Forest']) CARDS[n] = { n, t: 'Basic Land — ' + n, mc: '', cmc: 0, ci: [n[0] === 'M' ? 'R' : 'G'], pm: [n[0] === 'M' ? 'R' : 'G'], lg: 'legal', img: '', o: '' }; CARDS.Blank = { n: 'Blank', t: 'Artifact', mc: '{9}', cmc: 9, ci: [], lg: 'legal', img: '', o: '' };
    const c = dmgCard, tr = (n, k) => c(n).parts.find(q => q.k === (k || 'trig') ); o.miss = ROWS.map(x => x[0]).filter(n => c(n).miss.length);
    o.riker = [tr(ROWS[0][0]).on, tr(ROWS[0][0]).revL, tr(ROWS[0][0]).tmp]; o.nth = c('Captain Michael Burnham').parts.map(q => q.nth || 0); o.fire = [!!tr('Fated Firepower', 'amp').ax, c('Fated Firepower').xct];
    o.spree = [c('Three Steps Ahead').cost, c('Three Steps Ahead').draws, c('Three Steps Ahead').disc]; o.beast = !!c('Beast Within').toks; o.farseek = c('Farseek').ramp.types.join(); o.ent = c('Entish Restoration').ramp.p4;
    o.loot = [tr("Artist's Talent").rum, tr('Anthropological Mission').dsc, tr('Anthropological Mission').dscN]; o.dev = [c('Genesis Device').shf, c('Genesis Device').ramp.bf]; o.lith = c("Nahiri's Lithoforming").lith; o.offs = c('Coruscation Mage').offs;
    location.hash = 'deck'; route(); const d = deck(), run = L => { d.cmd = []; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); for (const k in DSIM) delete DSIM[k]; return dmgSim(d) }, sum = r => r.med.reduce((a, v) => a + v, 0);
    const base = run([['Mountain', 45], ['Sabotender', 20], ['Blank', 35]]); o.base = sum(base);
    const w = run([['Mountain', 45], ['Sabotender', 20], [ROWS[0][0], 5], ['Blank', 30]]), f = run([['Mountain', 45], ['Sabotender', 20], ['Fated Firepower', 5], ['Blank', 30]]), off = run([['Mountain', 45], ['Coruscation Mage', 20], ['Sol Ring', 35]]);
    o.more = [sum(w) > sum(base), sum(f) > sum(base), w.lf, off.src.every(x => !/token/.test(x[0]))]; return o }, [["Will Riker, First in the Field", "Legendary Creature — Human Officer", "{3}{R}", "", "At the beginning of combat on your turn, reveal cards from the top of your library until you reveal two land cards. Put those land cards onto the battlefield and the rest on the bottom of your library in a random order. Sacrifice those lands at the beginning of your next end step."], ["Captain Michael Burnham", "Legendary Creature — Human Officer", "{2}{R}", "", "Trample\nLandfall — Whenever a land you control enters, Captain Burnham deals 1 damage to each opponent. If this is the second time this ability has resolved this turn, put a +1/+1 counter on Captain Burnham."], ["Fated Firepower", "Enchantment", "{X}{R}{R}{R}", "", "Flash\nThis enchantment enters with X fire counters on it.\nIf a source you control would deal damage to an opponent or a permanent an opponent controls, it deals that much damage plus an amount of damage equal to the number of fire counters on this enchantment instead."], ["Genesis Device", "Legendary Artifact", "{2}{G}", "", "When Genesis Device enters, search your library for a basic land card or Planet card, put it onto the battlefield tapped, then shuffle.\n{3}{G}{G}, {T}, Sacrifice Genesis Device: Sacrifice any number of lands you control, then search your library for up to that many land cards, put them onto the battlefield tapped, then shuffle. Activate only as a sorcery."], ["Nahiri's Lithoforming", "Sorcery", "{X}{R}{R}", "", "Sacrifice X lands. For each land sacrificed this way, draw a card. You may play X additional lands this turn. Lands you control enter tapped this turn."], ["Coruscation Mage", "Creature — Otter Wizard", "{1}{R}", "", "Offspring {2} (You may pay an additional {2} as you cast this spell. If you do, when this creature enters, create a 1/1 token copy of it.)\nWhenever you cast a noncreature spell, this creature deals 1 damage to each opponent."], ["Spelunking", "Enchantment", "{2}{G}", "", "When this enchantment enters, draw a card, then you may put a land card from your hand onto the battlefield. If you put a Cave onto the battlefield this way, you gain 4 life.\nLands you control enter untapped."], ["Urza's Saga", "Enchantment Land — Urza's Saga", "", "", "(As this Saga enters and after your draw step, add a lore counter. Sacrifice after III.)\nI — This Saga gains \"{T}: Add {C}.\"\nII — This Saga gains \"{2}, {T}: Create a 0/0 colorless Construct artifact creature token with 'This token gets +1/+1 for each artifact you control.'\"\nIII — Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle."], ["Three Steps Ahead", "Instant", "{U}", "", "Spree (Choose one or more additional costs.)\n+ {1}{U} — Counter target spell.\n+ {3} — Create a token that's a copy of target artifact or creature you control.\n+ {2} — Draw two cards, then discard a card."], ["Beast Within", "Instant", "{2}{G}", "", "Destroy target permanent. Its controller creates a 3/3 green Beast creature token."], ["Farseek", "Sorcery", "{1}{G}", "", "Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle."], ["Entish Restoration", "Instant", "{2}{G}", "", "Sacrifice a land. Search your library for up to two basic land cards, put them onto the battlefield tapped, then shuffle. If you control a creature with power 4 or greater, instead search your library for up to three basic land cards, put them onto the battlefield tapped, then shuffle."], ["Artist's Talent", "Enchantment — Class", "{1}{R}", "", "(Gain the next level as a sorcery to add its ability.)\nWhenever you cast a noncreature spell, you may discard a card. If you do, draw a card.\n{2}{R}: Level 2\nNoncreature spells you cast cost {1} less to cast.\n{2}{R}: Level 3\nIf a source you control would deal noncombat damage to an opponent or a permanent an opponent controls, it deals that much damage plus 2 instead."], ["Anthropological Mission", "Enchantment", "{2}{U}", "", "Whenever you cast a noncreature spell, put a quest counter on this enchantment. Draw a card. Then discard a card unless this enchantment has three or more quest counters on it."], ["Sabotender", "Creature — Plant", "{1}{R}", "", "Reach\nLandfall — Whenever a land you control enters, this creature deals 1 damage to each opponent."], ["Sol Ring", "Artifact", "{1}", "", "{T}: Add {C}{C}."]]);
  const { base, ...x } = r;
  assert.deepStrictEqual(x, { miss: ["Urza's Saga"], riker: ['cbt', 2, 1], nth: [0, 2], fire: [true, 1], spree: [3, 2, 1], beast: false, farseek: 'Plains,Island,Swamp,Mountain', ent: 3, loot: [1, 1, 3], dev: [5, 1], lith: 1, offs: 2, more: [true, true, true, true] }, 'plain list: ' + base);
  assert.deepStrictEqual(errs, []); await close();
});

check('How many lands: fetches and land ramp say what they can find and how often it is gone', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  const r = await p.evaluate(() => { const mk = (n, t, mc, cmc, o, pm) => CARDS[n] = { n, t, mc, cmc, ci: [], pm: pm || [], lg: 'legal', img: '', o };
    mk('Forest', 'Basic Land — Forest', '', 0, '({T}: Add {G}.)', ['G']); mk('Island', 'Basic Land — Island', '', 0, '({T}: Add {U}.)', ['U']); mk('Breeding Pool', 'Land — Forest Island', '', 0, '({T}: Add {G} or {U}.)', ['G', 'U']);
    const f = (n, a, b) => mk(n, 'Land', '', 0, `{T}, Pay 1 life, Sacrifice this land: Search your library for a ${a} or ${b} card, put it onto the battlefield, then shuffle.`);
    f('Windswept Heath', 'Forest', 'Plains'); f('Verdant Catacombs', 'Swamp', 'Forest'); f('Marsh Flats', 'Plains', 'Swamp'); f('Misty Rainforest', 'Forest', 'Island');
    mk('Rampant Growth', 'Sorcery', '{1}{G}', 2, 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.'); mk('Blank', 'Artifact', '{9}', 9, '');
    const d = deck(); d.cmd = []; d.cards = [['Forest', 3], ['Island', 25], ['Breeding Pool', 1], ['Windswept Heath', 1], ['Verdant Catacombs', 1], ['Marsh Flats', 1], ['Misty Rainforest', 1], ['Rampant Growth', 6], ['Blank', 60]].map(([n, q]) => ({ n, q, s: 'u' }));
    const G = smSeek(d), X = smWatch(d, 200, 'x'); X.tg = G; X.to = 200; dmgSim(d, 0, X); const E = document.createElement('div'); E.innerHTML = smSeekHtml(G); const none = E.querySelector('h3').textContent; E.innerHTML = smSeekHtml(G.filter(g => g.q > 5));
    return { rows: G.map(g => [g.w, g.q, g.c.length]), no: [G[0].no[5] === G[0].n[5], G[1].no[8] > G[3].no[8], G[1].n[5]], none, ok: E.querySelector('h3').textContent, blank: smSeekHtml([]) } });
  assert.deepStrictEqual(r, { rows: [['Plains or Swamp', 0, 1], ['Forest', 4, 2], ['Basic lands', 28, 1], ['Island or Forest', 29, 1]], no: [true, true, 200], none: "Marsh Flats can't find anything", ok: 'Your fetches and ramp have enough to find', blank: '' });
  assert.deepStrictEqual(errs, []); await close();
});

check('play-outs know when lands come in untapped, and surveil lands help delirium', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  const r = await p.evaluate(() => { const o = {}, mk = (n, t, mc, cmc, tx, pm) => CARDS[n] = { n, t, mc, cmc, ci: [], pm: pm || [], lg: 'legal', img: '', o: tx, pt: /Creature/.test(t) ? '1/1' : '' };
    mk('Mountain', 'Basic Land — Mountain', '', 0, '({T}: Add {R}.)', ['R']); mk('Glade', 'Land — Mountain Forest', '', 0, '({T}: Add {R} or {G}.)\nThis land enters tapped unless you control two or more basic lands.', ['R', 'G']);
    mk('Springs', 'Land — Island Mountain', '', 0, '({T}: Add {U} or {R}.)\nThis land enters tapped unless your opponents control eight or more lands.', ['U', 'R']); mk('Tapped', 'Land — Mountain Forest', '', 0, '({T}: Add {R} or {G}.)\nThis land enters tapped.', ['R', 'G']);
    mk('Falls', 'Land — Mountain Forest', '', 0, '({T}: Add {R} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.', ['R', 'G']);
    mk('Bolt', 'Instant', '{R}', 1, 'Bolt deals 3 damage to any target.'); mk('Relic', 'Artifact', '{9}', 9, ''); mk('Bear', 'Creature — Bear', '{9}', 9, ''); mk('Aura', 'Enchantment', '{9}', 9, '');
    mk('Seer', 'Creature — Human', '{R}', 1, 'Delirium — As long as there are four or more card types among cards in your graveyard, you may play the top card of your library.');
    o.tap = ['Mountain', 'Glade', 'Springs', 'Tapped', 'Falls'].map(n => { const m = msimCard(n); return [m.tap || 0, m.b || 0, m.sv || 0] });
    const d = deck(); d.cmd = []; const run = L => { d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); const X = smWatch(d, 400, 'z'); X.to = 400; dmgSim(d, 0, X); return X.A }, cap = (A, t) => A.T[t].c / A.T[t].n;
    const w = n => run([['Mountain', 20], [n, 20], ['Relic', 60]]), a = w('Tapped'), g = w('Glade'), s = w('Springs'); o.more = [cap(g, 5) > cap(a, 5) + .1, cap(s, 5) > cap(a, 5) + .1, Math.abs(cap(s, 2) - cap(a, 2)) < .05];
    const top = n => run([[n, 45], ['Bolt', 15], ['Seer', 10], ['Relic', 10], ['Bear', 10], ['Aura', 10]]); const E = n => { const z = top(n).T[10]; return z.l / z.n }; o.del = E('Falls') > E('Tapped'); return o });
  assert.deepStrictEqual(r, { tap: [[0, 1, 0], [{ basics: 2 }, 0, 0], [{ turn: 3 }, 0, 0], [1, 0, 0], [1, 0, 1]], more: [true, true, true], del: true });
  assert.deepStrictEqual(errs, []); await close();
});

check('Recommend a land base: three budgets, basics kept for ramp, duds and original duals left out', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  await p.evaluate(() => { const mk = (n, t, mc, cmc, o, x) => CARDS[n] = { n, t, mc, cmc, ci: [], pm: [], lg: 'legal', img: '', o, ...x };
    mk('Forest', 'Basic Land — Forest', '', 0, '({T}: Add {G}.)', { pm: ['G'] }); mk('Mountain', 'Basic Land — Mountain', '', 0, '({T}: Add {R}.)', { pm: ['R'] });
    mk('Boss', 'Legendary Creature — Goblin', '{R}{G}', 2, '', { ci: ['R', 'G'], pt: '3/3' }); mk('Red Bear', 'Creature — Bear', '{R}{R}', 2, '', { pt: '3/3' }); mk('Green Bear', 'Creature — Bear', '{G}{G}', 2, '', { pt: '3/3' });
    mk('Rampant Growth', 'Sorcery', '{1}{G}', 2, 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.'); mk('Boseiju', 'Legendary Land', '', 0, '{T}: Add {G}.\nChannel — {1}{G}, Discard this card: Destroy target artifact.', { pm: ['G'] });
    window.LL = [['Panorama', 'Land', '{T}: Add {C}.\n{1}, {T}, Sacrifice this land: Search your library for a basic Forest, Mountain, or Plains card, put it onto the battlefield tapped, then shuffle.', .1], ['Taiga', 'Land — Mountain Forest', '({T}: Add {R} or {G}.)', 400], ['Cheap Dual', 'Land', '{T}: Add {R} or {G}.', 1], ['Mid Dual', 'Land', '{T}: Add {R} or {G}.', 70], ['Big Dual', 'Land', '{T}: Add {R} or {G}.', 200], ['Card Room', 'Land', '{T}: Add {C}.\n{3}, {T}, Pay life equal to the number of colors in your commanders\' color identity: Draw a card.', 1], ['Pit', 'Land', '{T}: Add {C}.\n{T}, Sacrifice this land: Destroy target land.', 1], ['Gruul Guildgate', 'Land — Gate', 'This land enters tapped.\n{T}: Add {R} or {G}.', .1], ['Slow Shores', 'Land', '{T}: Add {C}.\n{1}, {T}: Add one mana of any color.', .1], ['Surveil Dual', 'Land — Mountain Forest', '({T}: Add {R} or {G}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.', 1]];
    window.sf = async () => ({ data: LL.map(([n, t, o, u]) => ({ name: n, type_line: t, oracle_text: o, cmc: 0, color_identity: /Room|Pit/.test(n) ? [] : ['R', 'G'], produced_mana: /Room|Pit/.test(n) ? ['C'] : ['R', 'G'], prices: { usd: String(u) }, legalities: { commander: 'legal' }, games: ['paper'] })), has_more: false });
    const d = S.decks[0]; d.cmd = ['Boss']; d.cards = [['Forest', 18], ['Mountain', 17], ['Boseiju', 1], ['Red Bear', 27], ['Green Bear', 27], ['Rampant Growth', 9]].map(([n, q]) => ({ n, q, s: 'u' })); S.simD = d.id; location.hash = 'simulate'; route(); A.smBase() });
  const run = async () => { await p.evaluate(() => A.smBaseGo()); await p.waitForSelector('.smbt', { timeout: 60000 }); return p.evaluate(() => { const R = UI.smB; return { tried: Object.keys(R.SC), inn: R.lv.map(x => x.inn), out: R.lv.flatMap(x => x.out), out0: R.lv[0].out, out2: R.lv[2].out, on: [R.now.on, R.lv[2].on], col: [R.now.col, R.lv[2].col], need: R.need, basics: R.lv.map(x => 35 - x.out.length), lock: R.lock, duds: R.duds, buy: R.lv.map(x => x.buy), og: OGD.length } }) };
  const r = await run(); const has = (i, n) => r.inn[i].includes(n);
  assert.deepStrictEqual([r.tried.includes('Gruul Guildgate'), r.tried.includes('Taiga'), r.tried.includes('Slow Shores'), r.tried.includes('Panorama'), r.duds, r.lock], [false, false, false, false, 1, ['Boseiju']]);
  assert.deepStrictEqual([has(0, 'Cheap Dual'), has(0, 'Mid Dual'), has(0, 'Big Dual'), has(1, 'Big Dual'), has(2, 'Big Dual')], [true, false, false, false, true], JSON.stringify(r.inn)); assert.ok(has(1, 'Mid Dual') && r.buy[0] <= 50 && r.buy[1] <= 150, JSON.stringify(r.buy));
  assert.ok(r.out.every(n => /^(Forest|Mountain)$/.test(n)) && r.need > 0 && r.basics.every(b => b >= Math.min(r.need, 35)) && r.col[1] < r.col[0], JSON.stringify(r));
  // utility lands: what they're for, added by hand in place of a basic, and the row on the deck page
  const ut = await p.evaluate(async () => { const o = {}, d = S.decks[0], R = UI.smB; o.w = ['Card Room', 'Pit'].map(n => R.UT[n] && [R.UT[n].w, R.UT[n].f]); const n0 = smBSw(R, R.i).inn.length, b = document.querySelector('[data-act=smBPk][data-n="Pit"]'); b.click(); const w = smBSw(R, R.i); o.add = [w.inn.length - n0, w.inn.includes('Pit'), w.out.every(isBasic), document.querySelector('[data-act=smBPk][data-n="Pit"]').textContent]; await new Promise(r => { const t = setInterval(() => { if (R.lv[R.i].pk === 'Pit') { clearInterval(t); r() } }, 50) }); document.querySelector('[data-act=smBPk][data-n="Pit"]').click(); o.back = smBSw(R, R.i).inn.length - n0;
    o.row = [d.lbR.on === Math.round(R.now.on * 100), /On time in \d+ of 100/.test(lbRow(d))]; closeSheet(); A.smBase(); o.kept = !!document.querySelector('.smbt'); d.cards[3].q--; o.stale = /Tap to find/.test(lbRow(d)); A.smBase(); o.gone = !document.querySelector('.smbt'); d.cards[3].q++; A.smBase();
    S.coll.Taiga = 1; o.free = [smFree('Taiga'), smFree('Forest')]; S.simOwnPay = true; o.free.push(smFree('Taiga'), smFree('Forest')); S.simOwnPay = false; delete S.coll.Taiga; return o });
  assert.deepStrictEqual(ut, { w: [['Draws cards with mana you have left', 1], ['Answers a problem land', 0]], add: [1, true, true, 'Added'], back: 0, row: [true, true], kept: true, stale: true, gone: true, free: [true, true, false, true] });
  // swaps go in and come back out, and cards that care about Gates keep them
  const u = await p.evaluate(() => { const o = {}, d = S.decks[0], n = total(d); hit = s => document.querySelector(s).click(); hit('[data-act=smBLv][data-i="2"]'); hit('[data-act=smBUse]'); o.in = [d.cards.some(c => c.n === 'Big Dual'), total(d) === n]; hit('#toast button'); const e = S.decks[0]; o.undo = [e.cards.some(c => c.n === 'Big Dual'), total(e) === n]; CARDS['Green Bear'].o = 'This creature gets +1/+1 for each Gate you control.'; o.care = [smLandCare(e)('Gruul Guildgate'), smLandCare(e)('Boseiju')]; CARDS['Green Bear'].o = ''; A.smBase(); hit('[data-act=smBK][data-k=og]'); o.og = S.simOg; return o });
  assert.deepStrictEqual(u, { in: [true, true], undo: [false, true], care: [true, false], og: true });
  // on a small budget, a pricey land with another job goes too
  await p.evaluate(() => { CARDS.Boseiju.p = 100 }); const r2 = await run(); assert.ok(r2.tried.includes('Taiga')); assert.deepStrictEqual([r2.out0.includes('Boseiju'), r2.out2.includes('Boseiju'), r2.buy[0] <= 50], [true, false, true], JSON.stringify(r2)); assert.deepStrictEqual(errs, []); await close();
});

check('Land base options: kinds of lands, own budget, limits, and filling up a deck that is short on lands', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  const o = await p.evaluate(() => { const o = {}, mk = (n, t, ox, x) => CARDS[n] = { n, t, mc: '', cmc: 0, ci: [], pm: [], lg: 'legal', img: '', o: ox, ...x };
    mk('Swamp', 'Basic Land — Swamp', '({T}: Add {B}.)', { pm: ['B'] }); mk('Mountain', 'Basic Land — Mountain', '({T}: Add {R}.)', { pm: ['R'] });
    const br = { pm: ['B', 'R'] }; mk('Suite', 'Land', 'This land enters tapped unless you have two or more opponents.\n{T}: Add {B} or {R}.', br); mk('Crypt', 'Land — Swamp Mountain', "({T}: Add {B} or {R}.)\nAs this land enters, you may pay 2 life. If you don't, it enters tapped.", br); mk('Springs', 'Land', '{T}: Add {C}.\n{T}: Add {B} or {R}. This land deals 1 damage to you.', br);
    mk('Mire', 'Land', '{T}, Pay 1 life, Sacrifice this land: Search your library for a Swamp or Mountain card, put it onto the battlefield, then shuffle.'); mk('Tarn', 'Land', '{T}, Pay 1 life, Sacrifice this land: Search your library for an Island or Mountain card, put it onto the battlefield, then shuffle.'); mk('Vista', 'Land', '{T}, Pay 1 life, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield, then shuffle.');
    mk('Overlook', 'Land', 'When this land enters, sacrifice it. When you do, search your library for a basic Swamp, Mountain, or Forest card, put it onto the battlefield tapped, then shuffle and you gain 1 life.'); mk('Summit', 'Land', 'This land enters tapped unless you control a Swamp or a Mountain.\n{T}: Add {B} or {R}.', br); mk('Theater', 'Land — Swamp Mountain', '({T}: Add {B} or {R}.)\nThis land enters tapped.\nWhen this land enters, surveil 1.', br); mk('Temple', 'Land', 'This land enters tapped.\nWhen this land enters, scry 1.\n{T}: Add {B} or {R}.', br);
    UI.smCi = ['B', 'R']; o.k = ['Suite', 'Crypt', 'Springs', 'Mire', 'Tarn', 'Vista', 'Overlook', 'Summit', 'Theater', 'Temple'].map(n => smLandK(n, ['B', 'R']).join()); o.life = ['Suite', 'Crypt', 'Springs'].map(smLife); o.why = smLandWhy('Suite');
    // a deck with 62 spells and 4 lands gets the rest of its lands, more of the color its spells need
    mk('Boss', 'Legendary Creature — Goblin', '', { mc: '{B}{R}', cmc: 2, ci: ['B', 'R'], pt: '3/3' }); mk('Red Bear', 'Creature — Bear', '', { mc: '{R}{R}', cmc: 2, pt: '3/3' }); mk('Black Bear', 'Creature — Bear', '', { mc: '{B}', cmc: 1, pt: '2/2' });
    const d = S.decks[0], ls = landSecOf(d); ls.target = 37; d.cmd = ['Boss']; d.cards = [['Swamp', 4, ls.id], ['Red Bear', 31, 'u'], ['Black Bear', 31, 'u']].map(([n, q, s]) => ({ n, q, s })); save(); location.hash = 'deck'; route();
    o.pad = lbPad(d); o.fill = lbFill(d, o.pad); o.rows = ['sec', 'type'].map(g => { UI.group = g; rerender(); return document.querySelectorAll('.lbrow').length + ' ' + document.querySelector('.lbrow .muted').textContent }); UI.group = 'sec'; S.simNoFill = true; o.noFill = lbPad(d); S.simNoFill = false; openFill(ls.id); o.inFill = !!document.querySelector('#sheet [data-act=lbOpen]');
    const L = [['Suite', 11], ['Crypt', 7], ['Springs', 1], ['Mire', 30], ['Tarn', 12], ['Temple', 1]]; window.sf = async () => ({ data: L.map(([n, u]) => ({ name: n, type_line: CARDS[n].t, oracle_text: CARDS[n].o, cmc: 0, color_identity: [], produced_mana: CARDS[n].pm, prices: { usd: String(u) }, legalities: { commander: 'legal' }, games: ['paper'] })), has_more: false });
    A.lbOpen(); o.quick = [...document.querySelectorAll('#sheet [data-act=smBK]')].map(b => b.dataset.k + b.getAttribute('aria-pressed')); A.smBOpts(); const hit = k => document.querySelector(`#sheet [data-act=smBK][data-k=${k}]`).click(), set = (k, v) => { const e = document.querySelector(`#sheet [data-lb=${k}]`); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })) };
    hit('off'); hit('pain'); set('bud', '60'); set('B', '20'); set('T', '0'); o.set = [S.simNoK, S.simBud, d.lbB, d.lbT, document.querySelector('#sheet [data-k=off] .sw').className]; A.smBase(); o.chg = /5 changed/.test(document.querySelector('[data-act=smBOpts]').textContent); return o });
  assert.deepStrictEqual(o.k, ['bond', 'shock', 'pain', 'fetch', 'fetch,off', 'basic', 'basic', 'cond', 'surv', 'tap']); assert.ok(o.life[0] === 0 && o.life[1] > 0 && o.life[2] > o.life[1]); assert.match(o.why, /untapped with two or more opponents/);
  assert.deepStrictEqual([o.pad, o.fill.Swamp + o.fill.Mountain, o.fill.Mountain > o.fill.Swamp, o.noFill, o.inFill], [33, 33, true, 0, true]); assert.deepStrictEqual(o.rows, ['1 4 of 37 lands. Tap to find the other 33', '1 4 of 37 lands. Tap to find the other 33']);
  assert.deepStrictEqual([o.quick, o.set, o.chg], [['uttrue', 'offtrue', 'ogfalse', 'freetrue'], [['off', 'pain'], 60, 20, 0, 'sw'], true]);
  await p.evaluate(() => A.smBaseGo()); await p.waitForSelector('.smbt', { timeout: 60000 });
  const r = await p.evaluate(() => { const R = UI.smB, d = S.decks[0], o = { tried: Object.keys(R.SC).filter(n => !isBasic(n)).sort(), lv: R.lv.map(x => x.l), in0: R.lv[0].inn.filter(n => !isBasic(n)).sort(), buy: R.lv[0].buy }; document.querySelector('[data-act=smBLv][data-i="0"]').click(); document.querySelector('[data-act=smBUse]').click(); o.after = [cnt(main(d).filter(c => pureLand(c.n))), cnt(main(d).filter(c => isBasic(c.n))) >= 20, d.cards.some(c => c.n === 'Suite'), cnt(d.cards.filter(c => c.s === 'm'))]; document.querySelector('#toast button').click(); o.undo = cnt(main(S.decks[0]).filter(c => pureLand(c.n)));
    smBOptSheet(); A.smBReset(); o.reset = smBChg(S.decks[0]); return o });
  assert.deepStrictEqual(r.tried, ['Crypt', 'Mire', 'Suite', 'Temple'].filter(n => r.tried.includes(n))); assert.ok(r.tried.includes('Suite') && r.in0.includes('Suite') && !r.in0.includes('Temple') && r.buy <= 60, JSON.stringify(r));
  assert.deepStrictEqual([r.lv, r.after, r.undo, r.reset], [['Under $60', 'Any price'], [37, true, true, 0], 4, 0]); assert.deepStrictEqual(errs, []); await close();
});

check('play-outs use utility lands: cards with spare mana, haste, bigger attackers', async () => {
  const { p, errs, close } = await open({ look: 'plain' });
  const r = await p.evaluate(() => { const mk = (n, t, mc, cmc, o, x) => CARDS[n] = { n, t, mc, cmc, ci: [], pm: [], lg: 'legal', img: '', o, ...x }, R = '{T}: Add {R}.', C = '{T}: Add {C}.';
    mk('Boss', 'Legendary Creature — Goblin', '{9}{R}', 10, '', { ci: ['R'], pt: '1/1' }); mk('Big Bear', 'Creature — Bear', '{3}{R}', 4, '', { pt: '6/6' }); mk('Small Bear', 'Creature — Bear', '{1}{R}', 2, '', { pt: '2/2' });
    mk('Blank Red', 'Land', '', 0, R, { pm: ['R'] }); mk('Glory', 'Land', '', 0, R + '\n{R}, {T}, Exert this land: Add {R}{R}. If any of that mana is spent on a creature spell, it gains haste until end of turn. (An exerted permanent won\'t untap during your next untap step.)', { pm: ['R'] });
    mk('Study', 'Land', '', 0, R + '\n{2}, {T}, Pay 1 life: Draw a card.', { pm: ['R'] }); mk('Run', 'Land', '', 0, R + '\n{X}{R}, {T}: Target creature gets +X/+0 and gains trample until end of turn.', { pm: ['R'] }); mk('Odd', 'Land', '', 0, C + '\n{1}, {T}: Target Goblin creature gains haste until end of turn.\n{2}, {T}, Discard a card: Draw a card.');
    const one = (l, c, q = 54) => { const d = S.decks[0]; d.cmd = ['Boss']; d.cards = [{ n: l, q: 40, s: 'u' }, { n: 'Blank Red', q: 59 - q, s: 'u' }, { n: c, q, s: 'u' }]; const x = smWatch(d, 200, 'x'); x.from = 0; x.to = 200; dmgSim(d, 0, x); return smAvg(x.A.one) };
    return { acts: ['Glory', 'Study', 'Run', 'Odd'].map(n => landActs(n).map(a => a.ex ? 'haste' : a.px ? 'x' : a.dr ? 'draw' + a.c : '?').join()), big: one('Blank Red', 'Big Bear') - one('Glory', 'Big Bear'), draw: one('Blank Red', 'Small Bear', 24) - one('Study', 'Small Bear', 24), pump: one('Blank Red', 'Small Bear') - one('Run', 'Small Bear') } });
  assert.deepStrictEqual(r.acts, ['haste', 'draw2', 'x', '']); assert.ok(r.big > .1 && r.draw > .1 && r.pump > .1, JSON.stringify(r)); assert.deepStrictEqual(errs, []); await close();
});

check('tester: attacking, sizes, cheaper spells, X, split cards and clones', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async () => {
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)); let c; const lands = (...l) => l.forEach(n => put(n, 'bf'));
    // attack: attackers tap, triggers happen, damage is added up with anthems and double strike
    fresh(); ['Hellrider', 'Fencing Ace', 'Glorious Anthem'].forEach(n => put(n, 'bf')); tDo(() => A.tAtk()); o.atkSheet = [sheet.last, document.querySelectorAll('#sheet [data-act=tAtkTog]').length]; $('#sheet [data-act=tAtkGo]').click(); await w(5); if (row().length) $('#test [data-act=tWait]').click(); o.attack = [T.dmg, at('bf')];
    fresh(); put('Utvara Hellkite', 'bf'); put('Serra Angel', 'bf'); tDo(() => A.tAtk()); document.querySelectorAll('#sheet [data-act=tAtkTog]')[1].click(); $('#sheet [data-act=tAtkGo]').click(); await w(5); o.hellkite = [T.dmg, at('bf')];
    // sizes on the card
    fresh(); put('Glorious Anthem', 'bf'); c = put('Serra Angel', 'bf'); o.size = tNow(c);
    // costs: medallion, Blasphemous Act, X
    S.tPay = true; fresh(); lands('Mountain', 'Mountain', 'Ruby Medallion', 'Goblin Guide', 'Soul Warden'); o.less = [tCost(put('Dragon Tempest', 'hand')).n, tCost(put('Blasphemous Act', 'hand')).n];
    fresh(); lands('Mountain', 'Mountain', 'Mountain', 'Mountain'); c = put('Shivan Devastator', 'hand'); A.tHand({ dataset: { id: c.id } }); o.x = UI.tx.v; $('#sheet [data-act=tXset][data-d="-1"]').click(); o.x1 = UI.tx.v; $('#sheet .pri').click(); o.xBody = [tNow(c), T.bf.filter(b => b.tapped).length];
    // split cards: each half has its own cost
    fresh(); lib('Forest', 'Plains'); lands('Island', 'Island'); c = put('Fire // Ice', 'hand'); A.tHand({ dataset: { id: c.id } }); [...document.querySelectorAll('#sheet [data-act=tCastGo]')].find(b => /Ice/.test(b.innerText)).click(); o.ice = [at('hand'), T.gy.length, T.bf.filter(b => b.tapped).length]; closeSheet();
    // a clone
    S.tPay = false; fresh(); put('Shivan Dragon', 'bf'); c = play('Clone'); await w(5); o.cloneAsk = sheet.last; [...document.querySelectorAll('#sheet [data-act=tAbPick],#sheet .item')].find(b => /Shivan/.test(b.innerText)).click(); const d = $('#sheet .pri'); if (d && !$('#sheet').hidden) d.click(); o.clone = [tFace(c).n, tNow(c)]; closeSheet();
    // a land that turns into a creature keeps itself untapped, and has its new ability while it attacks
    S.tPay = true; fresh(); lands('Mountain', 'Mountain', 'Mountain', 'Mountain'); c = put('Den of the Bugbear', 'bf'); tBfSheet(c.id); [...document.querySelectorAll('#sheet .item')].find(b => /becomes a 3\/2/.test(b.innerText)).click(); await w(5); o.den = [tNow(c), T.bf.filter(b => b.tapped).length]; tDo(() => A.tAtk()); $('#sheet [data-act=tAtkGo]').click(); await w(5); o.den.push(T.dmg);
    // wordings: "if" at the end, "unless", and drawing before discarding
    const rd = (x, n) => tSteps(x, { n, c: put('Sol Ring', 'bf'), trig: true }); o.words = [rd('Draw a card if you control a Dragon.').steps[0].iff === 'you control a Dragon', rd('Discard a card unless you attacked this turn.').steps[0].nif === 'you attacked this turn', rd('You may draw a card. If you do, discard a card.').full, rd('You may draw a card. If you do, discard a card.').steps[1].to]; return o;
  });
  assert.deepStrictEqual(r, { atkSheet: ['Attack', 2], attack: [11, 'Hellrider*,Fencing Ace*,Glorious Anthem'], hellkite: [6, 'Utvara Hellkite*,Serra Angel,Dragon'], size: '5/5', less: [1, 6], x: 3, x1: 2, xBody: ['2/2', 3], ice: ['Forest', 1, 2], cloneAsk: 'Copy a creature', clone: ['Shivan Dragon', '5/5'], den: ['3/2', 4, 4], words: [true, true, true, 'gy'] });
  assert.deepStrictEqual(errs, []); await close();
});

check('tester: the whole battlefield and your hand stay in view on every screen', async () => {
  for (const look of ['plain', 'R', 'A', 'work']) for (const [width, height] of look === 'plain' ? [[390, 844], [390, 664], [375, 667], [360, 640], [844, 390], [844, 340], [667, 325]] : [[390, 664], [844, 340]]) {
    const { p, errs, close } = await open({ look }); await p.setViewportSize({ width, height }); await triggerCards(p); const at = `${look} ${width}x${height}: `;
    const r = await p.evaluate(async () => {
      const bad = [], ck = (n, ok) => { if (!ok) bad.push(n) }, box = e => e.getBoundingClientRect(), $$ = q => [...document.querySelectorAll('#test ' + q)]; await new Promise(res => setTimeout(res, 80));
      const inside = (e, z) => { const b = box(e); return b.left >= z.left - 2 && b.right <= z.right + 2 && b.top >= z.top - 2 && b.bottom <= z.bottom + 2 }, scr = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
      S.tPay = true; fresh(); T.cmd = [{ id: 'cz1', n: T.cmdNames[0], cs: {} }]; [['Forest', 6], ['Mountain', 5], ['Plains', 2], ['Command Tower', 1], ['Sol Ring', 1], ['Ruby Medallion', 1], ['Impact Tremors', 1], ['Dragon Tempest', 1], ['Goblin Bombardment', 1], ['Soul Warden', 1], ['Scute Swarm', 1], ['Shivan Dragon', 1], ['Hellrider', 1], ['Serra Angel', 1], ['Young Pyromancer', 1], ['Utvara Hellkite', 1], ['Fencing Ace', 1]].forEach(([n, q]) => { for (let i = 0; i < q; i++) put(n, 'bf', { tapped: i % 3 === 2 }) });
      for (let i = 0; i < 5; i++) A.tTokQuick({ dataset: { n: 'Treasure', t: 'Token Artifact — Treasure' } }); closeSheet(); ['Blasphemous Act', 'Shivan Devastator', 'Clone', 'Preordain', 'Goblin Guide', 'Mountain', 'Fire // Ice'].forEach(n => put(n, 'hand')); put('Lightning Helix', 'ex', { until: T.turn }); tQAdd({ hand: 1, id: 'x', nm: 'Hellrider', txt: 'something only you can do' }); drawTest();
      const z = box($('.tzone')); ck('every permanent in view', $$('.tzone .tc').length === T.bf.length && $$('.tzone .tc').every(e => inside(e, z))); ck('nothing to scroll', $('.tzone').scrollHeight <= $('.tzone').clientHeight + 1); ck('cards big enough to tap', box($$('.tzone .tc:not(.tap)')[0]).height >= 34);
      const h = $$('.thand .tc'), hz = box($('.thand .tcards')); ck('whole hand in view', h.length === 9 && h.every((e, i) => { const a = box(e), b = i ? box(h[i - 1]) : null; return inside(e, scr) && (!b || a.right - b.right >= 26) }) && hz.right <= innerWidth + 1); ck('buttons on screen', $$('.tb1 button,.tb2 button,.tact button,.twait button').every(e => inside(e, scr))); ck('mana buttons', $$('.tpool button').every(e => box(e).top >= 0 && box(e).bottom <= innerHeight + 1));
      const rows = [box($('.tb2')), box($('.tact')), box($('.thand')), box($('.twait')), z]; ck('nothing overlaps', rows.every((a, i) => rows.every((b, j) => i === j || a.right <= b.left + 2 || b.right <= a.left + 2 || a.bottom <= b.top + 2 || b.bottom <= a.top + 2)));
      ck('piles', $$('.tstk').length === 4 && $$('.tstk .tn').map(e => e.innerText).includes('×6')); ck('beside the hand', $$('.thand .tx').map(e => e.querySelector('.tfrom').innerText).join() === 'Commander,Exile'); ck('outlines', !!$('.thand .tc.can') && getComputedStyle($('.thand .tc.can')).boxShadow !== 'none'); ck('land note', width() || /mana ready/.test($('.tr-land h3').innerText)); function width() { return document.documentElement.classList.contains('side') }
      // folded or whole, one choice in Settings
      A.tFold({ dataset: { v: 't' } }); const f = box($$('.tzone .tc:not(.tap)')[0]); A.tFold({ dataset: { v: 'w' } }); const wh = box($$('.tzone .tc:not(.tap)')[0]); ck('folded cards are wider than whole ones', f.width > wh.width && f.width > f.height && wh.height > wh.width); ck('whole cards fit too', width() || $$('.tzone .tc').every(e => inside(e, box($('.tzone'))))); A.tFold({ dataset: { v: '' } }); closeSheet(); return bad;
    });
    assert.deepStrictEqual(r, [], at + r.join(', ')); assert.deepStrictEqual(errs, []); await close();
  }
});

check('Sagas, Classes, Rooms, Cases, level up, Station and playing off the top', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await testerCards(p);
  const r = await p.evaluate(async () => {
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), mk = (n, t, mc, tx, pt, back) => { const f = [{ n, mc, t, o: tx, pt: pt || '' }, ...(back ? [back] : [])]; CARDS[n] = { n, t: back ? t + ' // ' + back.t : t, mc, o: f.map(x => x.o).join('\n'), pm: [], ci: [], lg: 'legal', img: '', img2: back && /^Ench.*Saga/.test(t) ? 'x' : '', cmc: 1, fx: f }; return n };
    mk('Hill', 'Basic Land — Mountain', '', '({T}: Add {R}.)'); CARDS.Hill.pm = ['R'];
    // Simulate: damage to each opponent by turn when this is the commander of a deck of only lands
    const run = (n, more) => { const d = { id: 'zz' + n, name: n, cmd: [n], sections: [{ id: 'x', name: 'X' }], cards: [{ n: 'Hill', q: 99, s: 'x' }, ...(more || [])], bracket: 3 }; return dmgSim(d, 5).med.slice(1, 8).map(x => Math.round(x)).join() };
    o.saga = run(mk('Fire Saga', 'Legendary Enchantment — Saga', '{R}', '(Reminder.)\nI, II — Fire Saga deals 2 damage to each opponent.\nIII — Embers — Each opponent loses 3 life.'));
    o.flip = run(mk('Egg Saga', 'Enchantment — Saga', '{R}', 'I — You gain 1 life.\nII — Exile this Saga, then return it to the battlefield transformed under your control.', '', { n: 'Big Bird', mc: '', t: 'Enchantment Creature — Bird', o: 'Flying', pt: '6/6' }));
    o.cls = run(mk('Fire Class', 'Legendary Enchantment — Class', '{R}', '(Reminder.)\nWhen this Class enters, it deals 1 damage to each opponent.\n{1}{R}: Level 2\nWhen this Class becomes level 2, it deals 3 damage to each opponent.\n{2}{R}: Level 3\nAt the beginning of your end step, Fire Class deals 2 damage to each opponent.'));
    o.room = run(mk('Hot Hall // Cold Hall', 'Enchantment — Room', '{R}', 'When you unlock this door, this Room deals 1 damage to each opponent.', '', { n: 'Cold Hall', mc: '{2}{R}', t: 'Enchantment — Room', o: 'When you unlock this door, this Room deals 5 damage to each opponent.', pt: '' }));
    o.kase = run(mk('Case of Land', 'Legendary Enchantment — Case', '{R}', 'When this Case enters, you gain 1 life.\nTo solve — You control three or more lands. (If unsolved, solve at the beginning of your end step.)\nSolved — At the beginning of your upkeep, Case of Land deals 2 damage to each opponent.'));
    o.lev = run(mk('Trainee', 'Legendary Creature — Human', '{R}', 'Level up {R}\nLEVEL 1-2\n3/3\nLEVEL 3+\n9/9\nFlying', '0/1'));
    mk('Rock Dog', 'Creature — Dog', '{R}', '', '3/3'); const sh = mk('Star Ship', 'Legendary Artifact — Spacecraft', '{R}', "Station (Tap another creature you control: Put charge counters equal to its power on this Spacecraft. Station only as a sorcery. It's an artifact creature at 3+.)\n3+ | Flying\nWhenever Star Ship attacks, it deals 2 damage to each opponent.", '1/5');
    const y = dmgCard(sh); o.ship = [y.sta, y.cre, y.fly, y.parts.map(q => q.on + q.lv).join(), y.lvs.map(z => z.lv + (z.cre ? 'c' : '') + (z.kw.fly ? 'f' : '')).join()]; o.miss = ['Fire Saga', 'Egg Saga', 'Fire Class', 'Hot Hall // Cold Hall', 'Case of Land', 'Trainee', sh].flatMap(n => dmgCard(n).miss);
    { const d = { id: 'zzs', name: 's', cmd: [sh], sections: [{ id: 'x', name: 'X' }], cards: [{ n: 'Hill', q: 55, s: 'x' }, { n: 'Rock Dog', q: 44, s: 'x' }], bracket: 3 }; o.crew = dmgSim(d, 20).src.some(x => x[0] === sh) }
    mk('Hex Tale', 'Enchantment — Saga', '{B}', 'I — Destroy target creature an opponent controls.\nII — You gain 1 life.'); o.kill = !!podCard('Hex Tale').rem;
    // which spells can come off the top
    const fit = (tx, l) => { mk('Seer', 'Creature — Elf', '{G}', tx, '1/1'); DMC.Seer = null; const q = dmgCard('Seer').parts.find(q => q.k === 'top'); wipe(); put('Seer', 'bf'); return [q ? l.filter(n => q.f && q.f(dmgCard(n))).join() + (q.once ? ' once' : '') : 'none', l.filter(n => { T.lib = []; put(n, 'lib'); return tTopOk(T.lib[0]) }).join()] };
    mk('Goblin Guard', 'Creature — Goblin', '{R}', '', '1/1'); mk('Blade', 'Artifact — Equipment', '{1}', 'Equip {1}'); const L = ['Goblin Guard', 'Blade', 'Rock Dog', 'Lightning Helix'];
    o.top = [fit('You may cast Goblin spells from the top of your library.', L), fit('You may cast Aura and Equipment spells from the top of your library.', L), fit('You may cast creature spells with power 3 or greater from the top of your library.', L), fit('Once each turn, you may cast an instant or sorcery spell from the top of your library.', L)];
    // Muad'Dib: only with four card types in the graveyard
    mk('Dune Seer', 'Creature — Human', '{G}', 'You may look at the top card of your library any time.\nLandfall — Whenever a land you control enters, you may mill a card.\nDelirium — As long as there are four or more card types among cards in your graveyard, you may play the top card of your library.', '3/3'); mk('Glow', 'Enchantment', '{W}', '');
    wipe(); put('Dune Seer', 'bf'); T.lib = []; put('Rock Dog', 'lib'); ['Hill', 'Rock Dog', 'Lightning Helix'].forEach(n => put(n, 'gy')); o.dune = [tTopOk(T.lib[0])]; put('Glow', 'gy'); o.dune.push(tTopOk(T.lib[0]), dmgCard('Dune Seer').parts.map(q => q.k + (q.cond || '') + (q.mill || '')).join());
    // tester: a level up creature
    wipe(); let c = put('Trainee', 'bf'); const up = () => A.tAb({ dataset: { id: c.id, i: String(tAbils(c).findIndex(a => a.alt === 'Level up')) } }); S.tPay = false; o.t = [tNow(c), tHasKw(c, 'flying')]; up(); await w(3); o.t.push(tNow(c)); up(); await w(3); up(); await w(3); o.t.push(tNow(c), tHasKw(c, 'flying'));
    // a spacecraft's lines wait for its counters
    wipe(); c = put(sh, 'bf'); const fly = () => [tHasKw(c, 'flying'), tAbils(c).filter(a => a.on && tLive(c, a, 'bf')).length].join(); o.sp = [fly()]; c.cs = { Charge: 3 }; TGC = null; o.sp.push(fly());
    // a solved Case's bonus isn't there before it's solved
    mk('Case of Size', 'Enchantment — Case', '{W}', 'To solve — You control ten or more lands.\nSolved — Creatures you control get +1/+0.'); wipe(); c = put('Rock Dog', 'bf'); const k = put('Case of Size', 'bf'); TGC = null; o.size = [tNow(c)]; k.slv = 1; TGC = null; o.size.push(tNow(c));
    // a Saga on the back of a card ends too, and half a chapter the app can't do waits above the hand
    mk('Sage', 'Creature — Human', '{W}', '', '2/2', { n: 'Old Tale', mc: '', t: 'Enchantment — Saga', o: 'I — You gain 1 life.\nII — You gain 2 life.', pt: '' }); CARDS.Sage.img2 = 'x'; wipe(); T.q = []; T.turn = 3; for (let i = 0; i < 9; i++) put('Hill', 'lib'); c = put('Sage', 'bf', { flip: true }); c.cs = { Lore: 1 }; tDo(() => A.tNext()); o.back = [T.bf.includes(c), T.gy.includes(c)];
    mk('Odd Tale', 'Enchantment — Saga', '{W}', 'I — You gain 1 life.\nII — You gain 2 life. Then juggle three oranges.\nIII — You gain 1 life.'); wipe(); T.q = []; c = put('Odd Tale', 'bf'); c.cs = { Lore: 1 }; tDo(() => A.tNext()); o.half = T.q.map(x => x.txt).join();
    return o;
  });
  assert.strictEqual(r.saga, '2,4,9,11,16,18,23'); assert.strictEqual(r.flip, '0,0,2,4,6,13,15'); assert.strictEqual(r.cls, '1,4,6,8,10,12,14'); assert.strictEqual(r.room, '1,1,6,6,6,6,6'); assert.strictEqual(r.kase, '0,0,0,2,4,6,8'); assert.strictEqual(r.lev, '0,1,4,13,16,19,27');
  assert.deepStrictEqual(r.ship, [3, false, false, 'atkSelf4', '4cf']); assert.ok(r.crew && r.kill); assert.deepStrictEqual(r.miss, []); assert.deepStrictEqual(r.top, [['Goblin Guard', 'Goblin Guard'], ['Blade', 'Blade'], ['Rock Dog', 'Rock Dog'], ['Lightning Helix once', 'Lightning Helix']]); assert.deepStrictEqual(r.dune, [false, true, 'trig1,topdel']);
  assert.deepStrictEqual(r.t, ['0/1', false, '3/3', '9/9', true]); assert.deepStrictEqual(r.sp, ['false,0', 'true,1']); assert.deepStrictEqual(r.size, ['3/3', '4/3']); assert.deepStrictEqual(r.back, [false, true]); assert.strictEqual(r.half, 'Then juggle three oranges');
  assert.deepStrictEqual(errs, []); await close();
});

// some of the most-played Commander cards, each with Scryfall's text
const TP = {
  'Craterhoof Behemoth': ['Creature — Beast', '{5}{G}{G}{G}', 'Haste\nWhen this creature enters, creatures you control gain trample and get +X/+X until end of turn, where X is the number of creatures you control.', [], '5/5'],
  'Overwhelming Stampede': ['Sorcery', '{3}{G}{G}', 'Until end of turn, creatures you control gain trample and get +X/+X, where X is the greatest power among creatures you control.', []],
  Earthquake: ['Sorcery', '{X}{R}', 'Earthquake deals X damage to each creature without flying and each player.', []],
  Victimize: ['Sorcery', '{2}{B}', 'Choose two target creature cards in your graveyard. Sacrifice a creature. If you do, return the chosen cards to the battlefield tapped.', []],
  'Animate Dead': ['Enchantment — Aura', '{1}{B}', 'Enchant creature card in a graveyard\nWhen this Aura enters, if it\'s on the battlefield, it loses "enchant creature card in a graveyard" and gains "enchant creature put onto the battlefield with this Aura." Return enchanted creature card to the battlefield under your control and attach this Aura to it. When this Aura leaves the battlefield, that creature\'s controller sacrifices it.\nEnchanted creature gets -1/-0.', []],
  'Chrome Mox': ['Artifact', '{0}', "Imprint — When this artifact enters, you may exile a nonartifact, nonland card from your hand.\n{T}: Add one mana of any of the exiled card's colors.", ['R']],
  "Urza's Saga": ["Enchantment Land — Urza's Saga", '', 'I — This Saga gains "{T}: Add {C}."\nII — This Saga gains "{2}, {T}: Create a 0/0 colorless Construct artifact creature token with \'This token gets +1/+1 for each artifact you control.\'"\nIII — Search your library for an artifact card with mana cost {0} or {1}, put it onto the battlefield, then shuffle.', ['C']],
  'Mirkwood Bats': ['Creature — Bat', '{3}{B}', 'Flying\nWhenever you create or sacrifice a token, each opponent loses 1 life.', [], '2/3'], 'Second Harvest': ['Instant', '{2}{G}{G}', "For each token you control, create a token that's a copy of that permanent.", []],
  'Demand Answers': ['Instant', '{1}{R}', 'As an additional cost to cast this spell, sacrifice an artifact or discard a card.\nDraw two cards.', []], 'Gitaxian Probe': ['Sorcery', '{U/P}', "Look at target player's hand.\nDraw a card.", []],
  'Shared Animosity': ['Enchantment', '{2}{R}', 'Whenever a creature you control attacks, it gets +1/+0 until end of turn for each other attacking creature that shares a creature type with it.', []],
  'Tribute to the World Tree': ['Enchantment', '{G}{G}{G}', 'Whenever a creature you control enters, draw a card if its power is 3 or greater. Otherwise, put two +1/+1 counters on it.', []],
  'Lotho, Corrupt Shirriff': ['Legendary Creature — Halfling Rogue', '{W}{B}', 'Whenever a player casts their second spell each turn, you lose 1 life and create a Treasure token.', [], '2/1']
};

check('tester: the most-played cards do what they say', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async TP => {
    for (const n in TP) { const [t, mc, o, pm, pt] = TP[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: 3, fx: [{ n, mc, t, o, pt: pt || '' }] } }
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), sizes = () => T.bf.filter(tIsCr).map(tNow).join(), pk = async re => { const b = [...document.querySelectorAll('#sheet [data-act=tAbPick],#sheet [data-act=tMode]')].find(x => re.test(x.innerText)); if (!b) throw new Error('no ' + re + ' in: ' + shText()); b.click(); await w(3) }; let c;
    // the whole team grows, counted when it happens
    fresh(); put('Goblin Guide', 'bf'); put('Soul Warden', 'bf'); play('Craterhoof Behemoth'); o.hoof = sizes(); fresh(); put('Goblin Guide', 'bf'); put('Serra Angel', 'bf'); play('Overwhelming Stampede'); o.stampede = sizes();
    // damage to every creature hits yours too, and leaves the ones that survive it
    fresh(); ['Goblin Guide', 'Serra Angel', 'Shivan Dragon'].forEach(n => put(n, 'bf')); play('Blasphemous Act'); o.act = at('bf'); fresh(); ['Soul Warden', 'Serra Angel', 'Hellrider'].forEach(n => put(n, 'bf')); T.mana = { R: 4 }; c = put('Earthquake', 'hand'); S.tPay = true; tDo(() => tCastCard(c.id, { x: 3 })); S.tPay = false; o.quake = [at('bf'), T.life, T.dmg];
    // back from the graveyard
    fresh(); put('Soul Warden', 'bf'); ['Shivan Dragon', 'Serra Angel', 'Hellrider'].forEach(n => put(n, 'gy')); play('Victimize'); await w(3); await pk(/Soul Warden/); await pk(/Shivan/); await pk(/Serra/); $('#sheet [data-act=tAbDone]').click(); await w(3); o.victimize = at('bf'); fresh(); put('Shivan Dragon', 'gy'); c = play('Animate Dead'); await w(3); await pk(/Shivan/); o.animate = [sizes(), tHost(c).n];
    // imprint, a saga that gains abilities, tokens, and extra costs with a choice
    fresh(); ['Sol Ring', 'Mountain', 'Goblin Guide'].forEach(n => put(n, 'hand')); CARDS['Goblin Guide'].mc = '{R}'; c = play('Chrome Mox'); await w(3); o.moxAsk = [...document.querySelectorAll('#sheet [data-act=tAbPick]')].length; await pk(/Goblin Guide/); tDo(() => tTap(c)); o.mox = pool();
    fresh(); lib('Forest', 'Forest', 'Forest'); play("Urza's Saga"); tDo(() => A.tNext()); c = T.bf[0]; c.tapped = false; o.saga = tAbils(c).some(a => /Construct/.test(tUnQ(a.txt)));
    fresh(); put('Mirkwood Bats', 'bf'); tDo(() => A.tTokQuick({ dataset: { n: 'Treasure', t: 'Token Artifact — Treasure' } })); o.bats = T.dmg; closeSheet(); fresh(); for (let i = 0; i < 2; i++) A.tTokQuick({ dataset: { n: 'Treasure', t: 'Token Artifact — Treasure' } }); closeSheet(); play('Second Harvest'); o.harvest = T.bf.length;
    fresh(); lib('Forest', 'Island'); put('Mountain', 'hand'); play('Demand Answers'); await w(3); await pk(/Discard/); await pk(/Mountain/); o.answers = [at('hand'), at('gy')]; fresh(); lib('Forest'); play('Gitaxian Probe'); o.probe = [at('hand'), row().length];
    // triggers that count or compare
    fresh(); ['Shared Animosity', 'Goblin Guide', 'Goblin Guide', 'Serra Angel'].forEach(n => put(n, 'bf')); tDo(() => A.tAtk()); $('#sheet [data-act=tAtkGo]').click(); await w(3); o.animosity = sizes();
    fresh(); lib('Forest', 'Island'); put('Tribute to the World Tree', 'bf'); play('Serra Angel'); c = play('Soul Warden'); o.tribute = [at('hand'), tNow(c)]; fresh(); put('Lotho, Corrupt Shirriff', 'bf'); play('Serra Angel'); const one = T.life; play('Soul Warden'); o.lotho = [one, T.life, T.bf.filter(b => b.token).length]; return o;
  }, TP);
  assert.deepStrictEqual(r, { hoof: '5/5,4/4,8/8', stampede: '6/6,8/8', act: '', quake: ['Serra Angel', 37, 9], victimize: 'Shivan Dragon*,Serra Angel*', animate: ['4/5', 'Shivan Dragon'], moxAsk: 1, mox: 'R1', saga: true, bats: 3, harvest: 4, answers: ['Forest,Island', 'Demand Answers,Mountain'], probe: ['Forest', 0], animosity: '3/2,3/2,4/4', tribute: ['Forest', '3/3'], lotho: [40, 39, 1] });
  assert.deepStrictEqual(errs, []); await close();
});

// cards that give others abilities, change what they are, or bring them back later, each with Scryfall's text
const GP = {
  'Mikaeus, the Unhallowed': ['Legendary Creature — Zombie Cleric', '{3}{B}{B}{B}', 'Intimidate\nWhenever a Human deals damage to you, destroy it.\nOther non-Human creatures you control get +1/+1 and have undying.', [], '5/5'],
  'Legion Loyalty': ['Enchantment', '{6}{W}{W}', 'Creatures you control have myriad.', []], 'Cryptolith Rite': ['Enchantment', '{1}{G}', 'Creatures you control have "{T}: Add one mana of any color."', []],
  "Bootleggers' Stash": ['Artifact', '{5}{G}', 'Lands you control have "{T}: Create a Treasure token."', []], 'Agent of the Iron Throne': ['Legendary Enchantment — Background', '{2}{B}', 'Commander creatures you own have "Whenever an artifact or creature you control is put into a graveyard from the battlefield, each opponent loses 1 life."', []],
  'Criminal Past': ['Legendary Enchantment — Background', '{2}{B}', 'Commander creatures you own have menace and "This creature gets +X/+0, where X is the number of creature cards in your graveyard."', []],
  'Urborg, Tomb of Yawgmoth': ['Legendary Land', '', 'Each land is a Swamp in addition to its other land types.', ['B']], 'Cabal Coffers': ['Land', '', '{2}, {T}: Add {B} for each Swamp you control.', ['B']],
  'Kudo, King Among Bears': ['Legendary Creature — Bear', '{G}{W}', 'Other creatures have base power and toughness 2/2 and are Bears in addition to their other types.', [], '2/2'],
  Opalescence: ['Enchantment', '{2}{W}{W}', 'Each other non-Aura enchantment is a creature in addition to its other types and has base power and base toughness each equal to its mana value.', []],
  'Feign Death': ['Instant', '{B}', 'Until end of turn, target creature gains "When this creature dies, return it to the battlefield tapped under its owner\'s control with a +1/+1 counter on it."', []],
  'Eerie Interlude': ['Instant', '{2}{W}', "Exile any number of target creatures you control. Return those cards to the battlefield under their owner's control at the beginning of the next end step.", []],
  'The Locust God': ['Legendary Creature — God', '{4}{U}{R}', "Flying\nWhenever you draw a card, create a 1/1 blue and red Insect creature token with flying and haste.\nWhen The Locust God dies, return it to its owner's hand at the beginning of the next end step.", [], '4/4'],
  'Three Steps Ahead': ['Instant', '{U}', "Spree (Choose one or more additional costs.)\n+ {1}{U} — Counter target spell.\n+ {3} — Create a token that's a copy of target artifact or creature you control.\n+ {2} — Draw two cards, then discard a card.", []],
  'Mosswort Bridge': ['Land', '', 'Hideaway 4 (When this land enters, look at the top four cards of your library, exile one face down, then put the rest on the bottom in a random order.)\nThis land enters tapped.\n{T}: Add {G}.\n{G}, {T}: You may play the exiled card without paying its mana cost if creatures you control have total power 10 or greater.', ['G']],
  'Tannuk, Memorial Ensign': ['Legendary Creature — Kavu Pilot', '{1}{R}{G}', 'Landfall — Whenever a land you control enters, Tannuk deals 1 damage to each opponent. If this is the second time this ability has resolved this turn, draw a card.', [], '2/4'],
  'Neheb, the Eternal': ['Legendary Creature — Zombie Minotaur Warrior', '{3}{R}{R}', 'Afflict 3\nAt the beginning of each of your postcombat main phases, add {R} for each 1 life your opponents have lost this turn.', [], '4/6'],
  'Goblin Bushwhacker': ['Creature — Goblin Warrior', '{R}', 'Kicker {R}\nWhen this creature enters, if it was kicked, creatures you control get +1/+0 and gain haste until end of turn.', [], '1/1'],
  'Thirst for Knowledge': ['Instant', '{2}{U}', 'Draw three cards. Then discard two cards unless you discard an artifact card.', []]
};
check('tester: cards that give, change and bring back others', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async GP => {
    for (const n in GP) { const [t, mc, o, pm, pt] = GP[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || 1), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), pk = async re => { const b = [...document.querySelectorAll('#sheet [data-act=tAbPick],#sheet [data-act=tMode]')].find(x => re.test(x.innerText)); if (!b) throw new Error('no ' + re + ' in: ' + shText()); b.click(); await w(3) }, press = async a => { $(`#sheet [data-act=${a}]`).click(); await w(3) }, use = (c, re) => { const i = tAbils(c).findIndex(a => re.test(tUnQ(a.txt))); if (i < 0) throw new Error('no ability ' + re); tDo(() => A.tAb({ dataset: { id: c.id, i } })) }, sac = c => tDo(() => { tSac(c.id); drawTest() }), next = () => tDo(() => A.tNext()), fight = async () => { T.m2 = 0; T.bf.forEach(c => c.sick = 0); tDo(() => A.tAtk()); await press('tAtkGo') };
    let c, d;
    // an ability from another card works like a printed one
    fresh(); put('Mikaeus, the Unhallowed', 'bf'); c = put('Serra Angel', 'bf'); sac(c); o.undying = at('bf') + ' ' + tNow(T.bf[1]); fresh(); put('Legion Loyalty', 'bf'); put('Shivan Dragon', 'bf'); await fight(); o.myriad = [T.dmg, T.bf.filter(b => b.token).length]; next(); o.myriadGone = T.bf.filter(b => b.token).length;
    fresh(); put('Cryptolith Rite', 'bf'); c = put('Serra Angel', 'bf'); o.rite = tapOpts(c).length; fresh(); put("Bootleggers' Stash", 'bf'); c = put('Mountain', 'bf'); use(c, /Treasure/); o.stash = T.bf.filter(b => b.token).length;
    fresh(); const cm = T.cmdNames; T.cmdNames = ['Shivan Dragon']; c = put('Shivan Dragon', 'bf'); put('Agent of the Iron Throne', 'bf'); put('Criminal Past', 'bf'); put('Soul Warden', 'gy'); d = tNow(c); sac(put('Serra Angel', 'bf')); o.background = [d, tNow(c), T.dmg, tHasKw(c, 'menace')]; T.cmdNames = cm;
    // land types, sizes and kinds of cards that others change
    fresh(); put('Urborg, Tomb of Yawgmoth', 'bf'); put('Mountain', 'bf'); c = put('Cabal Coffers', 'bf'); o.coffers = Math.max(...tapOpts(c).map(x => x.m.B || 0)); fresh(); put('Kudo, King Among Bears', 'bf'); c = put('Shivan Dragon', 'bf', { cs: { '+1/+1': 1 } }); o.kudo = [tNow(c), /Bear/.test(tInfoC(c).t)];
    fresh(); put('Opalescence', 'bf'); c = put('Legion Loyalty', 'bf'); o.opal = [tNow(c), tIsCr(c), tIsCr(T.bf[0])];
    // for this turn, or until the turn ends
    fresh(); c = put('Serra Angel', 'bf'); play('Feign Death'); await pk(/Serra/); sac(c); o.feign = at('bf') + ' ' + tNow(T.bf[0]); fresh(); c = put('Serra Angel', 'bf'); play('Feign Death'); await pk(/Serra/); next(); sac(c); o.feignOver = at('bf');
    fresh(); put('Soul Warden', 'bf'); put('Shivan Dragon', 'bf'); play('Eerie Interlude'); await pk(/Shivan/); await press('tAbDone'); const away = at('bf') + '|' + at('ex'); next(); o.interlude = [away, at('bf'), T.ex.length]; fresh(); c = put('The Locust God', 'bf'); sac(c); const dead = at('gy'); next(); o.locust = [dead, T.hand.some(x => x.n === 'The Locust God')];
    // choices you pay for one by one, a hidden card, and abilities that count how often they happened
    fresh(); lib('Forest', 'Island', 'Mountain'); put('Shivan Dragon', 'bf'); for (let i = 0; i < 6; i++)put('Island', 'bf'); S.tPay = true; play('Three Steps Ahead'); await w(3); await pk(/copy of/); await pk(/Draw two/); await press('tModeGo'); await pk(/Shivan/); await pk(/Forest/); S.tPay = false; o.spree = [T.bf.filter(b => b.token).length, T.hand.length, T.bf.filter(b => b.n === 'Island' && b.tapped).length];
    fresh(); lib('Shivan Dragon', 'Forest', 'Island', 'Mountain'); c = put('Mosswort Bridge', 'hand'); tDo(() => A.tGo({ dataset: { id: c.id, to: 'bf' } })); await w(3); await pk(/Shivan/); c.tapped = false; use(c, /play the exiled/); const early = T.ex[0].free || 0; put('Shivan Dragon', 'bf'); put('Shivan Dragon', 'bf'); c.tapped = false; use(c, /play the exiled/); o.bridge = [early, T.ex[0].free]; closeSheet();
    fresh(); lib('Forest', 'Island', 'Mountain'); put('Tannuk, Memorial Ensign', 'bf'); ['Forest', 'Island', 'Mountain'].forEach(n => { const x = put(n, 'hand'); tDo(() => A.tGo({ dataset: { id: x.id, to: 'bf' } })) }); o.second = [T.dmg, T.hand.length];
    fresh(); put('Neheb, the Eternal', 'bf'); await fight(); o.neheb = pool(); fresh(); put('Goblin Guide', 'bf'); c = put('Goblin Bushwhacker', 'hand'); tDo(() => tCastCard(c.id, { way: { nm: 'Kicker', k: 'add', mana: ['R'], kick: 1 } })); o.kicked = T.bf.map(tNow).join();
    fresh(); lib('Forest', 'Island', 'Sol Ring'); play('Thirst for Knowledge'); await w(3); await pk(/Forest/); const no = $('#sheet [data-act=tAbDone]').disabled; await pk(/Forest/); await pk(/Sol Ring/); await press('tAbDone'); o.thirst = [no, at('hand')]; return o;
  }, GP);
  assert.deepStrictEqual(r, { undying: 'Mikaeus, the Unhallowed,Serra Angel 6/6', myriad: [15, 2], myriadGone: 0, rite: 4, stash: 1, background: ['6/5', '7/5', 3, true], coffers: 3, kudo: ['3/3', true], opal: ['8/8', true, false], feign: 'Serra Angel* 5/5', feignOver: '', interlude: ['Soul Warden|Shivan Dragon', 'Soul Warden,Shivan Dragon', 0], locust: ['The Locust God', true], spree: [1, 1, 6], bridge: [0, 1], second: [9, 1], neheb: 'R4', kicked: '3/2,2/1', thirst: [true, 'Forest,Island'] });
  assert.deepStrictEqual(errs, []); await close();
});

// cards that repeat themselves, cast from other places, copy for a turn, move counters, and care about the others' turns
const HP = {
  'Primal Surge': ['Sorcery', '{8}{G}{G}', "Exile the top card of your library. If it's a permanent card, you may put it onto the battlefield. If you do, repeat this process.", []],
  'Ad Nauseam': ['Instant', '{3}{B}{B}', 'Reveal the top card of your library and put that card into your hand. You lose life equal to its mana value. You may repeat this process any number of times.', []],
  'Scroll Rack': ['Artifact', '{2}', '{1}, {T}: Exile any number of cards from your hand face down. Put that many cards from the top of your library into your hand. Then look at the exiled cards and put them on top of your library in any order.', []],
  'Snapcaster Mage': ['Creature — Human Wizard', '{1}{U}', 'Flash\nWhen this creature enters, target instant or sorcery card in your graveyard gains flashback until end of turn. The flashback cost is equal to its mana cost.', [], '2/1'],
  'Mirage Mirror': ['Artifact', '{3}', '{2}: This artifact becomes a copy of target artifact, creature, enchantment, or land until end of turn.', []],
  'The Ozolith': ['Legendary Artifact', '{1}', 'Whenever a creature you control leaves the battlefield, if it had counters on it, put those counters on The Ozolith.\nAt the beginning of combat on your turn, if The Ozolith has counters on it, you may move all counters from The Ozolith onto target creature.', []],
  'Approach of the Second Sun': ['Sorcery', '{6}{W}', "If this spell was cast from your hand and you've cast another spell named Approach of the Second Sun this game, you win the game. Otherwise, put Approach of the Second Sun into its owner's library seventh from the top and you gain 7 life.", []],
  Twinflame: ['Sorcery', '{1}{R}', "Strive — This spell costs {2}{R} more to cast for each target beyond the first.\nChoose any number of target creatures you control. For each of them, create a token that's a copy of that creature, except it has haste. Exile those tokens at the beginning of the next end step.", []],
  'Kodama of the East Tree': ['Legendary Creature — Spirit', '{4}{G}{G}', "Reach\nWhenever another permanent you control enters, if it wasn't put onto the battlefield with this ability, you may put a permanent card with equal or lesser mana value from your hand onto the battlefield.\nPartner", [], '6/6'],
  'Plumb the Forbidden': ['Instant', '{1}{B}', 'As an additional cost to cast this spell, you may sacrifice one or more creatures. When you do, copy this spell for each creature sacrificed this way.\nYou draw a card and you lose 1 life.', []],
  'Luminous Broodmoth': ['Creature — Insect', '{2}{W}{W}', "Flying\nWhenever a creature you control without flying dies, return it to the battlefield under its owner's control with a flying counter on it.", [], '3/4'],
  'Umbral Mantle': ['Artifact — Equipment', '{3}', 'Equipped creature has "{3}, {Q}: This creature gets +2/+2 until end of turn."\nEquip {0}', []],
  'Sheoldred, the Apocalypse': ['Legendary Creature — Phyrexian Praetor', '{2}{B}{B}', 'Deathtouch\nWhenever you draw a card, you gain 2 life.\nWhenever an opponent draws a card, they lose 2 life.', [], '4/5'],
  'Tendershoot Dryad': ['Creature — Dryad', '{4}{G}', "Ascend\nAt the beginning of each upkeep, create a 1/1 green Saproling creature token.\nSaprolings you control get +2/+2 as long as you have the city's blessing.", [], '2/2'],
  'Underworld Dreams': ['Enchantment', '{B}{B}{B}', 'Whenever an opponent draws a card, this enchantment deals 1 damage to that player.', []], 'Wheel of Fortune': ['Sorcery', '{2}{R}', 'Each player discards their hand, then draws seven cards.', []],
  'Nekusar, the Mindrazer': ['Legendary Creature — Zombie Wizard', '{2}{U}{B}{R}', "At the beginning of each player's draw step, that player draws an additional card.\nWhenever an opponent draws a card, Nekusar deals 1 damage to that player.", [], '2/4']
};
check("tester: spells that repeat, copies for a turn, moving counters and the others' turns", async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async HP => {
    for (const n in HP) { const [t, mc, o, pm, pt] = HP[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || 1), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), pk = async re => { const b = [...document.querySelectorAll('#sheet [data-act=tAbPick],#sheet [data-act=tMode]')].find(x => re.test(x.innerText)); if (!b) throw new Error('no ' + re + ' in: ' + shText()); b.click(); await w(3) }, press = async a => { $(`#sheet [data-act=${a}]`).click(); await w(3) }, use = async (c, re) => { const i = tAbils(c).findIndex(a => re.test(tUnQ(a.txt))); if (i < 0) throw new Error('no ability ' + re); tDo(() => A.tAb({ dataset: { id: c.id, i } })); await w(3) }, sac = c => tDo(() => { tSac(c.id); drawTest() }), next = () => tDo(() => A.tNext()), yes = async v => { [...document.querySelectorAll('#sheet [data-act=tMayB]')].find(x => x.dataset.v === (v ? '1' : '0')).click(); await w(3) }, wait = async () => { document.querySelector('.twait [data-act]').click(); await w(3) }, many = (n, k) => Array(k).fill(n);
    let c, d;
    fresh(); lib('Shivan Dragon', 'Forest', 'Soul Warden', 'Ad Nauseam', 'Serra Angel'); play('Primal Surge'); o.surge = [at('bf'), at('ex')]; fresh(); lib('Forest', 'Serra Angel', 'Shivan Dragon'); play('Ad Nauseam'); await w(3); await yes(1); await yes(0); o.nauseam = [at('hand'), T.life];
    fresh(); lib('Shivan Dragon', 'Serra Angel', 'Island'); c = put('Scroll Rack', 'bf'); ['Forest', 'Mountain', 'Soul Warden'].forEach(n => put(n, 'hand')); await use(c, /Exile any number/); await pk(/Forest/); await pk(/Mountain/); await press('tAbDone'); o.rack = [at('hand'), at('lib').split(',').slice(0, 3).join()];
    fresh(); put('Ad Nauseam', 'gy'); put('Soul Warden', 'gy'); play('Snapcaster Mage'); await w(3); if ($('#sheet').hidden === false) await pk(/Ad Nauseam/); o.snap = T.gy.map(x => tAbils(x).filter(a => a.zone === 'gy').map(a => a.alt).join()).join('|'); next(); o.snapOver = T.gy.map(x => tAbils(x).filter(a => a.zone === 'gy').length).join();
    fresh(); c = put('Mirage Mirror', 'bf'); put('Shivan Dragon', 'bf'); await use(c, /becomes a copy/); await pk(/Shivan/); d = tFace(c).n + ' ' + tNow(c); next(); o.mirror = [d, tFace(c).n];
    fresh(); c = put('The Ozolith', 'bf'); d = put('Serra Angel', 'bf', { cs: { '+1/+1': 3 } }); sac(d); o.ozolith = [ctrOf(c)['+1/+1']]; d = put('Shivan Dragon', 'bf'); tDo(() => A.tAtk()); closeSheet(); await wait(); await pk(/Shivan/); o.ozolith.push(ctrOf(c)['+1/+1'] || 0, ctrOf(d)['+1/+1']);
    fresh(); lib(...many('Forest', 9)); T.win = 0; T.nmc = {}; c = play('Approach of the Second Sun'); o.approach = [T.lib.findIndex(x => x.id === c.id), T.life, T.win]; T.lib.splice(6, 1); T.hand.push(c); tDo(() => tCastCard(c.id)); o.approach.push(T.win === T.turn);
    fresh(); put('Serra Angel', 'bf'); put('Shivan Dragon', 'bf'); play('Twinflame'); await w(3); await pk(/Serra/); await pk(/Shivan/); await press('tAbDone'); d = T.bf.length; next(); o.twin = [d, T.bf.length]; fresh(); put('Kodama of the East Tree', 'bf'); ['Forest', 'Island', 'Mountain'].forEach(n => put(n, 'hand')); c = T.hand[0]; tDo(() => A.tGo({ dataset: { id: c.id, to: 'bf' } })); await wait(); await pk(/Island/); o.kodama = [at('hand'), row().length];
    fresh(); lib(...many('Forest', 5)); put('Soul Warden', 'bf'); put('Serra Angel', 'bf'); play('Plumb the Forbidden'); await w(3); await pk(/Soul/); await pk(/Serra/); await press('tAbDone'); o.plumb = [T.hand.length, T.life]; fresh(); put('Luminous Broodmoth', 'bf'); c = put('Soul Warden', 'bf'); sac(c); d = tHasKw(T.bf[1], 'flying'); sac(T.bf[1]); o.moth = [d, at('bf')];
    fresh(); c = put('Shivan Dragon', 'bf'); put('Umbral Mantle', 'bf', { att: c.id }); d = tAbWhy(c, tAbils(c).find(a => a.cost && a.cost.unt)).stop; c.tapped = true; await use(c, /\+2\/\+2/); o.mantle = [!!d, c.tapped, tNow(c)];
    // the others' turns, and the switch that leaves them out
    const alone = async (n, k) => { fresh(); lib(...many('Forest', 30)); put(n, 'bf'); next(); return k() };
    o.sheoldred = await alone('Sheoldred, the Apocalypse', () => [T.dmg, T.life]); o.dryad = await alone('Tendershoot Dryad', () => T.bf.filter(b => b.token).length); o.nekusar = await alone('Nekusar, the Mindrazer', () => [T.dmg, T.hand.length]); S.tOpp = false; o.off = [await alone('Sheoldred, the Apocalypse', () => T.dmg), await alone('Tendershoot Dryad', () => T.bf.filter(b => b.token).length)]; delete S.tOpp;
    fresh(); lib(...many('Forest', 9)); put('Underworld Dreams', 'bf'); play('Wheel of Fortune'); o.wheel = [T.dmg, T.hand.length]; A.tSet(); o.sw = !!$('#sheet [data-act=tOpt][data-k=opp]'); closeSheet(); return o;
  }, HP);
  assert.deepStrictEqual(r, { surge: ['Shivan Dragon,Forest,Soul Warden', 'Ad Nauseam'], nauseam: ['Forest,Serra Angel', 35], rack: ['Soul Warden,Shivan Dragon,Serra Angel', 'Forest,Mountain,Island'], snap: 'Flashback|', snapOver: '0,0', mirror: ['Shivan Dragon 5/5', 'Mirage Mirror'], ozolith: [3, 0, 3], approach: [6, 47, 0, true], twin: [4, 2], kodama: ['Mountain', 0], plumb: [3, 37], moth: [true, 'Luminous Broodmoth'], mantle: [true, false, '7/7'], sheoldred: [6, 42], dryad: 4, nekusar: [6, 2], off: [0, 1], wheel: [21, 7], sw: true });
  assert.deepStrictEqual(errs, []); await close();
});

// what the other player may pay for, choices with a limit, and counters split between creatures
const IP = {
  'Sylvan Library': ['Enchantment', '{1}{G}', 'At the beginning of your draw step, you may draw two additional cards. If you do, choose two cards in your hand drawn this turn. For each of those cards, pay 4 life or put the card on top of your library.', []],
  'Smothering Tithe': ['Enchantment', '{3}{W}', "Whenever an opponent draws a card, that player may pay {2}. If the player doesn't, you create a Treasure token.", []],
  'Rhystic Study': ['Enchantment', '{2}{U}', 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.', []],
  'Cultivator Colossus': ['Creature — Plant Beast', '{4}{G}{G}{G}', "Trample\nCultivator Colossus's power and toughness are each equal to the number of lands you control.\nWhen this creature enters, you may put a land card from your hand onto the battlefield tapped. If you do, draw a card and repeat this process.", [], '*/*'],
  'Colossal Grave-Reaver': ['Creature — Dragon', '{6}{B}{G}', 'Flying\nWhen this creature enters, mill three cards.\nWhenever one or more creature cards are put into your graveyard from your library, put one of them onto the battlefield.', [], '7/6'],
  'Ancient Brass Dragon': ['Creature — Elder Dragon', '{5}{B}{B}', 'Flying\nWhenever this creature deals combat damage to a player, roll a d20. When you do, put any number of target creature cards with total mana value X or less from graveyards onto the battlefield under your control, where X is the result.', [], '7/6'],
  'Ardenn, Intrepid Archaeologist': ['Legendary Creature — Kor Scout', '{2}{W}', 'At the beginning of combat on your turn, you may attach any number of Auras and Equipment you control to target permanent or player.\nPartner', [], '2/2'],
  'Umbral Mantle': ['Artifact — Equipment', '{3}', 'Equipped creature has "{3}, {Q}: This creature gets +2/+2 until end of turn."\nEquip {0}', []],
  'Verdurous Gearhulk': ['Artifact Creature — Construct', '{3}{G}{G}', 'Trample\nWhen this creature enters, distribute four +1/+1 counters among any number of target creatures you control.', [], '4/4'],
  'Beseech the Mirror': ['Sorcery', '{1}{B}{B}{B}', "Bargain\nSearch your library for a card, exile it face down, then shuffle. If this spell was bargained, you may cast the exiled card without paying its mana cost if that spell's mana value is 4 or less. Put the exiled card into your hand if it wasn't cast this way.", []]
};
check('tester: what others may pay for, choices with a limit and counters split between creatures', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await triggerCards(p);
  const r = await p.evaluate(async IP => {
    for (const n in IP) { const [t, mc, o, pm, pt] = IP[n]; CARDS[n] = { n, t, mc, o, pm, ci: [], lg: 'legal', img: '', cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || 1), 0), fx: [{ n, mc, t, o, pt: pt || '' }] } }
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), pk = async re => { const b = [...document.querySelectorAll('#sheet [data-act=tAbPick],#sheet [data-act=tMode]')].find(x => re.test(x.innerText)); if (!b) throw new Error('no ' + re + ' in: ' + shText()); b.click(); await w(3) }, press = async a => { $(`#sheet [data-act=${a}]`).click(); await w(3) }, use = async (c, re) => { const i = tAbils(c).findIndex(a => re.test(tUnQ(a.txt))); if (i < 0) throw new Error('no ability ' + re); tDo(() => A.tAb({ dataset: { id: c.id, i } })); await w(3) }, sac = c => tDo(() => { tSac(c.id); drawTest() }), next = () => tDo(() => A.tNext()), yes = async v => { [...document.querySelectorAll('#sheet [data-act=tMayB]')].find(x => x.dataset.v === (v ? '1' : '0')).click(); await w(3) }, wait = async () => { document.querySelector('.twait [data-act]').click(); await w(3) }, many = (n, k) => Array(k).fill(n);
    let c, d;
    // three ways out of Sylvan Library, and a Treasure for each card that wasn't paid for
    const syl = async re => { fresh(); lib('Forest', 'Shivan Dragon', 'Serra Angel', 'Island'); put('Sylvan Library', 'bf'); next(); await wait(); await pk(re) }; await syl(/Pay 4 life/); await pk(/Serra/); o.sylvan = [at('hand'), at('lib'), T.life]; await syl(/Pay 8 life/); o.sylvanKeep = [T.hand.length, T.life]; await syl(/^Put two/); await pk(/Shivan/); await pk(/Serra/); await press('tAbDone'); o.sylvanBack = [at('hand'), T.lib.length, T.life];
    fresh(); lib(...many('Forest', 9)); put('Smothering Tithe', 'bf'); next(); const ask = document.querySelector('.twait').innerText; await wait(); const chips = [...document.querySelectorAll('#sheet [data-act=tCount]')]; chips.find(x => x.dataset.v === '2').click(); await w(3); o.tithe = [/×3/.test(ask), chips.length, T.bf.filter(b => b.token).length, (T.q || []).length]; o.titheSays = $('#toast').innerText;
    fresh(); lib(...many('Forest', 9)); put('Smothering Tithe', 'bf'); put('Sylvan Library', 'bf'); next(); const box = document.querySelector('.tws').getBoundingClientRect(), second = document.querySelectorAll('.twi')[1].getBoundingClientRect(); o.peek = box.right - second.left > 30; // you can see that more is waiting
    fresh(); lib('Forest'); c = put('Rhystic Study', 'bf'); tBfSheet(c.id); o.rhysticSays = /doesn't pay/.test(shText()); closeSheet(); await use(c, /draw a card/); o.rhystic = T.hand.length;
    // do it again while you still want to
    fresh(); lib('Island', 'Shivan Dragon', 'Forest'); put('Forest', 'hand'); play('Cultivator Colossus'); await w(3); await pk(/Forest/); await pk(/Island/); if ($('#sheet').hidden === false) closeSheet(); o.colossus = [at('bf'), at('hand'), T.bf.filter(b => /Forest|Island/.test(b.n) && b.tapped).length];
    // only the cards that were put there, and a limit on their total mana value
    fresh(); lib('Shivan Dragon', 'Forest', 'Serra Angel', 'Island'); put('Soul Warden', 'gy'); play('Colossal Grave-Reaver'); await wait(); d = shText(); await pk(/Shivan/); o.reaver = [/Soul Warden/.test(d), /Serra/.test(d), at('bf'), at('gy')];
    fresh(); ['Shivan Dragon', 'Serra Angel', 'Soul Warden'].forEach(n => put(n, 'gy')); put('Ancient Brass Dragon', 'bf', { sick: 0 }); tDo(() => A.tAtk()); await w(3); $('#sheet [data-act=tAtkGo]').click(); await w(3); const R = Math.random; Math.random = () => .3; await wait(); Math.random = R; await pk(/Shivan/); await pk(/Serra/); const over = $('#sheet [data-act=tAbDone]').disabled; await pk(/Serra/); await pk(/Soul/); await press('tAbDone'); o.brass = [over, at('bf'), at('gy')];
    // moving Equipment, splitting counters, and the part of a card that's left to you
    fresh(); put('Ardenn, Intrepid Archaeologist', 'bf', { sick: 0 }); c = put('Umbral Mantle', 'bf'); d = put('Shivan Dragon', 'bf'); tDo(() => A.tAtk()); closeSheet(); await wait(); await pk(/Umbral/); await pk(/Shivan/); o.ardenn = c.att === d.id;
    fresh(); c = put('Shivan Dragon', 'bf'); d = put('Serra Angel', 'bf'); play('Verdurous Gearhulk'); await w(3); await pk(/Shivan/); await pk(/Serra/); await pk(/Gearhulk/); await press('tAbDone'); o.gearhulk = T.bf.map(tNow).join();
    fresh(); lib('Shivan Dragon', 'Forest'); play('Beseech the Mirror'); await w(3); await pk(/Shivan/); o.beseech = [at('hand'), (T.q || []).length]; return o;
  }, IP);
  assert.deepStrictEqual(r, { sylvan: ['Forest,Shivan Dragon', 'Serra Angel,Island', 36], sylvanKeep: [3, 32], sylvanBack: ['Forest', 3, 40], tithe: [true, 4, 2, 0], titheSays: 'Smothering Tithe: made two Treasure tokens', peek: true, rhysticSays: true, rhystic: 1, colossus: ['Cultivator Colossus,Forest*,Island*', 'Shivan Dragon', 2], reaver: [false, true, 'Colossal Grave-Reaver,Shivan Dragon', 'Soul Warden,Forest,Serra Angel'], brass: [true, 'Ancient Brass Dragon*,Shivan Dragon,Soul Warden', 'Serra Angel'], ardenn: true, gearhulk: '7/7,5/5,5/5', beseech: ['Shivan Dragon', 1] });
  assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: pick a pod, answer questions, copy it out and paste results in', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}; const sh = () => document.querySelector('#sheet'); const hit = (q, root = document) => root.querySelector(q).click(); let copied = ''; copyNow = x => { copied = x; return true };
    const d2 = JSON.parse(JSON.stringify(S.decks[0])); d2.id = 'd2'; d2.name = 'Second'; d2.cmd = ['Liesa, Shroud of Dusk']; S.decks.push(d2);
    // Packages lives on the Decks screen now, and its old address still works
    location.hash = 'decks'; route(); o.tabs = [...document.querySelectorAll('#tabs a')].map(a => a.textContent.trim()); hit('[data-act=pkgOpen]'); location.hash = 'packages'; route(); o.pkg = [document.querySelector('h1').textContent, document.querySelector('#tabs a.on').textContent.trim()];
    location.hash = 'simulate'; route(); hit('[data-act=smTab][data-v=pod]'); o.empty = !!document.querySelector('.empty') && !document.querySelector('[data-act=smCopy]');
    hit('[data-act=smPodPick]'); hit('#sheet [data-id=mf]'); hit('#sheet [data-id=d2]'); hit('#sheet [data-act=smDone]'); o.pod = S.simPod.join();
    // the questions
    hit('main [data-act=smQ][data-id=mf]'); const type = (q, v) => { const e = sh().querySelector(q); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })) }; type('[data-sm=part]', 'Payoffs');
    const pick = (k, ...n) => { hit(`#sheet [data-act=smPick][data-k="${k}"]`); n.forEach(x => [...sh().querySelectorAll('.smp')].find(b => b.dataset.n === x).click()); hit('#sheet [data-act=smBack]') };
    pick('parts.0', 'Firebrand Archer', 'Lotus Cobra'); hit('#sheet [data-act=smPart]'); pick('parts.1', 'Cultivate'); pick('keep', 'Arcane Signet'); pick('hold', 'Lightning Bolt', 'Opt'); pick('hold', 'Opt'); type('[data-sm=wait]', 'kill');
    hit('#sheet [data-k=cmd][data-v=ready]'); hit('#sheet [data-k=mull][data-v="0"]'); type('[data-sm=turn]', '7'); type('[data-sm=note]', 'Scry\nfirst'); hit('#sheet [data-act=smPick][data-k=alt]'); type('#smF', 'opt'); o.find = [...sh().querySelectorAll('.smp')].filter(b => !b.hidden).map(b => b.dataset.n).join(); o.noBasics = !sh().querySelector('[data-n=Island]'); hit('#sheet [data-act=smBack]'); hit('#sheet [data-act=smDone]');
    o.count = document.querySelector('main [data-id=mf] .muted').textContent; hit('[data-act=smCopy]'); const mine = copied.split('=== ')[1]; o.text = [/^Desert slinger\nCommander: Muad'Dib, Prophet Foretold\n/.test(mine), /Winning setup: Payoffs = Firebrand Archer; Lotus Cobra \| Group 2 = Cultivate\n/.test(mine), /Mulligan: Not for this\n/.test(mine), /Hold back: Lightning Bolt = It can knock someone out\n/.test(mine), /Easy to get wrong: Scry first\n/.test(mine), /\n8 Island\n/.test(mine), copied.split('=== ').length];
    // the message says how to play the games with our changed Forge, and the screen says it's Forge
    window.podText = copied; o.forge = [/Full games with Forge/.test(document.querySelector('.smfg').textContent), /from Forge/.test(document.querySelector('main .empty').textContent)];
    // what the app reads by itself goes along for the AI, unless it's switched off
    { const mk = (n, t, mc, x) => { CARDS[n] = { n, t, mc, cmc: 2, o: x, ci: [], pm: [], img: '', p: 0 } }; mk('Test Mox', 'Artifact', '{2}', '{T}: Add {G}.'); CARDS['Test Mox'].pm = ['G']; mk('Test Engine', 'Enchantment', '{2}', 'Landfall — Whenever a land you control enters, Test Engine deals 1 damage to each opponent.'); mk('Test Blank', 'Enchantment', '{2}', '');
      const keep = S.decks[0].cards; S.decks[0].cards = [...keep, ...['Test Mox', 'Test Engine', 'Test Blank'].map(n => ({ n, q: 1, s: 'u' }))]; const line = k => (smText().split('=== ')[1].match(new RegExp('^App: ' + k + ': (.*)$', 'm')) || ['', ''])[1];
      o.auto = [/Test Mox/.test(line('ramp')), /Test Engine/.test(line('plays well here')), /Test Blank/.test(line('ramp') + line('plays well here'))]; const sw = () => hit('main [data-act=smOpt][data-k=simNotes]'); sw(); o.auto.push(S.simNotes, /^App:/m.test(smText())); sw(); o.auto.push(/^App:/m.test(smText())); S.decks[0].cards = keep }
    // a card that leaves the deck stops counting
    S.decks[0].cards = S.decks[0].cards.filter(c => c.n !== 'Cultivate'); o.gone = !/Group 2/.test(smText());
    // results: a broken code changes nothing, a good one is cleaned up, added once, and only fills in unanswered decks
    const paste = x => { hit('[data-act=smPaste]'); document.querySelector('#smT').value = x; hit('#sheet [data-act=smPasteGo]') }; paste('{"btb":"sim"'); o.bad = [!document.querySelector('#smE').hidden, (S.simRes || []).length]; closeSheet();
    const code = JSON.stringify({ btb: 'sim', id: 'r1', date: '2026-12-26', games: 200, note: 'x', decks: [{ n: 'Low <b>', w: 20, low: 1, setup: 9, why: ['One'], lost: ['<img src=x>'] }, { n: 'High', w: 900 }], answers: [{ c: "Muad'Dib, Prophet Foretold", a: { note: 'overwrite' } }, { c: 'Liesa, Shroud of Dusk', a: { cmd: 'asap', keep: ['Arcane Signet', 5], hold: [{ n: 'Opt', w: 'nope' }] } }] });
    paste('here you go ' + code + ' thanks'); paste(code); o.res = [S.simRes.length, S.simRes[0].decks.map(x => x.n + x.w).join(), S.decks[0].simA.note, d2.simA.cmd, d2.simA.keep.join(), d2.simA.hold[0].w, document.querySelectorAll('main img, main .smrow b b').length];
    [...document.querySelectorAll('.smrow')][1].click(); o.why = [/10%/.test(sh().innerText), /Hard for the AI/.test(sh().innerText), /9 of 200/.test(sh().innerText), sh().querySelectorAll('li').length, sh().querySelectorAll('.body img').length]; closeSheet();
    hit('[data-act=smDelAsk]'); o.del = [S.simRes.length]; hit('#sheet [data-act=smDel]'); o.del.push(S.simRes.length); return o });
  assert.deepStrictEqual(r, { tabs: ['Decks', 'Research', 'Simulate', 'Collection', 'Play', 'Setup'], pkg: ['Packages', 'Decks'], empty: true, pod: 'mf,d2', find: 'Opt', noBasics: true, count: '6 of 9 questions answered · 26 of 100 cards', text: [true, true, true, true, true, true, 3], forge: [true, true], auto: [true, true, false, false, false, true], gone: true, bad: [true, 0],
    res: [1, 'High200,Low <b>20', 'Scry\nfirst', 'asap', 'Arcane Signet', 'cmd', 0], why: [true, true, true, 2, 0], del: [1, 0] });
  const txt = await p.evaluate(() => podText), dir = __dirname + '/../tools/sim/', readme = require('fs').readFileSync(dir + 'README.md', 'utf8'), head = txt.split('\n=== ')[0];
  assert.ok(head.includes(readme.match(/check out `(\w{40})`/)[1]), 'the message and tools/sim/README.md name the same Forge commit');
  for (const f of head.match(/[\w-]+\.(?:patch|py|sh)|notes-example\.txt/g)) assert.ok(require('fs').existsSync(dir + f), f);
  assert.ok(/tools\/sim/.test(head) && /within about 7 points/.test(head) && /"btb":"sim"/.test(head) && !/^=== /m.test(head));
  assert.ok(/pitch=/.test(head) && /`pitch=A;B`/.test(readme) && readFileSync(dir + 'forge-changes.patch', 'utf8').includes('pitchStep'), 'discarding lands is explained and in the patch');
  // pod.py: front names for two-sided cards, "Late, to finish" holds the commander, and opening hands count without a mulligan answer
  const tmp = mkdtempSync(tmpdir() + '/pod-'); writeFileSync(tmp + '/pod.txt', '=== Late one\nCommander: The Ur-Dragon\nWinning setup: Group 1 = Norman Osborn // Green Goblin; Opt | Group 2 = Shock\nCast commander: Late, to finish\nOpening hand needs: Sol Ring\nHold back: Fell the Profane // Fell Mire = I have enough mana\nCards:\n98 Forest\n1 Fell the Profane // Fell Mire\n');
  execFileSync('python3', ['-B', dir + 'pod.py', tmp + '/pod.txt', tmp]);
  assert.strictEqual(readFileSync(tmp + '/notes.txt', 'utf8').trim(), '[Lateone]\nparts=Norman Osborn;Opt/Shock\nsetup=Norman Osborn;Opt;Shock\nkeep=1:Sol Ring\ntutor=parts\nhold=The Ur-Dragon@turn>=7;Fell the Profane@mana>=7');
  assert.ok(/^98 Forest\n1 Fell the Profane$/m.test(readFileSync(tmp + '/Lateone.dck', 'utf8')), 'Forge only knows two-sided cards by their front name');
  // what the app read fills the gaps, the owner's answers come first, and Forge's "never cast" list is lifted for good cards
  writeFileSync(tmp + '/pod.txt', '=== Auto\nCommander: Bear\nFirst three turns: Sol Ring\nHold back: Engine B = I have enough mana\nApp: ramp: Sol Ring; Mind Stone\nApp: plays well here: Engine A // Back; Engine B\nApp: combos: One + Two | Three + Four\nApp: throws lands: Seismic Assault\nApp: paid for discards: Monument to Endurance\nCards:\n97 Forest\n1 Beast Within\n1 Engine B\n');
  execFileSync('python3', ['-B', dir + 'pod.py', tmp + '/pod.txt', tmp]);
  assert.strictEqual(readFileSync(tmp + '/notes.txt', 'utf8').trim(), '[Auto]\nparts=One/Two\nlike=Engine A\ncmdfirst=turn>=0\npitch=Seismic Assault\npayoffs=Monument to Endurance\nuse=Beast Within\ntutor=parts\nfirst=Sol Ring@turn<=4\nhold=Engine B@mana>=7');
  assert.deepStrictEqual(errs, []); await close();
});

check('Quick games: decks play each other on this device', async () => {
  const { p, errs, close } = await open();
  await p.evaluate(() => { const mk = (n, t, mc, o, x) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\d+/) || [0])[0] * 1 + (mc.match(/[WUBRG]/g) || []).length, o: o || '', ci: [], pm: [], img: '', p: 0, ...x } };
    mk('Forest', 'Basic Land — Forest', '', '({T}: Add {G}.)', { pm: ['G'] }); mk('Bear Boss', 'Legendary Creature — Bear', '{1}{G}', '', { pt: '2/2' });
    for (let i = 1; i <= 6; i++) { mk('Beast ' + i, 'Creature — Beast', '{' + i + '}{G}', '', { pt: (i + 1) + '/' + (i + 1) }); mk('Wall ' + i, 'Creature — Wall', '{' + i + '}{G}', 'Defender', { pt: '0/1' }) }
    mk('Bird 9', 'Creature — Bird', '{2}{G}', 'Flying, haste', { pt: '2/2' }); mk('Murder It', 'Instant', '{1}{G}', 'Destroy target creature.'); mk('Say No', 'Instant', '{G}{G}', 'Counter target spell.'); mk('Big Wipe', 'Sorcery', '{3}{G}', 'Destroy all creatures.'); mk('Test Rift', 'Instant', '{1}{G}', "Return target nonland permanent you don't control to its owner's hand.\nOverload {6}{G}"); mk('Test Warp', 'Instant', '{2}{G}', "The owner of target permanent shuffles it into their library, then reveals the top card of their library."); mk('Test Prison', 'Enchantment', '{2}{G}', "Creatures can't attack you unless their controller pays {2} for each creature they control that's attacking you."); mk('Elf Lord', 'Creature — Elf', '{2}{G}{G}', '{T}, Tap ten untapped Elves you control: Each opponent loses 10 life and you gain 10 life.', { pt: '2/3' });
    const mkD = (id, w, extra) => ({ id, name: id, cmd: ['Bear Boss'], bracket: 2, sections: [{ id: 'u', name: 'Unsorted' }], cards: [{ n: 'Forest', q: 38, s: 'u' }, ...[1, 2, 3, 4, 5, 6].map(i => ({ n: w + ' ' + i, q: 10, s: 'u' })), ...(extra || [{ n: 'Bird 9', q: 1, s: 'u' }])] });
    S.decks.push(mkD('Red', 'Beast'), mkD('Blue', 'Beast'), mkD('Gold', 'Beast'), mkD('Walls', 'Wall')); S.simPod = ['Red', 'Blue', 'Gold', 'Walls']; S.simTab = 'pod'; location.hash = 'simulate'; route() });
  // what cards do to the others
  const k = await p.evaluate(() => { const c = n => podCard(n); return [c('Murder It').rem.c, c('Murder It').inst, c('Say No').ctr, c('Big Wipe').wipe.c, c('Test Rift').over.c, c('Test Rift').rem.how, !!c('Test Warp').rem, c('Test Prison').tax, c('Beast 1').rem, dmgCard('Elf Lord').parts.find(q => q.k === 'act').tn] });
  assert.deepStrictEqual(k, [true, true, 'a', true, 7, 'h', true, 2, null, 10]);
  // the same deck in every seat wins the same share, games end, and life goes to the right player
  const m = await p.evaluate(() => { const g = x => S.decks.find(d => d.id === x), run = (l, n) => { const z = podOpen(l, n, 's'); let seen = 0; z.T.log = () => { seen = Math.max(seen, ...z.T.life) }; while (!z.play(1000)); return { w: z.R.D.map(d => Math.round(100 * d.w / n)), none: z.R.none, seen } };
    const same = run([g('Red'), g('Red'), g('Red'), g('Red')], 400), walls = run([g('Red'), g('Blue'), g('Gold'), g('Walls')], 200), two = run([g('Red'), g('Walls')], 100), again = run([g('Red'), g('Walls')], 100); return { same, walls, two, again } });
  assert.ok(m.same.w.every(x => x > 15 && x < 35) && m.same.none < 40, JSON.stringify(m.same)); assert.ok(m.walls.w[3] < 5, JSON.stringify(m.walls)); assert.ok(m.two.w[0] > 90 && m.two.seen === 40, JSON.stringify(m.two)); assert.deepStrictEqual(m.two, m.again);
  // the button, the results and their reasons
  await p.click('[data-act=pqGo]'); assert.ok(await p.isVisible('.smqk .smprog')); await p.waitForFunction(() => S.simRes && S.simRes.length, null, { timeout: 60000 });
  const o = await p.evaluate(() => { const r = S.simRes[0]; const t = document.querySelector('.smres').innerText; document.querySelector('.smrow').click(); return { q: r.q, games: r.games, sum: r.decks.reduce((a, x) => a + x.w, 0) <= 500, last: r.decks[3].n, t: /500 quick games/.test(t) && /Walls/.test(t), why: /Why it won/.test(document.querySelector('#sheet').innerText), go: !!document.querySelector('[data-act=pqGo]') } });
  assert.deepStrictEqual(o, { q: 1, games: 500, sum: true, last: 'Walls', t: true, why: true, go: true });
  // "Is my change better?": Walls with creatures that attack wins more than Walls
  await p.evaluate(() => { closeSheet(); S.simQ = 'ab'; S.simTry = { id: 'Walls', out: ['Wall 1', 'Wall 2', 'Wall 3'], inn: ['Beast 1', 'Beast 2', 'Beast 3'] }; rerender(); A.pqGo() }); await p.waitForFunction(() => S.simRes.length > 1, null, { timeout: 60000 });
  const b = await p.evaluate(() => { const r = S.simRes[0]; const c = r.decks.find(x => x.of); return [r.games, c.of, r.decks.length, smSeats(r), /more/.test(smAbHtml(r)) || /Too close/.test(smAbHtml(r))] }); assert.deepStrictEqual(b, [1000, 'Walls', 5, 4, true]);
  // stopping leaves the button ready again
  await p.click('[data-act=pqGo]'); await p.click('[data-act=smStop]'); assert.ok(await p.isVisible('[data-act=pqGo]')); assert.strictEqual(await p.evaluate(() => S.simRes.length), 2);
  assert.deepStrictEqual(errs, []); await close();
});

check('Play-outs count Auras, Equipment, Roles, explore and granted abilities', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const mk = (n, t, mc, o, x) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\d+/) || [0])[0] * 1 + (mc.match(/[WUBRG]/g) || []).length, o: o || '', ci: [], pm: [], img: '', p: 0, ...x } };
    mk('Forest', 'Basic Land — Forest', '', '({T}: Add {G}.)', { pm: ['G'] }); mk('Mira of the Test', 'Legendary Creature — Bear', '{1}{G}', 'Whenever Mira enters or attacks, create a Virtuous Role token attached to another target creature you control.', { pt: '2/2' }); mk('Boss', 'Legendary Creature — Bear', '{1}{G}', '', { pt: '1/1' });
    mk('Big Aura', 'Enchantment — Aura', '{1}{G}', 'Enchant creature\nEnchanted creature gets +3/+3 and has flying.'); mk('Per Aura', 'Enchantment — Aura', '{G}', 'Enchant creature\nEnchanted creature gets +1/+1 for each enchantment you control and has first strike.'); mk('Blank', 'Enchantment', '{1}{G}', ''); mk('Test Blade', 'Artifact — Equipment', '{2}', 'Equipped creature gets +3/+0.\nEquip {1}'); mk('Bestowed', 'Enchantment Creature — Spirit', '{1}{G}', 'Bestow {4}{G}\nFlying\nEnchanted creature gets +2/+2 and has flying.', { pt: '2/2' });
    mk('Pacify', 'Enchantment — Aura', '{G}', "Enchant creature\nEnchanted creature can't attack or block."); mk('Guide', 'Legendary Creature — Merfolk', '{G}{U}', 'At the beginning of combat on your turn, each Merfolk creature you control explores.', { pt: '1/1' }); mk('First', 'Legendary Creature — Vampire', '{W}{B}', 'Whenever you attack, target attacking Vampire that isn\'t a Demon becomes a Demon in addition to its other types. It gains "When this creature dies, draw a card and create a tapped 4/3 white and black Vampire Demon creature token with flying."', { pt: '1/1' });
    mk('Hive Lord', 'Creature — Sliver', '{G}', 'All Sliver creatures get +1/+1.', { pt: '1/1' }); mk('Hive Wing', 'Creature — Sliver', '{G}', 'Sliver creatures you control have flying.', { pt: '1/1' }); mk('Gnarl', 'Creature — Beast', '{G}', 'This creature gets +1/+1 for each Aura on the battlefield.', { pt: '1/1' }); mk('Banner', 'Artifact', '{3}', 'Creatures you control of the chosen type get +1/+1.');
    const P = n => dmgCard(n).parts, has = (n, f) => P(n).some(f), o = {};
    o.read = [has('Big Aura', q => q.k === 'att' && q.n === 3 && q.kw.fly), has('Per Aura', q => q.k === 'att' && q.per && q.kw.fs), has('Test Blade', q => q.k === 'att' && q.n === 3) && dmgCard('Test Blade').eqc === 1, dmgCard('Bestowed').bst.cost === 5, !has('Pacify', q => q.k === 'att'), has('Mira of the Test', q => q.role === 'virtuous' && q.on === 'atkSelf'), has('Guide', q => q.xpl === 'each' && q.xw === 'merfolk'), has('First', q => q.gd && q.gd.tok.pw === 4 && q.gd.dr === 1), has('Hive Lord', q => q.k === 'anth' && q.n === 1), has('Hive Wing', q => q.k === 'tkw' && q.kw.fly), has('Gnarl', q => q.k === 'sb' && q.per), has('Banner', q => q.k === 'anth' && q.ch)].map(x => !!x);
    o.miss = ['Big Aura', 'Per Aura', 'Test Blade', 'Guide', 'First', 'Hive Lord', 'Hive Wing', 'Gnarl', 'Banner'].flatMap(n => dmgCard(n).miss);
    // more damage by turn 8 than the same deck with a card that does nothing
    const run = n => { const d = { id: 't' + n, name: n, cmd: ['Boss'], bracket: 2, sections: [{ id: 'u', name: 'Unsorted' }], cards: [{ n: 'Forest', q: 40, s: 'u' }, { n: 'Gnarl', q: 20, s: 'u' }, { n, q: 39, s: 'u' }] }; const w = smWatch(d, 300, 's'); w.to = 300; const z = dmgSim(d, 0, w); return smAvg(z.one) };
    o.avg = ['Blank', 'Big Aura', 'Per Aura', 'Test Blade', 'Bestowed'].map(run); return o });
  assert.deepStrictEqual(r.read, r.read.map(() => true)); assert.deepStrictEqual(r.miss, []);
  assert.ok(r.avg.slice(1).every(x => x < r.avg[0] - .5), JSON.stringify(r.avg)); assert.deepStrictEqual(errs, []); await close();
});

check('Simulate one deck: a run on this device, its report, comparisons and switches', async () => {
  const { p, errs, close } = await open();
  await p.evaluate(() => { const d = S.decks[0]; const mk = (n, t, mc, o, x) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\d+/) || [0])[0] * 1 + (mc.match(/[WUBRG]/g) || []).length, o: o || '', ci: [], pm: [], img: '', p: 0, ...x } };
    mk('Test Bear', 'Creature — Bear', '{1}{R}', '', { pw: '2', pt: '2/2' }); mk('Test Giant', 'Creature — Giant', '{4}{R}{R}', '', { pw: '6', pt: '6/6' }); mk('Test Moon', 'Creature — Spirit', '{W}', ''); mk('Test Tutor', 'Sorcery', '{1}{G}', 'Search your library for a creature card, reveal it, put it into your hand, then shuffle.');
    ['Mountain', 'Forest', 'Island'].forEach((n, i) => mk(n, 'Basic Land — ' + n, '', '', { pm: ['RGU'[i]] }));
    d.cards = [...'abcdefghijkl'].map((x, i) => { const n = 'Bear ' + x; mk(n, 'Creature — Bear', '{1}{R}', '', { pw: '2', pt: '2/2' }); return { n, q: 1, s: 'u' } }).concat([{ n: 'Test Giant', q: 1, s: 'u' }, { n: 'Test Moon', q: 1, s: 'u' }, { n: 'Test Tutor', q: 1, s: 'u' }, { n: 'Mountain', q: 12, s: 'u' }, { n: 'Forest', q: 8, s: 'u' }, { n: 'Island', q: 5, s: 'u' }, { n: 'Test Bear', q: 1, s: 'm' }]);
    S.simS = 500; location.hash = 'simulate'; route(); window.hit = (q, r = document) => r.querySelector(q).click() });
  const idle = () => p.waitForFunction(() => !SMJ);
  const r = await p.evaluate(() => { const o = {}; const d = S.decks[0]; const run = (x, n, list) => { const w = smWatch(x, n, 's', list); w.to = n; return dmgSim(x, 0, w) };
    const a = run(d, 300), b = run(d, 300); o.same = smAvg(a.one) === smAvg(b.one) && a.done === 300;
    // white can't be made here, so the white card never comes out, unless colors are switched off
    const c = x => x.cards['Test Moon'].cast; o.moon = c(a); S.simCol = false; o.moonOff = c(run(d, 300)) > 0; S.simCol = true;
    // your answers: a commander you cast late, a card held back, a tutor that finds the setup
    const t = f => { const x = JSON.parse(JSON.stringify(d)); x.simA = { parts: [], seek: {}, ...f }; return run(x, 300) }; o.late = Math.min(...t({ cmd: 'late' }).cmd) >= 7 && Math.min(...a.cmd) < 7;
    const set = t({ parts: [{ name: 'Big', cards: ['Test Giant'] }] }), no = (() => { const x = JSON.parse(JSON.stringify(d)); x.simA = { parts: [{ name: 'Big', cards: ['Test Giant'] }], seek: {} }; x.cards.find(k => k.n === 'Test Tutor').n = 'Test Moon'; return run(x, 300) })(); o.tutor = smBy(set.set, 10) > smBy(no.set, 10) + .05;
    o.hold = t({ hold: [{ n: 'Test Giant', w: 'kill' }], cmd: 'rare' }).cards['Test Giant'].cast < a.cards['Test Giant'].cast;
    S.simAns = false; o.ansOff = Math.min(...t({ cmd: 'late' }).cmd) < 7; S.simAns = true;
    // more lands, fewer games short on them; a swap keeps the deck's size and leaves the deck alone
    o.lands = run(d, 300, smLandList(4)).why.screw < run(d, 300, smLandList(-4)).why.screw; const n0 = total(d), w = smWith(d, ['Test Moon', 'Mountain'], ['Test Bear', 'Forest']); o.with = [total(w) === n0, total(d) === n0, w.cards.some(x => x.n === 'Test Moon'), w.cards.filter(x => x.n === 'Mountain').reduce((x, y) => x + y.q, 0)];
    // the Damage clock in Stats is untouched by all this
    const k = dmgSim(d); o.clock = k.games === 400 && dmgSim(d) === k; hit('[data-act=smRun]'); return o });
  assert.deepStrictEqual(r, { same: true, moon: 0, moonOff: true, late: true, tutor: true, hold: true, ansOff: true, lands: true, with: [true, true, false, 11], clock: true });
  await idle();
  const u = await p.evaluate(() => { const o = {}; const q = x => document.querySelector(x); o.tiles = document.querySelectorAll('.smtiles .stat').length > 2; o.color = /Test Moon/.test(q('.smout').innerText); o.tip = !!q('.smtip'); hit('[data-act=smOpt][data-k=simTips]'); o.noTip = !q('.smtip'); hit('[data-act=smOpt][data-k=simTips]'); o.kept = S.decks[0].simR.length;
    const c = q('.smch').getBoundingClientRect(); q('.smch').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: c.right - 5, clientY: c.top + 40 })); o.read = /By turn 12/.test(q('.smread').textContent);
    S.decks[0].cards[0].q = 1; S.decks[0].cards.pop(); S.decks[0].cards.push({ n: 'Test Bear', q: 1, s: 'm' }); rerender(); o.fresh = /changed since this run/.test(q('.smout').innerText); S.decks[0].cards.find(x => x.n === 'Mountain').q++; rerender(); o.old = /changed since this run/.test(q('.smout').innerText); S.decks[0].cards.find(x => x.n === 'Mountain').q--;
    hit('[data-act=smSwap]'); o.wait = q('[data-act=smSwGo]').disabled; hit('[data-act=smSwPick][data-k=out]'); hit('#smL [data-n="Test Moon"]'); hit('[data-act=smSwPick][data-k=inn]'); hit('#smL [data-n="Test Bear"]'); hit('[data-act=smSwGo]'); return o });
  assert.deepStrictEqual(u, { tiles: true, color: true, tip: true, noTip: true, kept: 1, read: true, fresh: false, old: true, wait: true });
  await idle();
  const v = await p.evaluate(() => { const o = {}; const d = S.decks[0]; o.cmp = document.querySelectorAll('.smcmp tbody tr').length > 2; const n = total(d); hit('[data-act=smApply]'); const at = x => (d.cards.find(c => c.n === x) || {}).s; o.applied = [at('Test Bear') !== 'm', at('Test Moon'), total(d) === n]; hit('#toast button'); const e = S.decks[0]; o.undone = [e.cards.find(c => c.n === 'Test Bear').s, total(e) === n];
    const d2 = JSON.parse(JSON.stringify(d)); d2.id = 'd2'; d2.name = 'Second'; S.decks.push(d2); rerender(); hit('[data-act=smRank]'); return o });
  assert.deepStrictEqual(v, { cmp: true, applied: [true, 'm', true], undone: ['m', true] }); await idle();
  assert.strictEqual(await p.evaluate(() => { const n = document.querySelectorAll('.smcmp tbody tr').length; closeSheet(); hit('[data-act=smLands]'); return n }), 2); await idle();
  // How many lands: one count is the best, the curve behind it is smooth, and it finds a peak in noisy numbers
  const ld = await p.evaluate(() => { const c = [...document.querySelectorAll('.smcmp tbody tr')].map(x => x.lastElementChild.textContent), K = [-4, -3, -2, -1, 0, 1, 2, 3, 4], Y = smLandFit(K, K.map((k, i) => .6 - .01 * (k - 2) ** 2 + (i % 2 ? .004 : -.004))); return [c.filter(x => x === 'Best').length, c.every(x => /^(Best|As good|A bit worse|Worse)$/.test(x)), /best count|^Best: \d+ lands/.test(document.querySelector('#smRes h3').textContent), K[Y.indexOf(Math.max(...Y))]] });
  assert.deepStrictEqual(ld, [1, true, true, 2]);
  assert.strictEqual(await p.evaluate(() => { const n = document.querySelectorAll('.smcmp tbody tr').length; closeSheet(); hit('[data-act=smMaybe]'); hit('#smL [data-n="Test Giant"]'); return n }), 9); await idle();
  assert.strictEqual(await p.evaluate(() => document.querySelectorAll('[data-act=smMbTry]').length), 1);
  assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: cards that make themselves cheaper, tribal discounts and free spells', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}; const d = S.decks[0]; const mk = (n, t, mc, tx, pt) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\d+/) || [0])[0] * 1 + (mc.match(/[WUBRG]/g) || []).length, o: tx || '', ci: [], pm: [], img: '', p: 0, ...(pt ? { pw: pt.split('/')[0], pt } : {}) } };
    mk('Forest', 'Basic Land — Forest', '', ''); CARDS.Forest.pm = ['G']; mk('Boss', 'Legendary Creature — Elf', '{G}', '', '1/1'); mk('Big Bear', 'Creature — Bear', '{2}{G}', '', '6/6'); mk('Small Dragon', 'Creature — Dragon', '{2}{G}', '', '2/2');
    mk('The Great Henge', 'Legendary Artifact', '{7}{G}{G}', 'This spell costs {X} less to cast, where X is the greatest power among creatures you control.\n{T}: Add {G}{G}. You gain 2 life.\nWhenever a nontoken creature you control enters, put a +1/+1 counter on it and draw a card.');
    mk('Earthquake Dragon', 'Creature — Elemental Dragon', '{14}{G}', 'This spell costs {X} less to cast, where X is the total mana value of Dragons you control.\nFlying, trample', '10/10');
    mk('Free Swat', 'Instant', '{2}{G}', 'If you control a commander, you may cast this spell without paying its mana cost.\nDestroy target artifact.');
    const run = (L, n = 300) => { d.cmd = ['Boss']; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); const w = smWatch(d, n, 's'), c = w.cast, pay = {}; w.to = n; w.cast = (x, s, t, v) => { (pay[x] = pay[x] || new Set()).add(v); c(x, s, t, v) }; const A = dmgSim(d, 0, w); return { A, pay: x => [...pay[x] || []].sort((a, b) => a - b), html: smCardsHtml(d, A) } };
    // 6 power out: 9 becomes 3. Every 3-mana Dragon takes 3 more off, down to the {G}
    const a = run([['Forest', 38], ['Big Bear', 25], ['The Great Henge', 1]]); o.henge = a.pay('The Great Henge').filter(v => v !== 8 && v !== 9);
    const b = run([['Forest', 38], ['Small Dragon', 25], ['Earthquake Dragon', 4], ['Free Swat', 3]]); o.quake = b.pay('Earthquake Dragon').every(v => [1, 3, 6, 9, 12, 15].includes(v)) && b.pay('Earthquake Dragon')[0] === 1; o.swat = b.pay('Free Swat')[0]; o.says = /costs 15, about [\d.]+ when cast/.test(b.html);
    // what other wordings read as, against a made-up game
    const y = (tl, x = {}) => ({ y: { tl, col: [], cost: 3, pow: 2, tou: 4, cre: /creature/.test(tl), ...x }, ctr: 0 }), bf = [y('artifact creature — myr'), y('legendary creature — wizard', { fly: true }), y('enchantment')], lands = [y('artifact land', { cost: 0 }), y('basic land — forest', { cost: 0 })];
    const G = { bf, perms: () => [...bf, ...lands], gy: () => [y('creature').y, y('instant').y, y('sorcery').y], gyk: () => 4, dom: () => 3, casts: () => 1, draws: () => 2, pow: p => p.y.pow, atk: p => p.y.cre, dev: () => 5 };
    o.less = ['affinity for artifacts', 'undaunted', '~ costs {1} less to cast for each instant and sorcery card in your graveyard.', '~ costs {x} less to cast, where x is the total power of creatures you control.', '~ costs {x} less to cast, where x is the total mana value of noncreature enchantments you control.', 'domain — ~ costs {2} less to cast for each basic land type among lands you control.', '~ costs {1} less to cast if you control a creature with flying.', '~ costs {3} less to cast if you control three or more wizards.', '~ costs {x} less to cast, where x is the total toughness of creatures you control.', 'delirium — ~ costs {2} less to cast if there are four or more card types among cards in your graveyard.'].map(l => dmgLess(l).n(G));
    o.full = ['~ costs {3} less to cast if it targets a tapped creature.', '~ costs {x} less to cast, where x is the greatest number of artifacts an opponent controls.', 'spells you cast cost {1} less to cast.'].map(dmgLess);
    // discounts for one kind of card
    const red = (n, tx, c) => { mk(n, 'Artifact', '{2}', tx); return dmgCard(n).parts.filter(q => q.k === 'red').map(q => [q.n, !!q.f(c.y), q.cz, q.ch])[0] }, drg = y('creature — dragon', { pow: 5, col: ['R'] }), elf = y('creature — elf', { col: ['G'] });
    o.red = [red('R1', 'Dragon spells you cast cost {1} less to cast.', drg), red('R2', 'Dragon spells you cast cost {1} less to cast.', elf), red('R3', 'Creature spells you cast with power 4 or greater cost {2} less to cast.', drg), red('R4', 'Creature spells you cast with power 4 or greater cost {2} less to cast.', elf), red('R5', 'Red creature spells you cast cost {1} less to cast.', drg), red('R6', 'As this artifact enters, choose a creature type.\nCreature spells you cast of the chosen type cost {1} less to cast.', elf), red('R7', 'Eminence — As long as R7 is in the command zone or on the battlefield, other Dragon spells you cast cost {1} less to cast.', drg)];
    return o });
  assert.deepStrictEqual(r, { henge: [3], quake: true, swat: 0, says: true, less: [2, 3, 2, 4, 3, 6, 1, 0, 8, 2], full: [null, null, null],
    red: [[1, true, 0, ''], [1, false, 0, ''], [2, true, 0, ''], [2, false, 0, ''], [1, true, 0, ''], [1, true, 0, 'c'], [1, true, 1, '']] });
  assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: card wordings in general, not just single cards', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}, d = S.decks[0]; const mk = (n, t, mc, tx, pt, pm) => { CARDS[n] = { n, t, mc, cmc: +(mc.match(/\d+/) || [0])[0] + (mc.match(/[WUBRG]/g) || []).length, o: tx || '', ci: [], pm: pm || [], img: '', p: 0, lg: 'legal', fx: [{ n, mc, t, o: tx || '', pt: pt || '' }] } };
    const all = ['W', 'U', 'B', 'R', 'G']; mk('Land', 'Basic Land — Forest', '', '', '', all); mk('Sand', 'Land — Desert', '', '{T}: Add {G}.', '', all); mk('Big Dragon', 'Creature — Dragon', '{5}{R}{R}', 'Flying', '5/5'); mk('Small Dragon', 'Creature — Dragon', '{2}{R}', '', '2/2'); mk('Bear', 'Creature — Bear', '{1}{G}', '', '2/2'); mk('Cantrip', 'Sorcery', '{1}', 'You gain 1 life.'); mk('Five', 'Creature — Bear', '{4}{R}', '', '4/4');
    mk('Ganax, Astral Hunter', 'Legendary Creature — Dragon', '{4}{R}', 'Flying\nWhenever Ganax or another Dragon you control enters, create a Treasure token. (It\'s an artifact with "{T}, Sacrifice this token: Add one mana of any color.")\nChoose a Background (You can have a Background as a second commander.)', '3/4', all);
    mk('Acolyte of Bahamut', 'Legendary Enchantment — Background', '{1}{G}', 'Commander creatures you own have "The first Dragon spell you cast each turn costs {2} less to cast."');
    mk('Dracogenesis', 'Enchantment', '{6}{R}{R}', 'You may cast Dragon spells without paying their mana costs.');
    mk('Hazezon, Shaper of Sand', 'Legendary Creature — Human Warrior', '{R}{G}{W}', 'Desertwalk\nYou may play Desert lands from your graveyard.\nWhenever a Desert you control enters, create two 1/1 red, green, and white Sand Warrior creature tokens.', '3/3');
    mk('Impact Tremors', 'Enchantment', '{1}{R}', 'Whenever a creature you control enters, this enchantment deals 1 damage to each opponent.'); mk('Parallel Lives', 'Enchantment', '{3}{G}', 'If an effect would create one or more tokens under your control, it creates twice that many of those tokens instead.');
    mk('Tellah, Great Sage', 'Legendary Creature — Human Wizard', '{3}{U}{R}', 'Whenever you cast a noncreature spell, create a 1/1 colorless Hero creature token. If four or more mana was spent to cast that spell, draw two cards. If eight or more mana was spent to cast that spell, sacrifice Tellah and it deals that much damage to each opponent.', '3/3');
    mk('Dark Ritual', 'Instant', '{B}', 'Add {B}{B}{B}.'); mk('Lathliss, Dragon Queen', 'Legendary Creature — Dragon', '{4}{R}{R}', 'Flying\nWhenever another nontoken Dragon you control enters, create a 5/5 red Dragon creature token with flying.', '6/6');
    mk('Blood Artist', 'Creature — Vampire', '{1}{B}', 'Whenever this creature or another creature dies, target player loses 1 life and you gain 1 life.', '0/1'); mk('Zulaport Cutthroat', 'Creature — Human', '{1}{B}', 'Whenever this creature or another creature you control dies, each opponent loses 1 life and you gain 1 life.', '1/1'); mk('Goblin Bombardment', 'Enchantment', '{1}{R}', 'Sacrifice a creature: This enchantment deals 1 damage to any target.'); mk('Fodder', 'Sorcery', '{1}{R}', 'Create two 1/1 red Goblin creature tokens.');
    mk('Craterhoof Behemoth', 'Creature — Beast', '{5}{G}{G}{G}', 'Haste\nWhen this creature enters, creatures you control gain trample and get +X/+X until end of turn, where X is the number of creatures you control.', '5/5'); mk('Aurelia', 'Legendary Creature — Angel', '{2}{R}{W}', 'Flying, vigilance, haste\nWhenever Aurelia attacks for the first time each turn, untap all creatures you control. After this phase, there is an additional combat phase.', '3/4');
    mk('Valkyrie', 'Creature — Angel', '{1}{W}', 'Flying\nWhenever another Angel you control enters, put a +1/+1 counter on this creature.', '2/3'); mk('Odd One', 'Creature — Bear', '{1}{G}', 'Whenever an opponent casts their third spell each turn, venture into the dungeon.', '2/2'); mk('Sick Bear', 'Creature — Bear', '{1}{G}', 'Whenever this creature attacks, it gets +2/+0 until end of turn.', '2/2');
    const run = (cmd, L, n = 200) => { d.cmd = cmd; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); const w = smWatch(d, n, 's'), c0 = w.cast, t0 = w.turn, s0 = w.saw, e0 = w.end, pay = {}, first = {}; let hurt = 0, saw = 0, by8 = 0; w.to = n; /* damage added up over all twelve turns, so faster is higher even when both decks win */ w.saw = (...a) => { saw++; return s0(...a) }; w.cast = (x, s, t, v) => { (pay[x] = pay[x] || new Set()).add(v); (first[x] = first[x] || []).push(t); c0(x, s, t, v) }; w.turn = z => { hurt += z.dealt; t0(z) }; w.end = x => { if (x) hurt += (12 - x) * 120; if (x && x < 9) by8++; return e0(x) }; dmgSim(d, 0, w); return { by8, hurt: hurt / n, saw: saw / n, pay: x => [...pay[x] || []].sort((a, b) => a - b), first: x => first[x] ? Math.min(...first[x]) : 99, has: x => (first[x] || []).length / n } };
    // a Background gives its text to the commander: 2 less, for the first Dragon each turn
    const g = run(['Ganax, Astral Hunter', 'Acolyte of Bahamut'], [['Land', 40], ['Big Dragon', 58]]); o.acolyte = g.pay('Big Dragon'); const g0 = run(['Ganax, Astral Hunter'], [['Land', 40], ['Big Dragon', 59]]); o.noAcolyte = g0.pay('Big Dragon');
    // Treasures wait: the one Ganax makes for himself helps pay for a 7-drop on turn 6. He isn't a mana rock
    o.rock = [msimCard('Ganax, Astral Hunter').k, isRampC('Ganax, Astral Hunter'), g0.first('Big Dragon')];
    o.free = run(['Ganax, Astral Hunter'], [['Land', 45], ['Dracogenesis', 14], ['Big Dragon', 40]]).pay('Big Dragon')[0];
    const hz = L => run(['Hazezon, Shaper of Sand'], L).hurt; const ds = hz([['Sand', 45], ['Impact Tremors', 54]]), fs = hz([['Land', 45], ['Impact Tremors', 54]]), dbl = hz([['Sand', 36], ['Impact Tremors', 4], ['Parallel Lives', 59]]), one = hz([['Sand', 36], ['Impact Tremors', 4], ['Cantrip', 59]]); o.desert = [ds > fs * 1.8, dbl > one * 1.15];
    o.tellah = run(['Tellah, Great Sage'], [['Land', 45], ['Cantrip', 54]]).saw < 21;
    o.ritual = [run(['Five'], [['Land', 40], ['Dark Ritual', 59]]).first('Five'), run(['Five'], [['Land', 40], ['Cantrip', 59]]).first('Five')];
    const lf = dmgCard('Lathliss, Dragon Queen').parts[0].f; o.lath = lf({ tl: 'creature — dragon', col: [] }) && !lf({ tl: 'token creature red dragon', col: [], tokn: 1 });
    const ar = x => { const L = c => run(['Zulaport Cutthroat'], [['Land', 40], ['Fodder', 40], [x, 4], [c, 15]]).hurt; return L('Zulaport Cutthroat') }; o.dies = ar('Goblin Bombardment') > ar('Cantrip') + 3;
    const cr = x => run(['Bear'], [['Land', 42], ['Bear', 40], [x, 17]]).by8; o.hoof = [cr('Craterhoof Behemoth') > cr('Cantrip') + 10, dmgCard('Craterhoof Behemoth').parts[0].pm.t]; o.aurelia = dmgCard('Aurelia').parts.map(q => [q.on, q.xc, q.o1]);
    o.ctr = dmgCard('Valkyrie').parts.map(q => [q.on, q.ctr.t]); o.atk = dmgCard('Sick Bear').parts.map(q => [q.on, q.pm.t, q.pm.n]);
    // the same answer with a tester game open or not, and what isn't counted is listed
    o.miss = dmgCard('Odd One').miss; o.inf = !dmgCard('Bear').inf; run(['Bear'], [['Land', 40], ['Odd One', 1], ['Bear', 58]]); o.html = /Text that isn't counted \(1 card\)/.test(smMissHtml(d)) && /third spell/.test(smMissHtml(d)); return o });
  assert.deepStrictEqual(r.acolyte.filter(v => v < 7), [5], 'Acolyte takes 2 off'); assert.deepStrictEqual(r.noAcolyte, [7]); assert.deepStrictEqual(r.rock.slice(0, 2), ['once', true]); assert.ok(r.rock[2] <= 6, 'saved Treasures: first Dragon on turn ' + r.rock[2]);
  assert.strictEqual(r.free, 0); assert.deepStrictEqual(r.desert, [true, true], 'Deserts make Warriors, and doublers double them'); assert.ok(r.tellah, 'cheap spells draw nothing with Tellah'); assert.ok(r.ritual[0] < r.ritual[1], 'rituals bring the commander out sooner: ' + r.ritual);
  assert.ok(r.lath, 'Lathliss doesn\'t trigger on her own tokens'); assert.ok(r.dies, 'death triggers need a sacrifice outlet'); assert.deepStrictEqual(r.hoof, [true, 'all']); assert.deepStrictEqual(r.aurelia, [['atkSelf', 1, 1]]);
  assert.deepStrictEqual(r.ctr, [['etb', 'self']]); assert.deepStrictEqual(r.atk, [['atkSelf', 'that', 2]]); assert.strictEqual(r.miss.length, 1); assert.ok(r.inf); assert.ok(r.html);
  assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: planeswalkers, reanimation, blink, copies, tutors and what a sacrifice is worth', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}, d = S.decks[0]; const mk = (n, t, mc, tx, pt, pm) => { CARDS[n] = { n, t, mc, cmc: +(mc.match(/\d+/) || [0])[0] + (mc.match(/[WUBRG]/g) || []).length, o: tx || '', ci: [], pm: pm || [], img: '', p: 0, lg: 'legal', fx: [{ n, mc, t, o: tx || '', pt: pt || '' }] } };
    const all = ['W', 'U', 'B', 'R', 'G']; mk('Land', 'Basic Land — Forest', '', '', '', all); mk('Boss', 'Legendary Creature — Bear', '{9}', '', '1/1'); mk('Blank', 'Artifact', '{4}', ''); mk('Bear', 'Creature — Bear', '{1}{G}', '', '2/2'); mk('Titan', 'Creature — Giant', '{9}{G}', 'Trample', '12/12');
    mk('Walker', 'Legendary Planeswalker — Test', '{2}{G}{G}', '+1: Create a 3/3 green Beast creature token.\n−8: You get an emblem with "Creatures you control get +2/+2 and have flying."'); CARDS.Walker.fx[0].loyalty = CARDS.Walker.loy = '4';
    mk('Raise', 'Sorcery', '{1}{B}', 'Return target creature card from your graveyard to the battlefield.'); mk('Bury', 'Sorcery', '{B}', 'Search your library for a card, put that card into your graveyard, then shuffle.');
    mk('Blinker', 'Creature — Human', '{2}{W}', 'At the beginning of combat on your turn, exile another target creature you control, then return that card to the battlefield under its owner\'s control.', '1/1'); mk('Maker', 'Creature — Human', '{2}{W}', 'When this creature enters, create two 2/2 white Knight creature tokens.', '1/1');
    mk('Desert Lady', 'Legendary Creature — Human', '{3}{G}', 'Whenever Desert Lady enters or attacks, you may sacrifice a land. If you do, draw a card.\nWhenever a Desert card is put into your graveyard from anywhere, create a 4/2 green Plant Warrior creature token with reach.', '4/4'); mk('Sand', 'Land — Desert', '', '{T}: Add {G}.', '', all);
    mk('Rotcleaver', 'Legendary Creature — Zombie', '{2}{U}{B}', 'Whenever another Zombie you control dies, if it didn\'t have decayed, create a 2/2 black Zombie creature token with decayed.\nAt the beginning of your end step, you may sacrifice a Zombie. If you do, draw a card.', '3/3'); mk('Zed', 'Creature — Zombie', '{2}{B}', '', '3/3');
    mk('Twice', 'Creature — Bear', '{2}{G}', 'Whenever this creature enters or attacks, draw a card.', '2/2'); mk('Meren', 'Legendary Creature — Human', '{2}{B}{G}', 'Whenever another creature you control dies, you get an experience counter.\nAt the beginning of your end step, choose target creature card in your graveyard. If that card\'s mana value is less than or equal to the number of experience counters you have, return it to the battlefield. Otherwise, put it into your hand.', '3/4');
    mk('Epic', 'Sorcery', '{X}{U}{R}', 'Exile the top X cards of your library. You may cast instant and sorcery spells with mana value X or less from among them without paying their mana costs.'); mk('Study', 'Enchantment', '{2}{U}', 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.'); mk('Seek', 'Sorcery', '{1}{B}', 'Search your library for a card, put that card into your hand, then shuffle.');
    mk('Clone', 'Creature — Shapeshifter', '{3}{U}', 'You may have this creature enter as a copy of any creature on the battlefield.', '0/0'); mk('Edict', 'Creature — Zombie', '{2}{B}', 'When this creature enters, each player sacrifices a creature of their choice.', '3/1'); mk('Bolt', 'Instant', '{R}', 'Destroy target creature.');
    const run = (cmd, L, n = 200) => { d.cmd = cmd; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); const w = smWatch(d, n, 's'), s0 = w.saw, e0 = w.end; let win = 0, saw = 0; w.to = n; w.saw = (...a) => { saw++; return s0(...a) }; w.end = x => { win += x || 14; return e0(x) }; dmgSim(d, 0, w); /* the turn it wins, on average: lower is better */ return { win: win / n, saw: saw / n } };
    o.walker = run(['Boss'], [['Land', 40], ['Walker', 20], ['Bear', 10], ['Blank', 29]]).win < run(['Boss'], [['Land', 40], ['Walker', 1], ['Bear', 10], ['Blank', 48]]).win - 1;
    const re = x => run(['Boss'], [['Land', 40], ['Titan', 8], ['Bury', 20], [x, 20], ['Blank', 11]]).win; o.raise = re('Raise') < re('Blank') - 1;
    const bl = x => run(['Boss'], [['Land', 40], ['Maker', 25], [x, 15], ['Blank', 19]]).win; o.blink = bl('Blinker') < bl('Bear') - .4;
    const gin = x => run(['Desert Lady'], [[x, 45], ['Blank', 54]]).win; o.gin = gin('Sand') < gin('Land') - .7;
    // a real body isn't thrown away for one card when nothing replaces it, but Rotcleaver's own token is
    const z = dmgCard('Rotcleaver').parts; o.rot = [z.length, z[0].tok.dcy, !!z[1].cst]; o.rotRun = run(['Rotcleaver'], [['Land', 40], ['Zed', 59]]).win < run(['Boss'], [['Land', 40], ['Zed', 59]]).win;
    o.twice = dmgCard('Twice').parts.map(q => [q.on, q.sdr || q.dr]); o.twiceDraw = run(['Boss'], [['Land', 40], ['Twice', 59]]).saw > run(['Boss'], [['Land', 40], ['Bear', 59]]).saw + 4; o.meren = dmgCard('Meren').parts.map(q => q.on); o.study = [dmgCard('Study').parts[0].on, dmgCard('Study').parts[0].unl];
    const ep = dmgCard('Epic').do[0]; o.epic = [ep.k, ep.is, ep.free, typeof ep.mv]; o.miss = ['Walker', 'Raise', 'Blinker', 'Desert Lady', 'Rotcleaver', 'Twice', 'Meren', 'Epic', 'Study', 'Clone', 'Edict'].filter(n => dmgCard(n).miss.length);
    // tutors look for what the deck gets the most from, and the switch turns that off
    mk('Big Payoff', 'Enchantment', '{3}{G}', 'Whenever a creature you control enters, this enchantment deals 4 damage to each opponent.'); const tu = () => run(['Boss'], [['Land', 40], ['Seek', 12], ['Big Payoff', 1], ['Bear', 46]]).win; const on = tu(); S.simSeek = false; o.seek = on < tu() - .4; delete S.simSeek;
    // a quick game with all of these at one table ends with somebody winning
    const D = ['Rotcleaver', 'Desert Lady', 'Meren', 'Boss'].map((c, i) => ({ id: 'q' + i, name: 'Q' + i, cmd: [c], sections: [{ id: 'x', name: 'X' }], cards: [['Land', 36], ['Sand', 4], ['Walker', 6], ['Bear', 8], ['Maker', 8], ['Blinker', 6], ['Clone', 6], ['Edict', 6], ['Raise', 6], ['Bolt', 6], ['Study', 7]].map(([n, q]) => ({ n, q, s: 'x' })), bracket: 3 })); D.forEach(x => S.decks.push(x)); const g = podOpen(D, 60, 't'); g.play(1e9); o.v = [re('Raise'), re('Blank'), bl('Blinker'), bl('Bear'), gin('Sand'), gin('Land'), on, tu()].map(v => +v.toFixed(2)); o.pod = [g.R.rounds.length + g.R.none, g.R.none < 12]; return o });
  for (const k of ['walker', 'raise', 'blink', 'gin', 'rotRun', 'twiceDraw', 'seek']) assert.ok(r[k], k + ' ' + r.v);
  assert.deepStrictEqual(r.rot, [2, 1, true].map((v, i) => i === 1 ? true : v)); assert.deepStrictEqual(r.twice, [['self', 1], ['atkSelf', 1]]); assert.deepStrictEqual(r.meren, ['die', 'end']); assert.deepStrictEqual(r.study, ['ocast', 1]); assert.deepStrictEqual(r.epic, ['imp', 1, 1, 'function']);
  assert.deepStrictEqual(r.miss, []); assert.deepStrictEqual(r.pod, [60, true]); assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: extra turns for artifacts, tokens that count as artifacts, changelings, transmute and X searches', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}, d = S.decks[0]; d.sections = [{ id: 'u', name: 'Unsorted' }]; const mk = (n, t, mc, tx, pt) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\{[^}]+\}/g) || []).reduce((a, x) => a + (+x.slice(1, -1) || (x === '{X}' ? 0 : 1)), 0), o: tx || '', ci: ['U'], pm: /Land/.test(t) ? ['U', 'B'] : [], img: '', p: 0, lg: 'legal', fx: [{ n, mc, t, o: tx || '', pt: pt || '' }] } };
    mk('Isle', 'Land', '', '{T}: Add {U} or {B}.'); mk('Malcolm, Keen-Eyed Navigator', 'Legendary Creature — Siren Pirate', '{2}{U}', 'Flying\nWhenever one or more Pirates you control deal damage to your opponents, you create a Treasure token for each opponent dealt damage.\nPartner', '2/2');
    mk('Francisco, Fowl Marauder', 'Legendary Creature — Bird Pirate', '{1}{B}', "Flying\nFrancisco can't block.\nWhenever one or more Pirates you control deal damage to a player, Francisco explores.\nPartner", '0/1');
    mk('Shifter', 'Creature — Shapeshifter', '{U}', 'Changeling (This card is every creature type.)', '1/1'); mk('Bear', 'Creature — Bear', '{U}', '', '1/1'); mk('Time Sieve', 'Artifact', '{U}{B}', '{T}, Sacrifice five artifacts: Take an extra turn after this one.');
    mk('Academy Manufactor', 'Artifact Creature — Assembly-Worker', '{3}', 'If you would create a Clue, Food, or Treasure token, instead create one of each.', '1/3'); mk('Worldwalker Helm', 'Artifact', '{2}{U}', 'If you would create one or more artifact tokens, instead create those tokens plus an additional Map token.');
    mk('Shred Memory', 'Instant', '{1}{B}', 'Exile up to four target cards from a single graveyard.\nTransmute {1}{B}{B} ({1}{B}{B}, Discard this card: Search your library for a card with the same mana value as this card, reveal it, put it into your hand, then shuffle. Transmute only as a sorcery.)');
    mk('Whir of Invention', 'Instant', '{X}{U}{U}{U}', 'Improvise\nSearch your library for an artifact card with mana value X or less, put it onto the battlefield, then shuffle.'); mk('Dig', 'Sorcery', '{7}{U}', 'Delve\nDraw three cards.'); mk('Blank', 'Sorcery', '{9}{U}', '');
    mk('Battle-Axe', 'Artifact — Equipment', '{1}', "Equipped creature gets +2/+0.\nWhenever equipped creature deals combat damage to a player, create a token that's a copy of this Equipment.\nEquip {2}"); mk('Haunted One', 'Legendary Enchantment — Background', '{2}{B}', 'Commander creatures you own have "Whenever this creature becomes tapped, it and other creatures you control that share a creature type with it each get +2/+0 and gain undying until end of turn."');
    mk('Vault', 'Instant', '{U}{B}', 'Look at the top five cards of your library. As many times as you choose, you may pay 1 life, put those cards on the bottom of your library in any order, then look at the top five cards of your library. Then shuffle and put the last cards you looked at this way on top in any order.'); mk('Copy It', 'Sorcery', '{3}{U}', "Create a token that's a copy of target creature you control, except the token has flying and it isn't legendary."); mk('Read Up', 'Sorcery', '{U}', 'Investigate twice.');
    const cmd2 = ['Malcolm, Keen-Eyed Navigator', 'Francisco, Fowl Marauder'];
    const run = (L, cmd = cmd2, n = 300) => { d.cmd = cmd; const k = L.reduce((a, x) => a + x[1], 0); d.cards = [...L, ['Isle', 40], ['Blank', 58 - k]].map(([n, q]) => ({ n, q, s: 'u' })); const w = smWatch(d, n, 's'), pay = {}, c0 = w.cast; w.cast = (x, s, t, v) => { if (v != null) (pay[x] = pay[x] || new Set()).add(v); c0(x, s, t, v) }; w.to = n; const A = dmgSim(d, 0, w); A.pay = pay; return A }, P = L => ['Shifter', L];
    // Time Sieve: extra turns start early, never without it, and more artifacts make them last until the deck wins
    const a = run([P(16), ['Time Sieve', 20]]), none = run([P(16)]), m = run([P(16), ['Time Sieve', 10], ['Academy Manufactor', 10]]), h = run([P(16), ['Time Sieve', 10], ['Worldwalker Helm', 10]]), same = run([P(16), ['Time Sieve', 10]]), stay = A => { let k = 0, n = 0; for (let i = 0; i < A.n; i++) if (A.xt[i] <= 12) { n++; if (A.win[i] === A.xt[i]) k++ } return k / n };
    o.xt = [smBy(a.xt, 6) > .5, smBy(none.xt, 12), stay(m) > stay(same) + .1, stay(h) > stay(same)]; o.whole = [...a.xt, ...a.win, ...a.cmd].every(Number.isInteger); o.turns = a.T[5].n === 300 || a.T[5].n + [...a.win].filter(t => t < 5).length === 300;
    o.html = [/took an extra turn in/.test(smXtHtml(a)), smXtHtml(none)];
    // changelings are Pirates, bears aren't
    const f = dmgCard('Malcolm, Keen-Eyed Navigator').parts[0]; o.kin = [f.f(dmgCard('Shifter')), f.f(dmgCard('Bear')), dmgCard('Francisco, Fowl Marauder').parts[0].ea];
    // searches: transmute, X and the top of the library find the one Time Sieve; the switch turns that off
    const one = c => smBy(run([P(16), ['Time Sieve', 1], [c, 14]]).xt, 8), base = one('Blank'); o.find = ['Shred Memory', 'Whir of Invention', 'Vault'].map(c => one(c) > base + .15); S.simSeek = false; o.off = Math.abs(one('Shred Memory') - base) < .15; S.simSeek = true;
    o.whir = Math.min(...run([P(16), ['Time Sieve', 1], ['Whir of Invention', 14]]).pay['Whir of Invention']) >= 3; o.dig = Math.min(...run([P(10), ['Dig', 20], ['Read Up', 20]]).pay.Dig) < 8;
    o.miss = ['Malcolm, Keen-Eyed Navigator', 'Academy Manufactor', 'Worldwalker Helm', 'Time Sieve', 'Haunted One', 'Battle-Axe', 'Shred Memory', 'Dig', 'Read Up', 'Copy It'].filter(n => dmgCard(n).miss.length);
    const win = c => smAvg(run([P(16), [c, 14]]).one), w0 = win('Blank'); o.hit = ['Haunted One', 'Battle-Axe', 'Copy It'].map(c => win(c) < w0); o.clue = dmgCard('Read Up').arts;
    location.hash = 'simulate'; route(); return o });
  assert.deepStrictEqual(r.xt, [true, 0, true, true]); assert.ok(r.whole, 'turns are whole numbers'); assert.ok(r.turns, 'each round counts once'); assert.deepStrictEqual(r.html, [true, '']); assert.deepStrictEqual(r.kin, [true, false, 1]);
  assert.deepStrictEqual(r.find, [true, true, true]); assert.ok(r.off, 'the switch stops tutors from picking'); assert.ok(r.whir); assert.ok(r.dig, 'delve makes it cheaper'); assert.deepStrictEqual(r.miss, []); assert.deepStrictEqual(r.hit, [true, true, true]); assert.deepStrictEqual(r.clue, [{ t: 'clue', n: 2 }]);
  assert.ok(await p.locator('[data-k=simSeek]').count(), 'the switch is in Run settings'); assert.deepStrictEqual(errs, []); await close();
});

check('tester: three-color tokens, bonuses that add up, and triggers that happen again', async () => {
  const { p, errs, close } = await open({ desk: true }); await testerCards(p);
  const r = await p.evaluate(async () => { const o = {}, w = ms => new Promise(res => setTimeout(res, ms)); const mk = (n, t, mc, tx, pt) => { CARDS[n] = { n, t, mc, cmc: 3, o: tx, ci: [], pm: [], img: '', p: 0, lg: 'legal', fx: [{ n, mc, t, o: tx, pt: pt || '' }] } };
    mk('Sand', 'Land — Desert', '', '{T}: Add {G}.'); mk('Hazezon, Shaper of Sand', 'Legendary Creature — Human Warrior', '{R}{G}{W}', 'Desertwalk\nWhenever a Desert you control enters, create two 1/1 red, green, and white Sand Warrior creature tokens.', '3/3'); mk('Piker', 'Creature — Goblin', '{1}{R}', '', '2/1');
    mk('Jetmir, Nexus of Revels', 'Legendary Creature — Cat Demon', '{1}{R}{G}{W}', 'Creatures you control get +1/+0 and have vigilance as long as you control three or more creatures.\nCreatures you control also get +1/+0 and have trample as long as you control six or more creatures.\nCreatures you control also get +1/+0 and have double strike as long as you control nine or more creatures.', '5/4');
    mk('Rider', 'Creature — Devil', '{2}{R}{R}', 'Haste\nWhenever a creature you control attacks, this creature deals 1 damage to the player or planeswalker it\'s attacking.', '4/3'); mk('Isshin, Two Heavens as One', 'Legendary Creature — Human Samurai', '{R}{W}{B}', 'If a creature attacking causes a triggered ability of a permanent you control to trigger, that ability triggers an additional time.', '3/4');
    wipe(); T.turn = 5; put('Hazezon, Shaper of Sand', 'bf'); const c = put('Sand', 'hand'); tDo(() => tMove(c.id, 'bf')); await w(20); o.sand = T.bf.filter(b => b.token).length;
    wipe(); put('Jetmir, Nexus of Revels', 'bf'); const x = put('Piker', 'bf'); o.jet = [tNow(x)]; put('Piker', 'bf'); o.jet.push(tNow(x)); for (let i = 0; i < 6; i++) put('Piker', 'bf'); TGC = null; o.jet.push(tNow(x));
    const hit = n => { wipe(); T.turn++; put('Rider', 'bf'); if (n) put('Isshin, Two Heavens as One', 'bf', { sick: T.turn }); const a = T.dmg; A.tAttack(); closeSheet(); return T.dmg - a }; o.again = hit(1) - hit(0); return o });
  assert.strictEqual(r.sand, 2); assert.deepStrictEqual(r.jet, ['2/1', '3/1', '5/1']); assert.strictEqual(r.again, 1, 'Isshin doubles attack triggers'); assert.deepStrictEqual(errs, []); await close();
});

check('Simulate: convoke, improvise and delve are paid with creatures, artifacts and the graveyard', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const o = {}; const d = S.decks[0]; const mk = (n, t, mc, tx, pt) => { CARDS[n] = { n, t, mc, cmc: (mc.match(/\d+/) || [0])[0] * 1 + (mc.match(/[WUBRG]/g) || []).length, o: tx || '', ci: [], pm: [], img: '', p: 0, ...(pt ? { pw: pt.split('/')[0], pt } : {}) } };
    mk('Forest', 'Basic Land — Forest', '', ''); CARDS.Forest.pm = ['G']; mk('Boss', 'Legendary Creature — Elf', '{G}', '', '1/1'); mk('Big Bear', 'Creature — Bear', '{1}{G}', '', '5/5'); mk('Squire', 'Creature — Elf', '{G}', '', '1/1'); mk('Red Squire', 'Creature — Goblin', '{G}', '', '1/1');
    mk('Wurm', 'Creature — Wurm', '{5}{G}{G}', 'Convoke (Your creatures can help cast this spell.)\nTrample', '5/5'); mk('Red Wurm', 'Creature — Wurm', '{4}{R}', 'Convoke', '5/5'); mk('Angler', 'Creature — Fish', '{6}{G}', 'Delve (Each card you exile from your graveyard while casting this spell pays for {1}.)', '5/5'); mk('Miller', 'Sorcery', '{G}', 'Mill three cards.\nDraw a card.');
    mk('Idol', 'Artifact', '{3}', 'Improvise'); mk('Bauble', 'Artifact', '{0}', ''); mk('Rock', 'Artifact', '{1}', '{T}: Add {C}.'); CARDS.Rock.pm = ['C']; mk('Engineer', 'Creature — Vedalken', '{G}', 'Artifact spells you cast have convoke.', '1/3'); mk('Gizmo', 'Artifact', '{4}', ''); mk('Horror', 'Legendary Creature — Avatar', '{5}{G}{G}', "You can't spend mana to cast this spell.\nConvoke, delve", '8/8'); mk('Yard', 'Enchantment', '{G}', 'As long as there are seven or more cards in your graveyard, creatures you control get +1/+1.');
    const run = (L, cmd = 'Boss', n = 200) => { d.cmd = [cmd]; d.cards = L.map(([n, q]) => ({ n, q, s: 'u' })); const w = smWatch(d, n, 's'), c = w.cast, pay = {}; w.to = n; w.cast = (x, s, t, v) => { (pay[x] = pay[x] || []).push(v); c(x, s, t, v) }; dmgSim(d, 0, w); return x => { const l = pay[x] || []; return { n: l.length, min: Math.min(...l), max: Math.max(...l), avg: l.reduce((a, b) => a + b, 0) / (l.length || 1) } } };
    const F = ['Forest', 38], a = run([F, ['Squire', 30], ['Wurm', 4]])('Wurm'); o.convoke = [a.min < 4, a.avg < 6, a.max <= 7];
    // big attackers aren't tapped for it, and a card can't be paid for in a color nobody makes, unless a creature has it
    const big = run([F, ['Big Bear', 30], ['Wurm', 4]])('Wurm'); o.big = big.avg > a.avg; o.noRed = run([F, ['Squire', 30], ['Red Wurm', 4]])('Red Wurm').n; CARDS['Red Squire'].mc = '{R/G}'; o.red = run([F, ['Red Squire', 30], ['Red Wurm', 4]])('Red Wurm').n > 50;
    const dv = run([F, ['Miller', 24], ['Angler', 6]])('Angler'), ny = run([F, ['Squire', 24], ['Angler', 6]])('Angler'), yd = run([F, ['Miller', 18], ['Yard', 6], ['Angler', 6]])('Angler'); o.delve = [dv.min, dv.avg < 3, ny.avg > 6, yd.avg > dv.avg];
    const im = run([F, ['Bauble', 20], ['Idol', 6]])('Idol'), rk = run([F, ['Rock', 20], ['Idol', 6]])('Idol'); o.improvise = [im.min, im.avg < rk.avg - 1]; o.give = run([F, ['Engineer', 20], ['Gizmo', 6]])('Gizmo').min < 3;
    const h = run([F, ['Miller', 24], ['Squire', 12]], 'Horror')('Horror'); o.horror = [h.n > 50, h.max]; o.mill = ['Miller', 'Horror'].map(n => dmgCard(n).mill || 0);
    // a quick pod still finishes with them
    const x = JSON.parse(JSON.stringify(d)); x.id = 'cv'; x.name = 'Tapper'; x.cmd = ['Boss']; x.cards = [F, ['Squire', 40], ['Wurm', 21]].map(([n, q]) => ({ n, q, s: 'u' })); const y = JSON.parse(JSON.stringify(x)); y.id = 'cv2'; S.decks.push(x, y); const z = podOpen([x, y], 40, 's'); while (!z.play(1000)); o.pod = z.R.D.reduce((q, k) => q + k.w, 0) + z.R.none;
    return o });
  assert.deepStrictEqual(r, { convoke: [true, true, true], big: true, noRed: 0, red: true, delve: [1, true, true, true], improvise: [0, true], give: true, horror: [true, 0], mill: [3, 0], pod: 40 });
  assert.deepStrictEqual(errs, []); await close();
});

check('Simulate pod: a friend\'s deck, testing a change, and what changed since the results', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => { const o = {}; const q = x => document.querySelector(x), hit = x => q(x).click(); let copied = ''; copyNow = x => { copied = x; return true }; const d2 = JSON.parse(JSON.stringify(S.decks[0])); d2.id = 'd2'; d2.name = 'Second'; S.decks.push(d2);
    S.simPod = ['mf', 'd2']; S.simTab = 'pod'; location.hash = 'simulate'; route(); const names = main(S.decks[0]).map(c => c.n);
    hit('[data-act=smGuest]'); q('#smGn').value = "Ana's <b>deck"; q('#smGt').value = names.map(n => '1 ' + n).join('\n'); if (names.length < 20) q('#smGt').value += '\n' + [...Array(20)].map((_, i) => '1 Nope ' + i).join('\n'); sf = async () => ({ data: [] }); await A.smGuestGo(q('[data-act=smGuestGo]')); o.asks = !q('#smE').hidden; q('#smGc').value = S.decks[0].cmd[0]; await A.smGuestGo(q('[data-act=smGuestGo]'));
    const g = S.simG[0]; o.guest = [S.simPod.length, g.guest, S.decks.length, allCardNames().has(g.cards[0].n), document.querySelectorAll('main .list b b').length];
    // testing a change needs one to test, then sends both lists
    hit('[data-act=smQn][data-v=ab]'); hit('[data-act=smCopy]'); o.none = copied; const out = names.find(n => !isBasic(n) && !pureLand(n)); S.simTry = { id: 'mf', out: [out], inn: ['Opt2'] }; rerender(); hit('[data-act=smCopy]'); const b = copied.split('=== ');
    o.ab = [b.length, /Question: Does Desert slinger \(changed\) win more than Desert slinger\?/.test(b[0]), /\nInstead of: Desert slinger\n/.test(b[4]), b[4].includes('1 Opt2'), b[4].includes('1 ' + out + '\n')];
    const paste = c => { hit('[data-act=smPaste]'); q('#smT').value = JSON.stringify(c); hit('#sheet [data-act=smPasteGo]') }; const deck = (n, w, x) => ({ n, w, why: ['x'], lost: [], ...x });
    paste({ btb: 'sim', id: 'a', date: '2026-12-20', games: 200, decks: [deck('Desert slinger', 20), deck('Second', 90), deck("Ana's <b>deck", 90)] });
    paste({ btb: 'sim', id: 'b', date: '2026-12-26', games: 200, decks: [deck('Desertslinger', 20, { g: 100, turn: 9 }), deck('DesertSlinger (changed)', 60, { g: 100, of: 'desert slinger' }), deck('Second', 60), deck("Ana's <b>deck", 60)] });
    const R = S.simRes[0]; o.link = [R.decks.map(x => x.n).join(), R.decks.find(x => x.n === 'Desert slinger').id, /wins more/.test(q('.smres').innerText), /33%/.test(q('.smres > p:last-child').innerText)];
    S.decks[0].cards = S.decks[0].cards.filter(c => c.n !== out); rerender(); o.changed = /1 card changed since/.test(q('.smres').innerText); const i = R.decks.findIndex(x => x.id === 'mf'); hit(`.smres .smrow[data-i="${i}"]`); const t = q('#sheet').innerText; o.why = [t.includes('Out:') && t.includes(frontOf(out)), /Same table on/.test(t), /turn 9/.test(t)]; o.share = /Desert slinger: 20%/.test(smShareText(R)); closeSheet();
    hit(`[data-act=smQ][data-id="${g.id}"]`); hit('[data-act=smGuestEd]'); hit('[data-act=smGuestDel]'); o.del = [S.simG.length, S.simPod.length]; hit('#toast button'); o.back = [S.simG.length, S.simPod.length]; return o });
  assert.deepStrictEqual(r, { asks: true, guest: [3, 1, 2, true, 0], none: '', ab: [5, true, true, true, false], link: ["Desert slinger (changed),Second,Ana's <b>deck,Desert slinger", 'mf', true, true], changed: true, why: [true, true, true], share: true, del: [0, 2], back: [1, 3] });
  assert.deepStrictEqual(errs, []); await close();
});

check('Turn one: Bird and Bolt sides, its own switches, and nothing left behind when you change looks', async () => {
  const { p, errs, close } = await open({ look: 'T' });
  const r = await p.evaluate(() => { const o = {}; const root = document.documentElement; const has = c => root.classList.contains(c); const hit = q => document.querySelector(q).click(); const acc = () => getComputedStyle(root).getPropertyValue('--accent').trim();
    location.hash = 'setup'; route(); o.start = [has('tone'), has('bolt'), has('work'), has('storm') === matchMedia('(prefers-color-scheme:dark)').matches]; o.set = [!!document.querySelector('[data-act=oldTog]'), !!document.querySelector('[data-act=driftTog]')];
    hit('[data-act=tnSide][data-v=bolt]'); const dark = acc(); o.bolt = [has('storm'), S.tnSide]; hit('[data-act=tnSide][data-v=bird]'); o.bird = [has('storm'), acc() !== dark]; hit('[data-act=driftTog]'); o.still = has('sway'); o.local = !('tnSide' in JSON.parse(cloudPayload()));
    o.others = ['frame', 'A', 'plain', 'work'].map(k => { hit(`[data-act=lookKind][data-v="${k}"]`); return has('tone') || has('storm') || has('sway') }); hit('[data-act=lookKind][data-v=T]'); o.back = has('tone') && !has('work'); return o });
  assert.deepStrictEqual(r, { start: [true, false, false, true], set: [false, true], bolt: [true, 'bolt'], bird: [false, true], still: false, local: true, others: [false, false, false, false], back: true });
  assert.deepStrictEqual(errs, []); await close();
});

check('Player card: styles, the back, badges, stats, moving the picture, a new-badge note, and all of it reaching friends', async () => {
  const { p, errs, close } = await open({ look: 'T' });
  const r = await p.evaluate(async () => { const o = {}; const q = x => document.querySelector(x), hit = x => q(x).click(); const wait = async f => { for (let i = 0; i < 100 && !f(); i++) await new Promise(r => setTimeout(r, 50)); return !!f() };
    sf = async (path) => path.startsWith('/cards/named') ? { name: 'Test Bird', artist: 'Somebody', image_uris: { normal: 'https://cards.scryfall.io/normal/front/a/b/x.jpg' } } : { data: [] };
    const dk = S.decks[0].name, game = (i, w) => ({ id: 'g' + i, date: '2026-10-' + String(i + 1).padStart(2, '0'), players: [{ pid: 'me', deck: dk }, { pid: 'x', deck: '' }], winner: w ? 'me' : 'x', turns: 9 });
    S.players.push({ id: 'x', name: 'Xavi', decks: [] }); S.games = [...Array(9)].map((_, i) => game(i, i < 4)); S.pcard = { pic: 'initials', decks: true, stats: true, qr: true, store: '', pick: ['gone', 'gone2', 'gone3'], title: { pre: 'Captain', suf: 'the Topdecker' } };
    // the QR code is made in the app; this one was read back by a QR reader
    const m = qrMake('https://escoluis1.github.io/Brewbench/#friend=ABCD23'); let h = 0; for (let y = 0; y < m.n; y++) for (let x = 0; x < m.n; x++) h = (h * 31 + m.dark(y, x)) >>> 0; o.qr = [m.n, h];
    UI.ptab = 'card'; location.hash = 'play'; route(); o.front = await wait(() => /^data/.test(q('#pcTab').src)); const a = q('#pcTab').src; hit('[data-k=pcTab]'); o.back = await wait(() => q('#pcTab').src !== a) && UI.pcBack; hit('[data-k=pcTab]'); await wait(() => !UI.pcBack);
    o.style = []; for (const s of ['bird', 'bolt', 'night']) { PC().style = s; const c = await pcRender(); o.style.push([c.width, c.height, pcStyle(PC().style)]) } PC().style = 'auto'; S.tnSide = 'bolt'; o.auto = [pcStyle('auto')]; S.look = 'plain'; o.auto.push(pcStyle('auto')); S.look = 'T';
    hit('[data-act=pcOpen]'); hit('[data-act=pcSty][data-k=bird]'); o.sty = PC().style; hit('[data-act=pcPic][data-k=cmd]'); q('#pcAny').value = 'test bird'; await A.pcAny(); o.any = [PC().cmd, allCardNames().has('Test Bird')];
    const z = q('[data-pcmv=z]'); z.value = 180; z.dispatchEvent(new Event('input', { bubbles: true })); o.zoom = PC().pos.z; z.dispatchEvent(new Event('change', { bubbles: true })); hit('[data-act=pcPosReset]'); o.reset = !PC().pos;
    hit('[data-act=pcTab][data-k=show]'); o.def = pcData().sts.map(x => x[1]); hit('[data-act=pcStat][data-id=streak]'); hit('[data-act=pcStat][data-id=pals]'); o.sts = pcData().sts; hit(`[data-act=pcTog][data-k=stats]`); o.noSts = pcData().sts; hit(`[data-act=pcTog][data-k=stats]`);
    S.decks.push({ ...JSON.parse(JSON.stringify(S.decks[0])), id: 'd2', name: 'Second' }); pcSheet(); hit('[data-act=pcDeck][data-id=d2]'); o.pick = PC().pick;
    // saving the tenth game earns a badge, and the recap says so
    const g9 = S.games.slice(); RES = { players: [{ pid: 'me', deck: dk }, { pid: 'x', deck: '' }], bracket: 3, how: [], done() {} }; sheet('x', '<input id="gWin" value="me"><input id="gDate" value="2026-10-20"><input id="gTurns" value="8"><input id="gNotes" value="">'); A.resSave();
    o.recap = [sheet.last, /New badge/i.test(q('#sheet').innerText), UI.newB.L.map(b => b.name).includes('Regular')]; o.rc = await wait(() => /^data/.test(q('#rcImg').src)); PC().bnote = false; o.quiet = pcNewB(new Set()).length; PC().bnote = true;
    // a picked badge stays when it grows
    PC().badges = ['g10']; S.games = [...Array(50)].map((_, i) => game(i % 28, false)); o.grown = pcData().badges.map(b => b.name); S.games = g9; PC().badges = []; const got = pcBest(pcBadges()).length;
    // friends get the same card; a database that refuses the new parts still gets the old ones
    PC().style = 'bolt'; const put = []; let strict = false; CL.user = { uid: 'u1' }; CL.fb = { D: {}, fs: { doc: (...a) => a.slice(1).join('/'), deleteDoc: async () => { }, setDoc: async (d, c) => { if (strict && c.pc && 'style' in c.pc) throw { code: 'permission-denied' }; put.push([d, JSON.parse(JSON.stringify(c))]) }, getDoc: async () => ({ exists: () => false }) } };
    S.share = true; S.fcode = 'ABCD23'; await friendPublish(true); const c = put[0][1]; o.pub = [put[0][0], c.pc.style, c.pc.pre, c.pc.suf, c.pc.badges.length === Math.min(3, got), c.pc.sts.length]; const f = await pcRender(friendPc(c, 'ABCD23')); o.friend = f.width;
    put.length = 0; strict = true; await friendPublish(true); o.old = [put[0][0], 'style' in put[0][1].pc, S.fcode]; strict = false;
    // an old card without any of it still draws, and a photo that isn't a photo is dropped
    const old = friendPc({ name: 'Old', pc: { pic: 'photo', photo: 'https://example.com/x.png', stats: true, decks: true, st: { games: 2, wins: 1, dec: 2, dk: {} }, deckList: [{ name: 'A', cmd: ["Muad'Dib"] }], pt: ['1', '2'] } }, 'ZZZZ22'); o.oldCard = [old.photo, (await pcRender(old)).height];
    S.players.push({ id: 'fr', name: 'Old', decks: [], friend: { code: 'ZZZZ22', uid: 'u2', pc: old, pname: 'Old' } }); A.frPcView({ dataset: { id: 'fr' } }); o.view = await wait(() => /^data/.test(q('#frPcBig').src)); const s1 = q('#frPcBig').src; hit('[data-k=frPcBig]'); o.flip = await wait(() => q('#frPcBig').src !== s1);
    CL.user = null; CL.fb = null; return o });
  assert.deepStrictEqual(r, { qr: [33, 523923516], front: true, back: true, style: [[1080, 1350, 'bird'], [1080, 1350, 'bolt'], [1080, 1350, 'night']], auto: ['bolt', 'night'], sty: 'bird', any: ['Test Bird', true], zoom: 1.8, reset: true, def: ['Games', 'Wins', 'Win rate'], sts: [['4', 'Wins in a row'], ['1', 'People played']], noSts: [], pick: ['d2'],
    recap: ['Game saved', true, true], rc: true, quiet: 0, grown: ['Veteran'], pub: ['profiles/ABCD23', 'bolt', 'Captain', 'the Topdecker', true, 2], friend: 1080, old: ['profiles/ABCD23', false, 'ABCD23'], oldCard: ['', 1350], view: true, flip: true });
  assert.deepStrictEqual(errs, []); await close();
});

check('Get the app: steps on iPhone, Install elsewhere, and a friend code that reaches the new icon', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => { const o = {}; const q = x => document.querySelector(x), hit = x => q(x).click(); const wait = async f => { for (let i = 0; i < 60 && !f(); i++) await new Promise(r => setTimeout(r, 50)); return !!f() }; fbLoad = async () => { throw new Error('offline') };
    o.man = !!q('link[rel=manifest]'); location.hash = 'decks'; route(); hit('.instb [data-act=instOpen]'); o.steps = [sheet.last, document.querySelectorAll('.inst li').length, /already have decks here/.test(q('#sheet').innerText)]; closeSheet();
    hit('[data-act=instNo]'); o.gone = !q('.instb') && !('instNo' in JSON.parse(cloudPayload())); location.hash = 'setup'; route(); o.setup = !!q('[data-act=instOpen]');
    history.replaceState(null, '', location.pathname + '#friend=ABCD23'); window.dispatchEvent(new HashChangeEvent('hashchange')); o.link = await wait(() => sheet.last === 'Add your friend' && q('.inst')) && [location.search, location.hash, q('#sheet').innerText.includes('ABCD23')];
    hit('[data-act=fpHere]'); o.here = await wait(() => sheet.last === 'Player ABCD23' && q('[data-act=fpAdd]')); closeSheet(); sheet.last = '';
    // the browser has opened it already; the home screen app hasn't, does it once and tidies the address
    frFromUrl(); await new Promise(r => setTimeout(r, 750)); o.again = sheet.last; Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }); history.replaceState(null, '', location.pathname + '?friend=ABCD23#setup'); homeStart(); o.start = location.hash; frFromUrl(); o.home = await wait(() => q('[data-act=fpAdd]')) && [sheet.last, location.search]; closeSheet();
    rerender(); o.noBox = !q('[data-act=instOpen]'); location.hash = 'setup'; route(); o.noRow = !q('[data-act=instOpen]'); Object.defineProperty(navigator, 'standalone', { value: false, configurable: true });
    // Android, then a browser that offers to install
    IOS = false; Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile Safari/537.36', configurable: true }); S.instNo = 0; instSheet(); o.and = /home screen/i.test(q('.inst').innerText) && !/already have/.test(q('#sheet').innerText); closeSheet(); let asked = 0; const ev = new Event('beforeinstallprompt', { cancelable: true }); ev.prompt = () => asked++; ev.userChoice = Promise.resolve({}); window.dispatchEvent(ev); location.hash = 'decks'; route();
    o.btn = q('.instb [data-act=instOpen]').textContent; hit('.instb [data-act=instOpen]'); o.asked = [asked, ev.defaultPrevented]; return o });
  assert.deepStrictEqual(r, { man: false, steps: ['Get the app', 3, true], gone: true, setup: true, link: ['?friend=ABCD23', '#decks', true], here: true, again: '', start: '#decks', home: ['Player ABCD23', ''], noBox: true, noRow: true, and: true, btn: 'Install', asked: [1, true] });
  const m = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'app.webmanifest'), 'utf8')); assert.ok(m.icons.every(i => require('fs').existsSync(require('path').join(__dirname, '..', i.src))) && m.icons.some(i => i.sizes === '192x192'));
  assert.deepStrictEqual(errs, []); await close();
  const d = await open({ desk: true }); assert.strictEqual(await d.p.evaluate(() => { A.instOpen(); return !!document.querySelector('link[rel=manifest]') && document.querySelector('#instQr').width > 100 && !document.querySelector('.instb') }), true); assert.deepStrictEqual(d.errs, []); await d.close();
});

check('Retro frame and Arcane: every color has its own material, text stands out, and looks swap cleanly', async () => {
  const { p, errs, close } = await open({ look: 'R' });
  const r = await p.evaluate(async () => { const o = {}; const root = document.documentElement, has = c => root.classList.contains(c), hit = q => document.querySelector(q).click(), css = (e, k) => getComputedStyle(e).getPropertyValue(k).trim();
    const lum = h => { const m = h.slice(1).match(/../g).map(x => { x = parseInt(x, 16) / 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4 }); return .2126 * m[0] + .7152 * m[1] + .0722 * m[2] }, cr = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05) }, tok = k => css(root, k);
    const pic = async u => { const i = new Image(); i.src = u.replace(/^url\(["']?|["']?\)$/g, ''); try { await i.decode(); return i.naturalWidth > 50 } catch (e) { return false } };
    location.hash = 'setup'; route(); const tex = new Set(); o.low = []; o.pics = [];
    for (const c of ['W', 'U', 'B', 'R', 'G']) { hit(`[data-act=look][data-v=${c}]`); tex.add(tok('--tex')); o.pics.push(await pic(tok('--tex'))); if (!has('retro') || has('arcane') || root.dataset.c !== c) o.low.push(c + ' class');
      for (const [a, b] of [['--f-ink', '--frame'], ['--f-muted', '--frame'], ['--f-accent', '--frame'], ['--f-warn', '--frame'], ['--f-ok', '--frame'], ['--b-ink', '--surface'], ['--b-muted', '--surface'], ['--b-warn', '--surface'], ['--b-accent-ink', '--b-accent']]) if (cr(tok(a), tok(b)) < 4.5) o.low.push(`${c} ${a} ${cr(tok(a), tok(b)).toFixed(2)}`) }
    o.tex = tex.size; hit('[data-act=oldTog]'); o.old = [has('oldtext'), !!document.querySelector('#gf-goudy')]; hit('[data-act=oldTog]'); hit('[data-act=driftTog]'); o.still = has('drift'); hit('[data-act=driftTog]');
    hit('[data-act=lookKind][data-v=A]'); o.arc = [has('arcane'), has('retro'), has('drift'), !!document.querySelector('#gf-arc'), await pic(tok('--plq'))]; for (const [a, b] of [['--ink', '--surface'], ['--muted', '--surface'], ['--muted', '--bg'], ['--accent-ink', '--accent'], ['--warn', '--surface'], ['--danger', '--surface']]) if (cr(tok(a), tok(b)) < 4.5) o.low.push('A ' + a);
    UI.deck = S.decks[0].id; location.hash = 'deck'; route(); const box = document.querySelector('.sec'); o.plate = css(box, 'border-image-source').startsWith('url'); hit('.vtabs .chip:nth-child(2)'); location.hash = 'setup'; route();
    hit('[data-act=lookKind][data-v=frame]'); o.back = [has('retro'), root.dataset.c]; location.hash = 'deck'; route(); const st = document.querySelector('button.stat'); o.stat = css(st, 'color') !== css(document.querySelector('.top h1'), 'color'); location.hash = 'setup'; route();
    o.others = ['T', 'plain', 'work'].map(k => { hit(`[data-act=lookKind][data-v="${k}"]`); return has('retro') || has('arcane') || has('drift') }); return o });
  assert.deepStrictEqual(r, { low: [], pics: [true, true, true, true, true], tex: 5, old: [true, true], still: false, arc: [true, false, true, true, true], plate: true, back: [true, 'G'], stat: true, others: [false, false, false] });
  assert.deepStrictEqual(errs, []); await close();
});

// fakes Scryfall and EDHREC for the Research tab: names, text and tags for a handful of cards, and one new set
const researchData = p => p.evaluate(() => { const C = window.RC = {}; const mk = (n, t, mc, cmc, o, ci, x = {}) => { C[n] = { name: n, type_line: t, mana_cost: mc, cmc, oracle_text: o, color_identity: ci, prices: { usd: String(x.p || 1) }, legalities: { commander: x.lg || 'legal' }, edhrec_rank: x.er || 500, tag: x.tag || '', set: x.set || 'old' } };
  mk('Lightning Bolt', 'Instant', '{R}', 1, 'Lightning Bolt deals 3 damage to any target.', ['R'], { er: 5, tag: 'removal' }); mk('Bolt Bend', 'Instant', '{3}{R}', 4, 'Change the target.', ['R'], { er: 90 }); mk('Counterspell', 'Instant', '{U}{U}', 2, 'Counter target spell.', ['U'], { er: 9, tag: 'counterspell' });
  mk('Swords to Plowshares', 'Instant', '{W}', 1, 'Exile target creature.', ['W'], { er: 2, tag: 'removal' }); mk('Balance of Bolts', 'Sorcery', '{R}', 1, 'x', ['R'], { lg: 'banned' }); mk('Krenko, Mob Boss', 'Legendary Creature — Goblin Warrior', '{2}{R}{R}', 4, 'Create tokens.', ['R'], { er: 40 });
  mk('Storm Student', 'Creature — Human Wizard', '{U}', 1, 'Magecraft', ['U'], { set: 'new', tag: 'spell' }); mk('White Knightling', 'Creature — Human Knight', '{W}', 1, 'First strike', ['W'], { set: 'new', tag: 'spell' }); mk('Plain Bear', 'Creature — Bear', '{1}{G}', 2, '', ['G'], { set: 'new' });
  window.RQ = []; window.sf = async (path, body) => { if (path === '/sets') return { data: [{ code: 'nxt', name: 'Next Set', set_type: 'expansion', released_at: '2999-01-01', card_count: 5 }, { code: 'new', name: 'New Set', set_type: 'expansion', released_at: '2026-01-01', card_count: 3 }, { code: 'nec', name: 'New Set Commander', set_type: 'commander', released_at: '2026-01-01', card_count: 3, parent_set_code: 'new' }, { code: 'tnew', name: 'Tokens', set_type: 'token', released_at: '2026-01-01', card_count: 3, parent_set_code: 'new' }] };
    if (body) return { data: body.identifiers.map(i => C[i.name]).filter(Boolean) }; if (path.startsWith('/cards/named')) return /bollt/.test(path) ? C['Lightning Bolt'] : {};
    const u = new URL('https://x' + path), q = u.searchParams.get('q'); RQ.push(q); let L = Object.values(C); const nm = [...q.matchAll(/name:"([^"]+)"/g)].map(m => m[1]), id = (q.match(/id<=(\w+)/) || [])[1], tx = (q.match(/fo:"([^"]+)"/) || [])[1], tg = (q.match(/otag:([\w-]+)/) || [])[1], ex = [...q.matchAll(/!"([^"]+)"/g)].map(m => m[1]);
    if (/magecraft/.test(q)) L = L.filter(c => c.tag === 'spell'); else if (tg) L = L.filter(c => c.tag === tg); if (/e:new/.test(q)) L = L.filter(c => c.set === 'new'); if (/e:nxt/.test(q)) L = []; if (ex.length) L = L.filter(c => ex.includes(c.name));
    L = L.filter(c => nm.every(w => c.name.toLowerCase().includes(w)) && (!tx || c.oracle_text.toLowerCase().includes(tx)) && (!id || c.color_identity.every(k => id.includes(k))) && (/t:instant/.test(q) && !/otag|magecraft/.test(q) ? /Instant/.test(c.type_line) : true)).sort((a, b) => a.edhrec_rank - b.edhrec_rank); return { data: L, total_cards: L.length, has_more: false } };
  edhFetch = async (slug, kind) => kind === 'cards' ? { container: { json_dict: { card: { num_decks: 500, potential_decks: 1000 }, cardlists: [{ tag: 'topcommanders', header: 'Top Commanders', cardviews: [{ name: 'Krenko, Mob Boss', num_decks: 300, potential_decks: 1000 }, { name: 'Bolt Lord', num_decks: 200, potential_decks: 250 }] }] } } }
    : { container: { json_dict: { cardlists: [{ header: 'Top Cards', cardviews: [{ name: 'Lightning Bolt', num_decks: 80, potential_decks: 100, synergy: .1 }, { name: 'Counterspell', num_decks: 40, potential_decks: 100, synergy: .2 }] }] } } };
  for (const k in EDH) delete EDH[k]; ['Lightning Bolt', 'Opt'].forEach(n => deck().cards.splice(deck().cards.findIndex(c => c.n === n), 1)); location.hash = 'research'; route() });

check('Research: card of the day, search, filters and adding cards to a deck, favorites, wants and the collection', async () => {
  const { p, errs, close } = await open(); await researchData(p); await p.waitForSelector('#rsDay .rsw .item');
  const r = await p.evaluate(async () => { const o = {}, w = ms => new Promise(r => setTimeout(r, ms)), q = s => document.querySelector(s), names = () => [...document.querySelectorAll('#fcRes .res .info')].map(e => e.dataset.n), hit = s => q(s).click(), pick = (id, v) => { const e = q(id); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })) }, d = deck();
    const type = async t => { const e = q('#fcQ'); e.value = t; e.dispatchEvent(new Event('input', { bubbles: true })); await w(460) };
    o.day = [S.cotd.day === rsToday(), q('#rsDay .rsw .num:last-child').textContent, new Set(Array.from({ length: 2100 }, (_, i) => rsSpot(20000 + i))).size, allCardNames().has(S.cotd.n)]; hit('[data-act=rsDayTog]'); o.off = !q('#rsDay'); hit('[data-act=rsDayTog]');
    // names only in the deck's colors, banned cards marked, typos and rules text found
    await type('bolt'); o.name = names(); o.ban = q('#fcRes .pill.warn').textContent; /* EDHREC's numbers join a moment later */ await w(400); o.pct = /80% of decks/.test(q('#fcRes .res').textContent); await type('bollt'); o.typo = [names()[0], /Closest/.test(q('#fcRes p').textContent)]; await type('counter target'); o.text = names();
    await type('bolt'); hit('#fcRes [data-act=fcAdd][data-n="Lightning Bolt"]'); const c = () => d.cards.find(x => x.n === 'Lightning Bolt'); o.add = [c().s, q('#fcRes [data-act=fcAdd][data-n="Lightning Bolt"]').textContent]; hit('#fcRes [data-act=fcAdd][data-n="Lightning Bolt"]'); o.rem = !c(); hit('[data-act=toastUndo]'); o.undo = !!c() && q('#fcRes [data-act=fcAdd][data-n="Lightning Bolt"]').textContent;
    pick('#fcSec', 'm'); hit('#fcRes [data-act=fcAdd][data-n="Bolt Bend"]'); o.maybe = d.cards.find(x => x.n === 'Bolt Bend').s;
    hit('#fcRes [data-act=fcFav][data-n="Bolt Bend"]'); o.fav = [isFav('Bolt Bend'), q('#fcRes [data-act=fcFav][data-n="Bolt Bend"]').getAttribute('aria-pressed')];
    pick('#fcToSel', 'want'); await w(30); hit('#fcRes [data-act=fcAdd][data-n="Bolt Bend"]'); o.want = TR().want['Bolt Bend']; pick('#fcToSel', 'coll'); await w(30); hit('#fcRes [data-act=fcAdd][data-n="Bolt Bend"]'); hit('#fcRes [data-act=fcAdd][data-n="Bolt Bend"]'); o.own = owned('Bolt Bend'); hit('[data-act=toastUndo]'); o.ownUndo = owned('Bolt Bend');
    pick('#fcLookSel', 'own'); await w(60); o.mine = names(); pick('#fcLookSel', 'fav'); await w(60); o.favs = names(); o.log = S.fcLog.length > 0;
    // the card pop-up adds to any deck, and warns about colors
    hit('[data-act=fcHome]'); pick('#fcToSel', 'd:' + d.id); await type('swords'); o.none = names(); hit('#fcRes [data-act=fcDk]'); await w(60); hit('#fcRes [data-act=fcCard]'); hit('#sheet [data-act=fcDk1]'); o.warn = /isn't in this deck's colors/.test(q('#toast').textContent) && inDeck(d, 'Swords to Plowshares'); closeSheet();
    hit('[data-act=fcHome]'); hit('#fcRes [data-act=fcRole][data-k=counter]'); await w(520); o.role = names(); pick('#fcLookSel', 'edh'); await w(80); o.edh = names(); A.fcClear(); await w(60); o.edhAll = names();
    A.fcFilters(); const n = RQ.length; hit('#sheet [data-act=fcMv][data-k="2"]'); await w(520); /* the cards added above are filed about a second later, so only that request may come in between */ o.mv = [names(), RQ.slice(n).every(x => /!"Swords to Plowshares"/.test(x)), q('#fcN').textContent]; closeSheet();
    // who plays a card
    await rsWhere('Lightning Bolt'); o.who = [...document.querySelectorAll('#sheet .item .name')].map(e => e.firstChild.textContent); hit('#sheet [data-act=rsBy][data-k=p]'); await w(20); o.share = q('#sheet .item .name').firstChild.textContent; closeSheet();
    await A.rsOpen({ dataset: { n: 'Krenko, Mob Boss' } }); hit('#sheet [data-act=fcLead]'); o.lead = UI.nd.cmd; closeSheet(); similarSheet('Lightning Bolt', 'tag'); await w(80); o.ctx = R.ctx.k; closeSheet(); return o });
  assert.deepStrictEqual(r, { day: [true, '30%', 2100, true], off: true, name: ['Lightning Bolt', 'Bolt Bend', 'Balance of Bolts'], ban: 'Banned', pct: true, typo: ['Lightning Bolt', true], text: ['Counterspell'], add: ['u', '✓'], rem: true, undo: '✓', maybe: 'm', fav: [true, 'true'], want: 1, own: 2, ownUndo: 1, mine: ['Bolt Bend'], favs: ['Bolt Bend'], log: true, none: [], warn: true, role: ['Counterspell'], edh: ['Counterspell'], edhAll: ['Lightning Bolt', 'Counterspell'], mv: [['Counterspell'], true, 'Show 1 card'], who: ['Krenko, Mob Boss', 'Bolt Lord'], share: 'Bolt Lord', lead: ['Krenko, Mob Boss'], ctx: 'fc' });
  assert.deepStrictEqual(errs, []); await close();
});

check('Research: a price limit keeps the prices of cards you have, and EDHREC off or offline still works', async () => {
  const { p, errs, close } = await open(); await researchData(p); await p.waitForSelector('#rsDay .rsw .item');
  const r = await p.evaluate(async () => { const o = {}, w = ms => new Promise(r => setTimeout(r, ms)); CARDS['Lightning Bolt'].p = 9; UI.fcF = { ...fcNew(), cap: 3, txt: 'lightning' }; UI.fc = null; route(); await w(80); o.p = [CARDS['Lightning Bolt'].p, UI.fc.cards[0].p];
    S.noEdh = true; A.fcHome(); o.noWho = !document.querySelector('[data-act=rsAsk][data-k=where]'); S.noEdh = false; sf = async () => { throw new Error('Could not reach Scryfall. Check your connection.') }; UI.fcF = { ...fcNew(), txt: 'bolt' }; UI.fc = null; route(); await w(60); o.err = !!document.querySelector('#fcRes [data-act=fcAgain]'); S.coll = { 'Lightning Bolt': 1 }; UI.fcF.look = 'own'; await fcRun(0); o.off = document.querySelectorAll('#fcRes .res').length; return o });
  assert.deepStrictEqual(r, { p: [9, 1], noWho: true, err: true, off: 1 }); assert.deepStrictEqual(errs, []); await close();
});

check('Research: Examine a set shows the cards that fit each deck, and why', async () => {
  const { p, errs, close } = await open(); await researchData(p); await p.waitForSelector('#rsDay .rsw .item');
  const r = await p.evaluate(async () => { const o = {}, d = deck(), hit = s => document.querySelector(s).click(), done = async () => { for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 30)); if (UI.rsx && !UI.rsx.busy) return } }; d.themes = [{ name: 'Spellslinger', q: SPELLQ, ok: 1 }];
    hit('[data-act=rsSet]'); await done(); o.set = [UI.rsx.set.n, UI.rsx.set.c]; o.sets = RSETS.map(x => [x.n, x.up]); const me = UI.rsx.out.find(x => x.id === d.id); o.fit = me.L.map(x => x.n); o.why = me.L[0].why.includes('Spellslinger'); o.shown = document.querySelectorAll('#rsOut .res').length;
    hit('#rsOut [data-act=rsPut]'); o.maybe = [d.cards.find(c => c.n === 'Storm Student').s, document.querySelector('#rsOut [data-act=rsPut]').textContent]; hit('#rsOut [data-act=rsPut]'); hit('[data-act=rsTo][data-k=d]'); hit('#rsOut [data-act=rsPut]'); o.deck = d.cards.find(c => c.n === 'Storm Student').s;
    hit('[data-act=rsWhole]'); await new Promise(r => setTimeout(r, 80)); o.whole = UI.fc.cards.map(c => c.n).sort(); o.back = !UI.rsx; return o });
  assert.deepStrictEqual(r, { set: ['New Set', ['new', 'nec']], sets: [['Next Set', true], ['New Set', false]], fit: ['Storm Student'], why: true, shown: 1, maybe: ['m', '✓'], deck: 'u', whole: ['Plain Bear', 'Storm Student', 'White Knightling'], back: true });
  assert.deepStrictEqual(errs, []); await close();
});

check('EDHREC answers are kept for a week, and cleared from Setup or when EDHREC is turned off', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = {}, real = window.fetch; delete S.noEdh; let n = 0, up = true, num = 1;
    window.fetch = async (u, o) => { if (!/json\.edhrec\.com/.test(String(u))) return real(u, o); n++; await new Promise(r => setTimeout(r, 20)); if (!up) throw new Error('down'); if (/none/.test(u)) return { ok: false, status: 403 }; return { ok: true, json: async () => ({ num, container: {} }) } };
    const get = async s => { const j = await edhFetch(s, 'cards'); return j && j.num }, url = 'https://json.edhrec.com/pages/cards/opt.json';
    const age = async days => { const c = await caches.open(EDHK); await c.put(url, new Response(JSON.stringify({ num: 1, container: {} }), { headers: { 'x-at': String(Date.now() - days * 864e5) } })) };
    out.same = [await Promise.all([get('opt'), get('opt')]), n]; num = 2; out.kept = [await get('opt'), n];
    await age(6.9); out.six = [await get('opt'), n]; await age(7.1); up = false; out.down = [await get('opt'), n]; up = true; out.old = [await get('opt'), n];
    out.none = [await get('none'), await get('none'), n];
    location.hash = 'setup'; route(); num = 3; const b = document.querySelector('[data-act=edhNew]'); b.click(); await new Promise(r => setTimeout(r, 100)); out.clear = [await get('opt'), n];
    const c = await caches.open(EDHK); for (let i = 0; i < 155; i++) await c.put(url + '?' + i, new Response('{}', { headers: { 'x-at': String(Date.now() - i * 1000) } })); await c.put(url + '?old', new Response('{}', { headers: { 'x-at': '5' } })); await edhTrim(c); out.trim = (await c.keys()).length;
    A.edhTog(); await new Promise(r => setTimeout(r, 100)); out.off = [await caches.has(EDHK), await get('opt'), !!document.querySelector('[data-act=edhNew]'), n]; A.edhTog(); window.fetch = real; return out;
  });
  assert.deepStrictEqual(r, { same: [[1, 1], 1], kept: [1, 1], six: [1, 1], down: [1, 2], old: [2, 3], none: [null, null, 5], clear: [3, 6], trim: 150, off: [false, null, false, 6] });
  assert.deepStrictEqual(errs, []); await close();
});

check('Similar cards, Commander ideas and Examine a set never ask EDHREC', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const out = { asked: 0, qs: [] }, w = ms => new Promise(r => setTimeout(r, ms)), real = window.fetch; delete S.noEdh;
    window.fetch = async (u, o) => { if (/edhrec\.com/.test(String(u))) out.asked++; return real(u, o) };
    const C = (name, type_line, ids, oracle_text, cmc = 3) => ({ name, type_line, color_identity: ids.split('').filter(Boolean), oracle_text, cmc, mana_cost: '{' + cmc + '}', prices: { usd: '1.00' }, legalities: { commander: 'legal' } });
    const L = { 'id>=3': [C('Tri Goblin', 'Legendary Creature — Goblin', 'BRG', 'Whenever another Goblin enters, create a 1/1 Goblin creature token.'), C('Tri Elf', 'Legendary Creature — Elf', 'WUG', 'Whenever you gain life, draw a card.')], 'id=2': [C('Duo Wizard', 'Legendary Creature — Human Wizard', 'UR', 'Whenever you cast an instant or sorcery spell, scry 1. (A Treasure token is an artifact.)')], 'id<=1': [C('Solo Goblin', 'Legendary Creature — Goblin', 'R', 'Whenever Solo Goblin attacks, create a creature token.')] };
    const goods = [...Array(40)].map((_, i) => C('Good ' + i, 'Creature — Goblin', 'R', 'Haste'));
    window.sf = async u => { const q = decodeURIComponent((/[?&]q=([^&]*)/.exec(u) || [])[1] || ''); out.qs.push(q); const k = Object.keys(L).find(k => q.endsWith('background ' + k)); if (k) return { data: L[k] }; if (/^!"/.test(q)) return { data: /Odd One/.test(q) ? [] : [{ name: 'x' }] }; return { data: goods } };
    out.pool = (await ciPool()).map(x => x.n); out.th = ['Tri Goblin', 'Tri Elf', 'Duo Wizard'].map(n => cmdThs(n).filter(t => t.w >= 1).map(t => t.name));
    goods.slice(0, 35).forEach(c => { slim(c); S.coll[c.name] = 1 }); const list = () => $('#ciList').innerText;
    for (const t of ['own', 'like', 'new', 'pop']) { ciShow(t); await w(250); out[t] = list() } ciOpen('Tri Goblin'); await w(50); out.open = $('#sheet').innerText; closeSheet();
    slim(C('Odd One', 'Enchantment', 'R', 'Whenever you cast a creature spell, you may untap it.')); UI.simMode = ''; similarSheet('Goblin Electromancer'); await w(150); out.sim = [UI.simMode, R.src, R.cards.length, [...document.querySelectorAll('.simw .chip')].map(b => b.textContent)];
    similarSheet('Odd One'); await w(150); out.odd = R.src; closeSheet();
    deck().themes = []; out.wants = (await rsWants(deck())).filter(x => x.w > 1).map(x => x.l); window.fetch = real; return out;
  });
  assert.strictEqual(r.asked, 0, 'nothing goes to EDHREC'); assert.deepStrictEqual(r.pool, ['Tri Goblin', 'Tri Elf', 'Duo Wizard', 'Solo Goblin'], 'three colors first, all kinds mixed');
  assert.deepStrictEqual(r.th, [['Goblin Kindred', 'Tokens'], ['Lifegain'], ['Spellslinger']], 'themes read from the text, without reminder text');
  assert.ok(/Tri Goblin[\s\S]*You own 35 of the 40 most played Goblin Kindred and Tokens cards/.test(r.own), r.own); assert.ok(/Duo Wizard[\s\S]*Like Muad'Dib: Spellslinger/.test(r.like), r.like); assert.ok(/Tri Goblin/.test(r.new) && /Tri Elf/.test(r.pop)); assert.ok(/You own 35 of the 40/.test(r.open), r.open);
  assert.deepStrictEqual(r.sim, ['tag', 'sim', 40, ['Same job', 'Same wording', 'Same kind']]); assert.strictEqual(r.odd, 'find', 'a card without a clear job opens the finder'); assert.ok(r.wants.includes('Spellslinger'), r.wants.join());
  assert.deepStrictEqual(errs, []); await close();
});

check('Research: Explore themes and Random card', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const o = { qs: [], asked: 0 }, w = ms => new Promise(r => setTimeout(r, ms)), real = window.fetch; S.cotdNo = true; window.fetch = async (u, x) => { if (/edhrec\.com/.test(String(u))) o.asked++; return real(u, x) };
    const C = (name, ids, type_line = 'Creature — Goblin', oracle_text = 'x') => ({ name, type_line, color_identity: ids.split('').filter(Boolean), oracle_text, cmc: 2, mana_cost: '{2}', prices: { usd: '1.00' }, legalities: { commander: 'legal' } });
    const cards = [...Array(15)].map((_, i) => C('Key ' + i, 'R')), cmds = [C('One Lord', 'R', 'Legendary Creature — Goblin', 'Create a 1/1 creature token.'), C('Three Lord', 'BRG', 'Legendary Creature — Goblin')]; let k = 0, fail = false;
    window.sf = async u => { const q = decodeURIComponent((/[?&]q=([^&]*)/.exec(u) || [])[1] || ''); o.qs.push(q); if (fail) throw new Error('Could not reach Scryfall.'); if (u.startsWith('/cards/random')) return C(/^is:commander/.test(q) ? 'Rand Cmd' : 'Rand ' + (++k), 'R'); if (/zzz/.test(q)) return { data: [] }; const data = /^is:commander/.test(q) ? cmds : cards; return { data, total_cards: data.length } };
    // every theme in the list has searches short enough for Scryfall
    o.bad = TXG.flatMap(g => g[1]).filter(([n, d]) => { const t = txGet(n); return !t || t.n !== n || !t.q || !d || [t.q, t.k, t.c].some(q => q && (q.length > 800 || q === 1)) }).map(x => x[0]);
    o.elf = [txKin('Elf').k, txGet('Dragon Kindred').q, txGet('infect').n, txGet('Goblins', 't:goblin').n];
    location.hash = 'research'; route(); const hit = s => document.querySelector(s).click(), h1 = () => document.querySelector('h1').textContent, tx = s => document.querySelector(s).innerText;
    hit('[data-act=rsTh]'); await w(30); o.list = [h1(), document.querySelectorAll('.rsth button').length]; hit('[data-act=thOpen][data-n=Tokens]'); await w(80);
    o.page = [h1(), [...document.querySelectorAll('#thOut .ciitem .name')].map(x => x.textContent), document.querySelectorAll('#thOut .rsr').length]; hit('[data-act=thMore][data-k=cd]'); o.more = document.querySelectorAll('#thOut .rsr').length;
    hit('[data-act=thCol][data-k=R]'); await w(60); o.col = o.qs.slice(-2).every(q => /id<=R/.test(q));
    hit('#thOut [data-act=fcAdd][data-n="Key 0"]'); await w(60); o.add = [deck().cards.some(c => c.n === 'Key 0'), tx('#thOut [data-act=fcAdd][data-n="Key 0"]')];
    hit('#thOut [data-act=thDeck]'); o.th = [deck().themes.map(t => t.name), /Already a Plan theme/.test(tx('#thOut'))]; hit('#thOut [data-act=thDeck]'); o.off = deck().themes.length;
    hit('[data-act=rsRnd]'); await w(40); o.rth = [UI.rnd.k, o.qs.at(-1).includes('creature token') && /id<=R/.test(o.qs.at(-1))]; closeSheet();
    hit('[data-act=thAll]'); await w(80); o.all = [document.querySelector('#fcBar .chip.on[data-act=fcOff]').textContent, o.qs.at(-1).includes('creature token')]; hit('#fcHome'); await w(40); o.back = h1(); hit('[data-act=thBack]'); await w(20);
    document.querySelector('#thQ').value = 'zzz'; hit('[data-act=thGo]'); await w(80); o.none = [h1(), tx('#toast')]; fail = true; hit('[data-act=thOpen][data-n=Storm]'); await w(40); o.err = tx('#thOut'); fail = false; hit('[data-act=thAgain]'); await w(60); o.again = document.querySelectorAll('#thOut .rsr').length;
    A.fcHome(); hit('[data-act=rsRnd]'); await w(40); const a = sheet.last; hit('#sheet .pri[data-act=rsRndGo]'); await w(40); const b = sheet.last; hit('#sheet [data-act=rsRndPrev]'); o.rnd = [a !== b, sheet.last === a, !document.querySelector('#sheet [data-act=rsRndPrev]')];
    hit('#sheet [data-act=rsRndGo][data-k=cmd]'); await w(40); o.cmd = sheet.last; S.coll = { 'Lotus Cobra': 1, Island: 9 }; fcCard(UI.rnd.n); hit('#sheet [data-act=rsRndGo][data-k=own]'); await w(40); o.own = sheet.last; A.fcCard({ dataset: { n: 'Lotus Cobra' } }); o.plain = !document.querySelector('#sheet [data-act=rsRndGo]');
    closeSheet(); window.fetch = real; return o });
  assert.deepStrictEqual(r.bad, []); assert.deepStrictEqual(r.elf, ['o:/\\b(elf|elves)\\b/', 't:dragon', 'Poison', 'Goblin Kindred']); assert.deepStrictEqual([r.list[0], r.list[1] >= 40], ['Explore themes', true]);
  assert.deepStrictEqual(r.page, ['Tokens', ['Three Lord', 'One Lord'], 10]); assert.strictEqual(r.more, 15); assert.ok(r.col, 'colors limit both searches'); assert.deepStrictEqual(r.add, [true, '✓']); assert.deepStrictEqual(r.th, [['Tokens'], true]); assert.strictEqual(r.off, 0);
  assert.deepStrictEqual(r.rth, ['th', true]); assert.deepStrictEqual(r.all, ['Tokens ✕', true]); assert.strictEqual(r.back, 'Tokens', 'back returns to the theme'); assert.ok(r.none[0] === 'Explore themes' && /Nothing found/.test(r.none[1])); assert.ok(/Try again/.test(r.err)); assert.strictEqual(r.again, 10);
  assert.deepStrictEqual(r.rnd, [true, true, true]); assert.strictEqual(r.cmd, 'Rand Cmd'); assert.strictEqual(r.own, 'Lotus Cobra'); assert.ok(r.plain, 'a card opened normally has no random buttons'); assert.strictEqual(r.asked, 0); assert.deepStrictEqual(errs, []); await close();
});

check('Build a deck from a card, a theme or a random commander', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const o = { qs: [], asked: 0 }, w = ms => new Promise(r => setTimeout(r, ms)), real = window.fetch; window.fetch = async (u, x) => { if (/edhrec\.com/.test(String(u))) o.asked++; return real(u, x) }; S.noEdh = true;
    const C = (name, ids, type_line, oracle_text = '', mana_cost = '{2}') => ({ name, type_line, color_identity: ids.split('').filter(Boolean), oracle_text, cmc: 2, mana_cost, prices: { usd: '1.00' }, legalities: { commander: 'legal' } });
    const K = [C('Season', 'G', 'Enchantment', 'If an effect would create one or more tokens under your control, it creates twice that many instead.\nIf an effect would put one or more counters on a permanent you control, it puts twice that many instead.'), C('Tithe', 'W', 'Enchantment', 'Whenever an opponent draws a card, that player may pay {2}. If the player doesn\'t, you create a Treasure token.'), C('Smash', 'R', 'Instant', 'Destroy target artifact.'), C('Artist', 'B', 'Creature — Vampire', 'Whenever Artist or another creature dies, target player loses 1 life and you gain 1 life.'), C('Boots', '', 'Artifact — Equipment', 'Equipped creature gets +2/+0.\nEquip {1}'), C('Chief', 'R', 'Creature — Goblin', 'Other Goblin creatures you control get +1/+1.'), C('Dork', 'G', 'Creature — Bird', '{T}: Add {G}.'), C('Red Thing', 'R', 'Sorcery', 'Draw a card.')];
    K.forEach(slim); o.ths = Object.fromEntries(K.map(c => [c.name, (cardThs(c.name)[0] || { t: { n: '' } }).t.n])); o.tithe = cardThs('Tithe').some(x => x.t.n === 'Tokens');
    const cmds = [C('Plain Lord', 'WG', 'Legendary Creature — Elf', 'Create a 1/1 creature token.'), C('Both Lord', 'UG', 'Legendary Creature — Elf', 'Create a 1/1 creature token. Put a +1/+1 counter on it.'), C('Big Lord', 'WUG', 'Legendary Creature — Elf', 'Create a 1/1 creature token.')]; let fail = false;
    window.sf = async u => { const q = decodeURIComponent((/[?&]q=([^&]*)/.exec(u) || [])[1] || ''); o.qs.push(q); if (fail) throw new Error('Could not reach Scryfall.'); if (u.startsWith('/cards/random')) return C('Rand Lord', 'R', 'Legendary Creature — Goblin', 'x'); const data = /is:commander/.test(q) ? cmds : /^season/i.test(q) ? [K[0]] : []; return { data, total_cards: data.length } };
    const hit = s => document.querySelector(s).click(), tx = s => (document.querySelector(s) || { innerText: '' }).innerText, names = () => [...document.querySelectorAll('#bldOut .ciitem .name')].map(x => x.textContent), n0 = S.decks.length;
    // from a card, keeping what was typed in New deck
    A.newDeck(); document.querySelector('#dName').value = 'My build'; hit('[data-act=ndBr][data-v="3"]'); hit('[data-act=ndFrom][data-k=card]'); const i = document.querySelector('#ndCdQ'); i.value = 'season'; i.dispatchEvent(new Event('input')); await w(450); hit('[data-act=ndCard]'); await w(60);
    o.build = [sheet.last, names(), tx('#sheet .chip.on[data-act=bldT]')]; o.q = o.qs.at(-1); hit('[data-act=bldCol][data-k=U]'); await w(40); o.col = o.qs.at(-1); hit('[data-act=bldT][data-i="-1"]'); await w(40); o.any = o.qs.at(-1); hit('[data-act=bldT][data-i="0"]'); await w(40);
    hit('#bldOut [data-n="Both Lord"]'); o.pick = sheet.last; hit('[data-act=bldShow]'); await w(40); o.again = sheet.last; hit('#bldOut [data-n="Both Lord"]'); hit('#sheet .pri[data-act=bldStart]'); o.nd = [document.querySelector('#dName').value, tx('#sheet')]; hit('#sheet .pri[data-act=createDeck]'); const d = deck();
    o.deck = [S.decks.length - n0, d.name, d.cmd, d.themes.map(t => t.name), d.bracket, d.cards.map(c => [c.n, c.s === planSec(d).id])]; o.sheet = sheet.last; closeSheet();
    // off color goes to the Maybeboard, and both can be taken off again
    ndFill(null, 'Both Lord', ['Red Thing', 'Season'], [txGet('Tokens'), txGet('Mill')]); o.warn = tx('#sheet'); hit('[data-act=ndStDel][data-n=Season]'); hit('[data-act=ndThDel][data-n=Mill]'); hit('#sheet .pri[data-act=createDeck]'); o.off = [deck().cards.map(c => [c.n, c.s]), deck().themes.map(t => t.name)]; closeSheet();
    // from a theme, then no commander
    A.newDeck(); hit('[data-act=ndFrom][data-k=th]'); hit('[data-act=ndTh][data-n=Landfall]'); await w(40); o.theme = [sheet.last, names().length]; hit('[data-act=bldBack]'); hit('[data-act=ndBack]'); o.back = sheet.last; hit('[data-act=ndFrom][data-k=rnd]'); await w(60); o.rnd = sheet.last; hit('[data-act=fcLead]'); o.rndNd = [sheet.last, UI.nd.cmd]; closeSheet();
    A.newDeck(); hit('[data-act=ndFrom][data-k=idea]'); await w(40); hit('[data-act=ndBack]'); o.idea = sheet.last; closeSheet(); A.ciShow(); o.noBack = !document.querySelector('#sheet [data-act=ndBack]'); closeSheet();
    // the button on every card pop-up, and the way back
    location.hash = 'research'; route(); o.btn = {}; fcCard('Season'); hit('#sheet [data-act=bldCard]'); await w(30); hit('[data-act=bldBack]'); o.btn.fc = sheet.last; S.coll.Season = 1; A.collCard({ dataset: { n: 'Season' } }); hit('#sheet [data-act=bldCard]'); await w(30); hit('[data-act=bldBack]'); o.btn.coll = !!document.querySelector('#cLoc'); closeSheet(); UI.deck = S.decks.find(x => x.name === 'My build').id; location.hash = 'deck'; route(); cardSheet('Season'); hit('#sheet [data-act=bldCard]'); await w(30); hit('[data-act=bldBack]'); o.btn.deck = !!document.querySelector('#sheet [data-act=rmCard]'); closeSheet();
    peek('Season'); hit('#peek [data-act=bldCard]'); o.btn.peek = document.querySelector('#peek').hidden && sheet.last; closeSheet(); Object.keys(BLD).forEach(k => delete BLD[k]); fail = true; A.bldCard({ dataset: { n: 'Season' } }); await w(30); o.err = tx('#bldOut'); fail = false; hit('[data-act=bldAgain]'); await w(30); o.ok = names().length; closeSheet();
    window.fetch = real; return o });
  assert.deepStrictEqual(r.ths, { Season: 'Tokens', Tithe: 'Treasure', Smash: 'Spellslinger', Artist: 'Aristocrats', Boots: 'Voltron', Chief: 'Goblin Kindred', Dork: '', 'Red Thing': 'Draw Payoffs' }); assert.strictEqual(r.tithe, false);
  assert.deepStrictEqual(r.build, ['Build around Season', ['Both Lord', 'Big Lord', 'Plain Lord'], 'Tokens']); assert.ok(/id>=G/.test(r.q) && !/id<=/.test(r.q)); assert.ok(/id>=G id<=UG/.test(r.col), r.col); assert.ok(!/token/.test(r.any)); assert.deepStrictEqual([r.pick, r.again], ['Both Lord', 'Build around Season']);
  assert.ok(r.nd[0] === 'My build' && /Season ✕/.test(r.nd[1]) && /Tokens theme ✕/.test(r.nd[1])); assert.deepStrictEqual(r.deck, [1, 'My build', ['Both Lord'], ['Tokens'], 3, [['Season', true]]]); assert.ok(/themes/i.test(r.sheet));
  assert.ok(/Red Thing isn't in this commander's colors/.test(r.warn)); assert.deepStrictEqual(r.off, [[['Red Thing', 'm']], ['Tokens']]); assert.deepStrictEqual(r.theme, ['Landfall deck', 3]); assert.deepStrictEqual([r.back, r.rnd, r.rndNd, r.idea, r.noBack], ['New deck', 'Rand Lord', ['New deck', ['Rand Lord']], 'New deck', true]);
  // sideways, nothing in a card's pop-up covers what's below it
  await p.setViewportSize({ width: 844, height: 390 }); await p.waitForTimeout(300);
  const over = await p.evaluate(() => { CARDS.Season.img = 'icon-512.png'; location.hash = 'research'; route(); fcCard('Season'); const b = document.querySelector('#sheet .body'), k = [...b.children].filter(e => !e.matches('.cardwrap')).map(e => e.getBoundingClientRect()); return [getComputedStyle(b).display, k.filter((x, i) => i && x.top < k[i - 1].bottom - 1).length] });
  assert.deepStrictEqual(over, ['grid', 0]);
  assert.deepStrictEqual(r.btn, { fc: 'Season', coll: true, deck: true, peek: 'Build around Season' }); assert.ok(/Try again/.test(r.err)); assert.strictEqual(r.ok, 3); assert.strictEqual(r.asked, 0); assert.deepStrictEqual(errs, []); await close();
});

check('Deck tester: nothing covers the mulligan setup and opening hand screens', async () => {
  for (const [look, width, height, desk] of [['R', 402, 874], ['plain', 320, 568], ['T', 844, 390], ['A', 1280, 800, true]]) {
    const { p, errs, close } = await open({ look, desk }); await p.setViewportSize({ width, height }); await p.waitForTimeout(150);
    const r = await p.evaluate(async () => {
      const d = deck(), o = {}; delete d.keep; for (let i = 0; i < 30; i++) { const name = 'C' + i; slim({ name, type_line: 'Creature — Cat', color_identity: [], oracle_text: '', cmc: 3, mana_cost: '{3}', prices: {}, legalities: { commander: 'legal' } }); addCard(d, name, 'u') } location.hash = 'deck'; route();
      A.test({ dataset: {} }); const top = () => { const bad = []; for (let y = 8; y < innerHeight; y += 12) for (let x = 8; x < innerWidth; x += 14) { const e = document.elementFromPoint(x, y); if (!e || !e.closest('.topen')) bad.push(x + ',' + y + ' ' + (e && e.className)) } return bad.slice(0, 3) };
      const lbl = () => (document.querySelector('.topen') || { getAttribute: () => '' }).getAttribute('aria-label'); await new Promise(r => setTimeout(r, 100)); o.setup = [lbl(), top()]; document.querySelector('[data-act=kwSkip]').click(); await new Promise(r => setTimeout(r, 100)); o.open = [lbl(), top()]; o.hand = document.querySelectorAll('.thand .tc').length; return o });
    assert.ok(r.hand >= 7); assert.deepStrictEqual([look, r.setup, r.open], [look, ['Mulligan setup', []], ['Opening hand', []]]); assert.deepStrictEqual(errs, []); await close();
  }
});

check('lists that add to a deck say where a card already is, and a Maybeboard card goes into the deck', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(() => { const d = deck(), o = {}, q = s => document.querySelector(s), sec = d.sections.find(s => /draw|advantage/i.test(s.name)); S.autoShare = false; window.runPlace = () => {};
    const mk = n => CARDS[n] = { n, t: 'Creature', o: '', ci: [], mc: '{2}', cmc: 2, img: '', p: 1 }; ['Maybe One', 'Maybe Two', 'In Draw', 'Not Here'].forEach(mk);
    d.cards.push({ n: 'Maybe One', s: 'm', q: 1, pm: sec.id, px: [] }, { n: 'Maybe Two', s: 'm', q: 1 }, { n: 'In Draw', s: sec.id, q: 1 });
    const list = (sid, pics) => { S.resPics = pics; sheet('Similar', '<div id="res"></div>'); R = { ctx: { k: 'deck', sid }, cards: ['Maybe One', 'Maybe Two', 'In Draw', 'Not Here'].map(card), fill: true, started: true }; drawRes(); };
    const box = n => q('#res [data-act=pick][data-n="' + n + '"]').closest('.rtile,.res'), see = n => [box(n).querySelector('[data-act=pick]').textContent, (box(n).querySelector('.plc') || {}).textContent || ''];
    const at = n => d.cards.filter(c => c.n === n).map(c => c.s).join(), tap = n => q('#res [data-act=pick][data-n="' + n + '"]').click();
    for (const pics of [true, false]) { list('u', pics); o['u' + pics] = ['Maybe One', 'Maybe Two', 'In Draw', 'Not Here'].map(see); }
    // back to the section it came from, or Unsorted, and Undo puts it back
    tap('Maybe One'); tap('Maybe Two'); o.moved = [at('Maybe One') === sec.id, at('Maybe Two'), see('Maybe Two')]; q('[data-act=toastUndo]').click(); o.undo = [at('Maybe Two'), see('Maybe Two')];
    list(d.sections[0].id, true); tap('Maybe Two'); o.into = at('Maybe Two') === d.sections[0].id; q('[data-act=toastUndo]').click();
    list('m', true); o.m = see('Maybe Two'); tap('Maybe Two'); o.gone = at('Maybe Two'); q('[data-act=toastUndo]').click(); o.back = at('Maybe Two'); closeSheet();
    // the At work look has no pictures, so it always shows the list
    const look = S.look; S.look = 'work'; list('u', true); o.work = !q('#res .rgrid') && !!q('#res .res'); S.look = look; closeSheet();
    // Research: the + follows where it adds to, and the pop-up offers both
    S.fcTo = { k: 'deck', id: d.id, sid: 'u' }; o.fc = [fcMark('Maybe Two').l, fcMark('In Draw').l, /In Maybeboard/.test(fcBtns('Maybe Two'))]; S.fcTo.sid = 'm'; o.fcm = fcMark('Maybe Two').l;
    S.rsTo = 'd'; o.rs = [/>\+</.test(rsBtn(d, 'Maybe Two')), /In Maybeboard/.test(rsBtn(d, 'Maybe Two'))]; S.rsTo = 'm'; o.rsm = />✓</.test(rsBtn(d, 'Maybe Two'));
    location.hash = 'research'; route(); fcCard('Maybe Two'); q('#sheet [data-act=fcDk1][data-in]').click(); o.pop = at('Maybe Two') !== 'm' && !!at('Maybe Two'); q('[data-act=toastUndo]').click(); fcCard('Maybe Two'); q('#sheet [data-act=fcDk1][data-rm]').click(); o.rm = at('Maybe Two'); return Object.assign(o, { sec: 'In ' + sec.name }) });
  const first = [['+', 'In Maybeboard'], ['+', 'In Maybeboard'], ['✓', r.sec], ['+', '']];
  assert.deepStrictEqual(r, { utrue: first, ufalse: first, moved: [true, 'u', ['✓', 'In Unsorted']], undo: ['m', ['+', 'In Maybeboard']], into: true, m: ['✓', 'In Maybeboard'], gone: '', back: 'm', work: true, fc: ['+', '✓', true], fcm: '✓', rs: [true, true], rsm: true, pop: true, rm: '', sec: r.sec });
  assert.deepStrictEqual(errs, []); await close();
});

check('discarding: lands thrown for damage, connive, one choice a turn and cards put away', async () => {
  const { p, errs, close } = await open({ look: 'plain' }); await testerCards(p);
  const r = await p.evaluate(async () => {
    const o = {}, w = ms => new Promise(res => setTimeout(res, ms)), mk = (n, t, mc, tx, pt, back) => { const f = [{ n, mc, t, o: tx, pt: pt || '' }, ...(back ? [back] : [])]; CARDS[n] = { n, t: back ? t + ' // ' + back.t : t, mc, o: f.map(x => x.o).join('\n'), pm: [], ci: [], lg: 'legal', img: '', cmc: 1, fx: f }; return n };
    mk('Hill', 'Basic Land — Mountain', '', '({T}: Add {R}.)'); CARDS.Hill.pm = ['R'];
    // Simulate: damage to each opponent by turn, with this as the commander of a deck of only lands
    const run = n => { const d = { id: 'zz' + n, name: n, cmd: [n], sections: [{ id: 'x', name: 'X' }], cards: [{ n: 'Hill', q: 99, s: 'x' }], bracket: 3 }; return dmgSim(d, 8).med.slice(1, 9).map(x => Math.round(x)).join() };
    o.assault = run(mk('Land Thrower', 'Legendary Enchantment', '{R}', 'Discard a land card: Land Thrower deals 2 damage to any target.'));
    o.vortex = run(mk('Paid Thrower', 'Legendary Enchantment', '{R}', '{R}, Discard a land card: Paid Thrower deals 2 damage to any target.'));
    o.pay = run(mk('Payoff', 'Legendary Enchantment', '{R}', 'Whenever you discard a card, Payoff deals 1 damage to each opponent.\nAt the beginning of your upkeep, discard a card.'));
    o.loot = run(mk('Looter', 'Legendary Artifact', '{R}', 'Whenever you discard a card, each opponent loses 1 life.\n{1}, {T}: Draw a card, then discard a card.'));
    // two discards a turn use two different choices, so it's 3 damage and not 6
    o.mon = run(mk('Marker', 'Legendary Enchantment', '{R}', "At the beginning of your upkeep, discard two cards.\nWhenever you discard a card, choose one that hasn't been chosen this turn —\n• Draw a card.\n• Create a Treasure token.\n• Each opponent loses 3 life."));
    // nothing was discarded, so there is nothing to change into a token
    o.conv = run(mk('Changer', 'Legendary Artifact', '{R}', "Whenever you discard a card, you may exile that card from your graveyard.\n{T}: Put a card exiled with this artifact into its owner's graveyard. If it's a land card, create a Treasure token. If it's a nonland card, create a 2/2 black Rogue creature token."));
    o.con = run(mk('Schemer', 'Legendary Creature — Human', '{R}', 'At the beginning of combat on your turn, target creature you control connives.\nWhenever you discard a card, each opponent loses 1 life.', '1/1'));
    o.siege = run(mk('Invade Hill', 'Battle — Siege', '{R}', 'When this Siege enters, create two 3/3 red Ogre creature tokens.', '', { n: 'Hill Fire', mc: '', t: 'Enchantment', o: 'At the beginning of your upkeep, Hill Fire deals 4 damage to each opponent.', pt: '' }));
    o.miss = ['Land Thrower', 'Paid Thrower', 'Payoff', 'Looter', 'Marker', 'Changer', 'Schemer', 'Invade Hill'].flatMap(n => dmgCard(n).miss);
    // quick games: cards that stop life gain or turn it around
    { const seat = n => ({ bf: n ? [{ n, y: dmgCard(n) }] : [], anti: !!n }), heal = n => { const t = podNew(2, 20); t.sit(0, seat('')); t.sit(1, seat(n)); t.start(() => .5, 0); t.heal(0, 5); return t.life.join() };
      o.heal = [heal(''), heal(mk('No Gain', 'Enchantment', '{B}', "Players can't gain life.")), heal(mk('Bad Tea', 'Enchantment', '{B}', 'If an opponent would gain life, that player loses that much life instead.'))] }
    // the tester
    S.tPay = false; const clr = () => { wipe(); T.ex = []; T.q = []; TGC = null; T.lib = []; for (let i = 0; i < 20; i++) put('Hill', 'lib') }, act = (c, re) => { const a = tAbils(c).find(x => re.test(x.txt)); tRun(c, a.steps, { cost: a.cost }) }, names = z => T[z].map(x => x.n || x.token.n || 'token').join();
    mk('Rock', 'Artifact', '{1}', ''); mk('Hand Swap', 'Battle — Siege', '{R}', 'When Hand Swap enters, exile all cards from your hand, then draw that many cards. Until the end of your next turn, you may play cards exiled this way.');
    clr(); let c = put('Hand Swap', 'bf'); put('Rock', 'hand'); put('Rock', 'hand'); act(c, /exile all/); o.swap = [names('hand'), names('ex'), T.ex.map(x => x.until - T.turn).join()];
    o.change = ['Hill', 'Rock'].map(n => { clr(); const b = put('Changer', 'bf'), x = put(n, 'ex', { xby: b.id }); put('Rock', 'ex'); act(b, /^Put a card exiled/); const l = tChoices(TRUN.steps[0]).length; tTake([x.id]); return [l, names('gy'), T.bf.length].join() });
    mk('Sack', 'Artifact', '{1}', "{2}, {T}, Sacrifice this artifact: Return all cards exiled with this artifact to their owner's hand."); clr(); c = put('Sack', 'bf'); put('Hill', 'ex', { xby: c.id }); put('Rock', 'ex'); act(c, /^Return all/); o.sack = [names('hand'), names('ex')];
    mk('Reform', 'Enchantment', '{R}', 'Each land card in your hand has cycling {R}.\nCycling {2}'); clr(); c = put('Reform', 'bf'); const h = put('Hill', 'hand'); o.cyc = [tAbils(h).filter(a => a.cyc).map(a => a.cost.mana.join() + a.txt).join(), tAbils(c).filter(a => a.cyc).map(a => a.txt).join()]; tMove(c.id, 'gy'); TGC = null; o.cyc.push(tAbils(h).filter(a => a.cyc).length);
    mk('Boss', 'Creature — Villain', '{B}', 'At the beginning of combat on your turn, target Villain you control gains menace until end of turn. It connives.', '2/2'); clr(); c = put('Boss', 'bf'); const k = put('Rock', 'hand'); act(c, /connives/); while (TRUN) { const s = TRUN.steps[0]; tTake([s.from === 'hand' ? k.id : c.id]) } o.boss = [ctrOf(c)['+1/+1'], names('gy')];
    clr(); c = put('Marker', 'bf'); o.free = []; for (let i = 0; i < 4; i++) { act(c, /choose one/); if (TRUN) { o.free.push([...document.querySelectorAll('#sheet [data-act=tMode]')].filter(b => !b.disabled).length); A.tMode({ dataset: { i } }) } else o.free.push(0) }
    mk('Grinder', 'Artifact', '{R}', 'At the beginning of your end step, put a bore counter on Grinder. Then if there are three or more bore counters on it, remove those counters and transform it.', '', { n: 'Pit', mc: '', t: 'Land', o: '{T}: Add {R}.', pt: '' }); CARDS.Grinder.img2 = 'x'; clr(); c = put('Grinder', 'bf'); c.cs = { Bore: 1 }; o.grind = [0, 0].map(() => { act(c, /bore/); return [!!c.flip, c.cs.Bore || 0].join() });
    mk('Shade', 'Enchantment', '{R}', 'Whenever you play a land or cast a spell from anywhere other than your hand, Shade deals 1 damage to each opponent.'); clr(); put('Shade', 'bf'); const a1 = put('Hill', 'hand'), a2 = put('Hill', 'ex', { until: T.turn }); tMove(a1.id, 'bf'); o.shade = [tFlush().length]; tMove(a2.id, 'bf'); o.shade.push(tFlush().length);
    return o;
  });
  assert.strictEqual(r.assault, '3,3,3,4,4,4,5,5'); assert.strictEqual(r.vortex, '0,3,3,4,4,4,5,5'); assert.strictEqual(r.pay, '0,1,2,3,4,5,6,7'); assert.strictEqual(r.loot, '0,1,2,3,4,5,6,7'); assert.strictEqual(r.mon, '0,3,6,9,12,15,18,21'); assert.strictEqual(r.conv, '0,0,0,0,0,0,0,0'); assert.strictEqual(r.con, '1,2,4,5,6,8,9,10'); assert.strictEqual(r.siege, '0,0,6,12,18,24,29,33');
  assert.deepStrictEqual(r.miss, []); assert.deepStrictEqual(r.heal, ['45,40', '40,40', '35,40']); assert.deepStrictEqual(r.swap, ['Hill,Hill', 'Rock,Rock', '1,1']); assert.deepStrictEqual(r.change, ['1,Hill,2', '1,Rock,2']); assert.deepStrictEqual(r.sack, ['Hill', 'Rock']); assert.deepStrictEqual(r.cyc, ['RDraw a card.', 'Draw a card.', 0]);
  assert.deepStrictEqual(r.boss, [1, 'Rock']); assert.deepStrictEqual(r.free, [3, 2, 1, 0]); assert.deepStrictEqual(r.grind, ['false,2', 'true,0']); assert.deepStrictEqual(r.shade, [0, 1]);
  assert.deepStrictEqual(errs, []); await close();
});

check('no characters that iPhones turn into emoji', async () => {
  const s = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8'), bad = s.match(/[\u{1F000}-\u{1FFFF}]|[↔↕↖↗↘↙↩↪⌚⌛⏩-⏺▶◀☀-☃☎☑☔☕♠♣♥♦♻⚔⚙⚠⚡✂✅✈✉✏✔✖✨❄❌❤➕➖➡⬅⬆⬇⭐](?!\uFE0E)/gu) || [];
  assert.deepStrictEqual([...new Set(bad)], [], 'use a line icon (ico) instead');
});

check('Same wording finds every card type, and never the card itself', async () => {
  const { p, errs, close } = await open();
  const r = await p.evaluate(async () => {
    const o = { qs: [] }, w = ms => new Promise(r => setTimeout(r, ms)); const C = (name, type_line, oracle_text) => ({ name, type_line, color_identity: ['R'], oracle_text, cmc: 2, mana_cost: '{2}', prices: {}, legalities: { commander: 'legal' } });
    const L = [C('Peak Terror', 'Creature — Dragon', 'Whenever another creature you control enters, Peak Terror deals damage equal to that creature\'s power to any target.'), C('Surge', 'Enchantment', 'Whenever a creature you control enters, it deals damage equal to its power to any target.'), C('Friend', 'Creature — Elf', 'Whenever Friend or another creature you control enters, you gain 1 life.'), C('Many', 'Creature — Elf', 'Whenever one or more other creatures you control enter, draw a card.'), C('Foe', 'Enchantment', 'Whenever a creature an opponent controls enters, draw a card.'), C('Die', 'Artifact', 'Whenever a creature you control dies, draw a card.')];
    L.forEach(slim); window.sf = async u => { o.qs.push(decodeURIComponent(u)); return { data: L, total_cards: L.length } };
    const hits = n => { const F = { mode: 'word', ph: fPhr(n).map((x, i) => ({ ...x, on: !i })), ty: '', txt: '' }; const re = new RegExp(/^o:\/(.*)\/$/.exec(fQuery(F))[1], 'i'); return L.filter(c => re.test(c.oracle_text.replaceAll(c.name, '~'))).map(c => c.name) };
    o.peak = hits('Peak Terror'); o.surge = hits('Surge'); { const F = { mode: 'word', ph: fPhr('Peak Terror').map(x => ({ ...x, on: true })), ty: '', txt: '' }; const re = new RegExp(/^o:\/(.*)\/$/.exec(fQuery(F))[1], 'i'); o.both = L.filter(c => re.test(c.oracle_text.replaceAll(c.name, '~'))).map(c => c.name) }
    location.hash = 'deck'; route(); similarSheet('Peak Terror', 'word'); await w(80); o.list = R.cards.map(c => c.n || c); const b = document.querySelector('#sheet [data-act=fTy][data-k=enchantment]'); o.vis = b.getBoundingClientRect().height > 20; b.click(); await w(400); o.ty = o.qs.at(-1).includes('t:enchantment'); closeSheet(); return o });
  assert.deepStrictEqual(r.peak, ['Peak Terror', 'Surge', 'Friend', 'Many']); assert.deepStrictEqual(r.surge, r.peak); assert.deepStrictEqual(r.both, ['Peak Terror', 'Surge']);
  assert.ok(!r.list.includes('Peak Terror') && r.list.includes('Surge')); assert.ok(r.vis && r.ty); assert.deepStrictEqual(errs, []); await close();
});

check('Research fits the screen in every look, with six tabs', async () => {
  for (const [look, desk, wd] of [['plain'], ['R'], ['W'], ['A'], ['T'], ['work'], ['R', true], ['T', false, 390], ['plain', false, 375]]) { const { p, errs, close } = await open({ look, desk }); if (!desk) await p.setViewportSize({ width: wd || 320, height: 568 }); await researchData(p); await p.waitForSelector('#rsDay .rsw .item');
    const r = await p.evaluate(async () => { const bad = [], w = ms => new Promise(r => setTimeout(r, ms)), wide = n => { if (document.documentElement.scrollWidth > innerWidth) bad.push(n + ' is too wide') }; await document.fonts.ready; wide('start'); document.querySelectorAll('nav.tabs a').forEach(a => { const g = document.createRange(); g.selectNodeContents(a.querySelector('b')); const t = g.getBoundingClientRect(), b = a.getBoundingClientRect(); if (t.left < b.left - 1 || t.right > b.right + 1 || b.right > innerWidth + 1) bad.push('tab ' + a.textContent.trim()) });
      A.fcRole({ dataset: { k: 'removal' }, closest: () => null }); await w(520); wide('results'); A.fcPics(); wide('pictures'); A.fcPics(); A.rsSet(); await w(200); wide('set'); A.rsTh(); wide('themes'); A.thOpen({ dataset: { n: 'Tokens' } }); await w(150); wide('theme'); return bad });
    assert.deepStrictEqual(r, [], `${look}${desk ? ' on a computer' : ''}: ${r.join(', ')}`); assert.deepStrictEqual(errs, []); await close() }
});

// SHARD=2/4 runs the second quarter of the checks, so several can run at the same time
const [shard, shards] = (process.env.SHARD || '1/1').split('/').map(Number);
(async () => {
  await start(); let failed = 0;
  const mine = checks.filter((c, i) => i % shards === shard - 1 && (!process.env.ONLY || c.name.includes(process.env.ONLY)));
  for (const c of mine) {
    try { await c.fn(); console.log('✓ ' + c.name); }
    catch (e) { failed++; console.log('✗ ' + c.name + '\n    ' + (e && e.message || e)); }
  }
  await stop();
  console.log(`\n${mine.length - failed} of ${mine.length} passed`);
  process.exit(failed ? 1 : 0);
})();
