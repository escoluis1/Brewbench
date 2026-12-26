// Test helpers: serves the app from the repo folder and opens it at phone size with a seeded deck.
// Every request to another site (Scryfall, EDHREC, Firebase) gets an empty 404, so tests never touch the network.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
      if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

let browser, server;
async function start() { server = await serve(); browser = await chromium.launch(); }
async function stop() { if (browser) await browser.close(); if (server) server.close(); }

// look: 'plain' (Original), 'R' 'W' 'U' 'B' 'G' (Retro frame colors), 'A' (Arcane), 'T' (Turn one), 'work' (At work); '' keeps the default (Retro frame, red); desk: computer layout
async function open({ look = '', desk = false } = {}) {
  const ctx = await browser.newContext(desk ? { viewport: { width: 1280, height: 800 } } : { ...devices['iPhone 13'] });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.route('**/*', r => {
    const u = r.request().url();
    if (u.startsWith('http://127.0.0.1') || u.startsWith('data:') || u.startsWith('blob:')) return r.continue();
    return r.fulfill({ status: 404, json: {} });
  });
  await p.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await p.waitForFunction(() => typeof S === 'object' && S && typeof A === 'object');
  await p.evaluate(({ look, desk }) => {
    S.seen = VERSION; if (look) { S.look = look; try { applyLook(); } catch (e) {} }
    if (desk) { S.device = 'pc'; try { applyDevice(); } catch (e) {} }
    const mk = (n, t, mc, cmc, o, ci) => CARDS[n] = { n, t, mc, cmc, o, ci, img: '', p: 0.25, lg: 'legal' };
    mk("Muad'Dib, Prophet Foretold", 'Legendary Creature — Human Warrior', '{1}{G}{U}{R}', 4, 'Whenever you cast an instant or sorcery spell, scry 1.', ['G', 'U', 'R']);
    const cards = [['Firebrand Archer', 'Creature — Human Archer', '{1}{R}', 2, 'Whenever you cast a noncreature spell, this creature deals 1 damage to each opponent.', ['R']],
      ['Goblin Electromancer', 'Creature — Goblin Wizard', '{U}{R}', 2, 'Instant and sorcery spells you cast cost {1} less to cast.', ['U', 'R']],
      ['Lotus Cobra', 'Creature — Snake', '{1}{G}', 2, 'Landfall — Whenever a land you control enters, add one mana of any color.', ['G']],
      ['Arcane Signet', 'Artifact', '{2}', 2, "{T}: Add one mana of any color in your commander's color identity.", []],
      ['Opt', 'Instant', '{U}', 1, 'Scry 1.\nDraw a card.', ['U']], ['Ponder', 'Sorcery', '{U}', 1, 'Look at the top three cards of your library.\nDraw a card.', ['U']],
      ['Lightning Bolt', 'Instant', '{R}', 1, 'Lightning Bolt deals 3 damage to any target.', ['R']],
      ['Rhystic Study', 'Enchantment', '{2}{U}', 3, 'Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.', ['U']],
      ['Cultivate', 'Sorcery', '{2}{G}', 3, 'Search your library for up to two basic land cards.', ['G']],
      ['Island', 'Basic Land — Island', '', 0, '({T}: Add {U}.)', []], ['Mountain', 'Basic Land — Mountain', '', 0, '({T}: Add {R}.)', []]];
    cards.forEach(c => mk(...c));
    const d = { id: 'mf', name: 'Desert slinger', cmd: ["Muad'Dib, Prophet Foretold"], arch: '', themes: [], sections: withLands(S.template.map(x => ({ ...x, id: uid() }))), cards: [] };
    S.decks.unshift(d);
    const sec = k => (d.sections.find(s => new RegExp(k, 'i').test(s.name)) || d.sections[0]).id;
    cards.forEach(([n, t]) => d.cards.push({ n, q: /Basic/.test(t) ? 8 : 1, s: /Land/.test(t) ? sec('land') : /Instant|Sorcery/.test(t) ? sec('draw|advantage') : sec('plan') }));
    save(); UI.deck = 'mf'; location.hash = 'deck'; route();
  }, { look, desk });
  await p.waitForTimeout(300);
  return { p, errs, close: () => ctx.close() };
}

module.exports = { start, stop, open };
