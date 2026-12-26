// Screenshots of the app, for checking how a change looks before calling it done.
// Run: node tests/shot.js [look] [screen] [desk] [dark]
//   look:   plain (Original), R W U B G (Retro frame colors), A (Arcane), T (Turn one), work (At work),
//           or all (the default: plain, R, A, T, work)
//   screen: a page name (deck, decks, collection, play, setup, packages, trade), or code to run in the app first,
//           like "A.dckOpen()" or "drawSheet('')". The default is the seeded deck.
//   desk:   the computer layout (1280x800) instead of an iPhone screen
//   dark:   dark mode (Original and Turn one follow it)
// Pictures go to shots/<look>-<name>.png. The shots folder isn't saved to git.
const fs = require('fs');
const path = require('path');
const { start, stop, open } = require('./helpers');

(async () => {
  const args = process.argv.slice(2);
  const desk = args.includes('desk'), dark = args.includes('dark');
  const rest = args.filter(a => a !== 'desk' && a !== 'dark');
  const looks = rest[0] && rest[0] !== 'all' ? [rest[0]] : ['plain', 'R', 'A', 'T', 'work'];
  const screen = rest[1] || 'deck';
  const name = screen.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').slice(0, 40) || 'screen';
  const dir = path.join(__dirname, '..', 'shots');
  fs.mkdirSync(dir, { recursive: true });
  await start();
  for (const look of looks) {
    const { p, errs, close } = await open({ look, desk });
    if (dark) await p.emulateMedia({ colorScheme: 'dark' });
    await p.evaluate(async sc => {
      if (/^[a-z]+$/.test(sc)) { location.hash = sc; route(); }
      else { const r = (0, eval)(sc); if (r && r.then) await r; }
    }, screen);
    await p.waitForTimeout(600);
    const file = path.join(dir, `${look}-${name}${desk ? '-desk' : ''}${dark ? '-dark' : ''}.png`);
    await p.screenshot({ path: file });
    console.log(path.relative(process.cwd(), file) + (errs.length ? '  errors: ' + errs.join(' | ') : ''));
    await close();
  }
  await stop();
})();
