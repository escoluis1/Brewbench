# Bolt the Bird

A phone-first Magic: The Gathering Commander app: deck builder, collection tracker, trade lists, life counter, game log and deck tester. It's live at https://escoluis1.github.io/Brewbench/ (GitHub Pages, served from `main`). It's used by its owner and his friends, and may go public one day.

## Working with the owner

- He isn't a programmer and tests on an iPhone. Explain things in plain language, describe what changed in the app (not in the code), and keep replies short.
- Ask before major changes: redesigns, removing a feature, or changing how something works. Clear requests and fixes: just do them.
- Anything the app works out automatically (like the land target that follows the mana curve) gets an on/off switch.
- No emoji anywhere in the app. Use the line icons (`ICP`, `ico(name)`).
- When you're unsure what a Magic card says, look it up on Scryfall instead of guessing. In deck lists you write out, give basic lands with their real counts ("8 Island", not one Island).
- He often sends iPhone screenshots. Check which look they show (see Looks) before fixing anything.

## What the app is for

- Build a whole Commander deck start to finish inside the app: commander ideas, sections and targets, themes, Autofill, picks, deck check, brackets, buying, readiness.
- Track the collection (with printings, foils and where each card lives) and trade lists.
- Track games and players: life counter, player cards, friends through Firebase sign-in.
- Phone first. The computer layout must work too.

## Every change: the standing rule

1. Bump `VERSION` near the top of the script in `index.html`. New feature or redesign: MINOR (5.103.0). Fix or small tweak: PATCH (5.102.1). Big overhaul: MAJOR (6.0.0).
2. Add an entry at the top of `NEWS`, right below `VERSION`, like `['5.102.1','Dec 17',['...']]`. Write it for players: plain sentences about what's different, no code words. Changes that only touch the repo start with "Behind the scenes:". The tests fail if `VERSION` doesn't match the newest `NEWS` entry.
3. Run the tests and add a check for what you built or fixed.
4. Commit and push to `main` (the owner's standing approval), then confirm the GitHub Actions "Tests" run passed (`gh run list --repo escoluis1/Brewbench`).

## The code

- The whole app is one file, `index.html` (about 1.3 MB): HTML, CSS and plain JavaScript, with no build step and no libraries. Lines can be thousands of characters long. Make targeted edits with exact, unique anchors and never rewrite the file. After editing, pull out the largest `<script>` block and run `node --check` on it.
- `S` is everything saved: localStorage key `brewbench.v1`, plus optional sign-in sync to Firebase Firestore under `users/<uid>/sync`. Keys listed in `LOCAL_ONLY` stay on the device. `UI` holds screen-only state. Call `save()` after changing `S`. `save(false)` stores without counting as an edit.
- One-time data fixes live in `norm()`, each behind a flag in `S` (for example `S.mBr26`), so they run once per account.
- Buttons carry `data-act="name"`, and one click listener calls `A[name](el, ev)`. Features add actions with `Object.assign(A,{...})`. That call must come after `const A={` in the file, or the whole app breaks at load.
- Screens come from the URL hash through `route()`: `decks`, `deck`, `packages` (a button at the bottom of Decks), `simulate`, `collection`, `play`, `setup` and `trade`, plus deep links `#v=` (shared deck) and `#friend=`. `rerender()` is just `route()`. Pop-ups: `sheet(title, body, foot)`, `closeSheet()`, and `sheet.last` is the open sheet's title. Short messages: `toast(text)`, or `toastUndo(text, fn)` with an Undo button (`undoOf(d, names)` puts removed deck cards back).
- Cards: `CARDS[name]` holds trimmed Scryfall data from `slim()`. Always read cards through `card(n)`, which also applies the built-in Game Changers list.
- Decks: `{id, name, cmd:[], sections:[{id, name, target}], cards:[{n, q, s, x}], bracket, goal, ...}`. Section `'u'` is Unsorted and `'m'` is the Maybeboard. `x` lists the other sections a card also counts in. `main(d)` is the deck without the Maybeboard, which never counts toward totals. `total(d)` includes the commanders. `inSec(d, id)` gives a section's cards.
- Owned copies: `S.coll[n]` is the total, `S.prt[n]` the main printing, `S.fq[n]` its foils, and `S.px[n]` the other printings with their own counts. Change them with `addCopies` and `takeCopies`, and read them with `copyGroups`. Deck cards can have their own `prt` and `foil`.
- Trades (`S.tr`): `have`, `want`, `give` and `get` are counts per card. `cp` says which owned copies were picked (regular copies count first otherwise), and `gs` holds the printing and foil of cards you get. Prices go through `trL1`.
- Deck versions: `d.vbase` is the base list, `d.vars` holds each version as a difference (`add`, `rem`, `cmd`), and `d.av` is the active one. See `vDiff`, `vApply` and `vSync`. Maybeboard copies have their own key in the differences.
- Deck tester: `T` is the game and `TU` its Undo steps. Wrap anything that changes the game in `tDo(f)`, or list its action in `T_UNDO`. `tapOpts(c)` reads what a card's tap makes from its printed text, `tCost(c)` its cost, and `payPlan(cost)` picks what to tap. The game is kept in localStorage `brewbench.test` for two hours, never synced. Switches: `S.tAuto` (tapping adds mana), `S.tPay` (casting pays), `S.tEnter` (cards come in as printed), `S.tDoes` (cards do what they say when played), `S.tTrig` (triggers happen by themselves), `S.tGlow` (outline on cards you can play) and `d.oddsDraw` (turn-1 draw). All the tester's options are in one pop-up, `A.tSet`, with a button in its top bar in every layout; `S.tStart` is starting life and `S.tGoal` the damage goal.
- Tester sizes: `S.tSz` (device only) keeps battlefield `b`, hand `h` and side panel `p` for each layout (`tScr()`: desk, side or ph). `tSize()` turns them into the CSS variables `--bs`, `--hs` and `--pw`, and finds the biggest battlefield cards that show everything (`tFitOn()`: `S.tFit` on a computer, off on phones once `S.tSz.ph.own` is set by pinching). Size tester cards with those variables (`--w` is a battlefield card's width), not fixed pixels. The lines that resize are `[data-grip]`; phones also pinch.
- Tester layout, chosen by comparing it with the old one on 384 boards from automatic games: battlefield rows wrap, cards that are the same (`tSame`) lie in a pile (`tGroups`, `.tstk`, off with `S.tStack===false`), and when whole cards would get small they show only their title and art (`#test.tart`; `S.tArt` is '' automatic, 'w' whole, 't' title and art), with size and counters written on them. The hand overlaps with the right side showing, because that's where the cost is. Without the side panel, your commander, exiled cards you can play and a visible top card sit at the start of the hand row (`tOutside()`, `.tx`), so count hand cards with `.tc:not(.tx)`. Sideways, the mana is in the top bar and the buttons (`.tact`) are in the right column.
- On a computer, `tPanel()` draws the side panel (command zone, library, graveyard, exile). With `S.tPanel` off, those are buttons in the second bar, as on phones. The library card there never carries its card's id or name, so pointing at it can't give the top card away.
- Card abilities in the tester: `tAbils(c)` and `tSpell(c)` read a card's printed text into steps the app can do (`tSteps`). Whatever it can't read ends up in `left`, and then the app only pays the cost and says which part is the player's. `tRun` carries the steps out, with the half-done ability in `TRUN` (never saved). Nothing is paid until the first choice is made, so closing the pop-up cancels, and one Undo takes back the whole ability. Quoted abilities are swapped for `"#3"` while reading (`tQuote`) and put back with `tUnQ` before anything is shown. A step with `ifd` only happens if the choice before it was made ("If you do"), and `TRUN.got`, `cnt`, `made` and `ids` remember what the last step touched for "its mana value", "that many" and "it gains haste". Boosts until end of turn are `c.pump`, Equipment points at its creature with `c.att`, and `tNow(c)` is a creature's size with everything counted. Exiled cards you may play have `c.until` (the last turn for it).
- Triggers in the tester: everything that happens is noted with `tEv({k,...})` (enter, die, cast, draw, gain, atk, up, end…), and `tFlush()` runs after each action, matches the notes with the abilities that wait for them (`tOn` reads the "whenever" part) and does them. A trigger with a choice, a pop-up closed halfway (`tPark`) and any part the app can't do go into `T.q`, the row above the hand. It stops after 25 rounds, 500 triggers or 2.5 seconds, and the table holds 220 permanents. New actions that change the game must take their own Undo step before the change (`tBegin()` inside an ability, `tDo` or `T_UNDO` otherwise).
- Cards that affect other cards in the tester: `tGiven(c)` is the list of abilities a card has from others (Backgrounds, "Equipped creature has myriad", keywords like undying), and `tAbils` reads them as if they were printed. `tShape(c)` is what others turn a card into (a creature, a size, more types), and `tLandTy(c)` its extra basic land types. What they find is kept in `TGC` for one action only, so set `TGC=null` in any new code that changes the battlefield and then asks again in the same action.
- Later in the turn: a card in exile or the graveyard with `c.due` comes back when the turn ends (`1` or `hand` to hand, `bf` or `bft` to the battlefield, tapped for `bft`). `c.gqt` holds abilities until end of turn, `c.hid` marks a hideaway card, and `T.m2` is the turn whose second main phase has begun (right after combat). Spree and tiered choices are a `mode` step whose options carry `pay`.
- The others' turns in the tester (`S.tOpp`, on by default): `tNext` notes an upkeep, a card and an end step for each opponent (`tFoeN()`), with `op:1` on the event, and only when a card on the table cares (`op` on its trigger). `odraw` is an opponent drawing. "Each player draws seven cards" adds an `oppd` step so they draw too.
- Reading text: `tSteps` splits it into sentences and `tClause` turns each into steps. Steps can carry `iff`/`nif` (a condition for `tCond`), `ifd`/`ifn` (if you did or didn't), `ev` (about the card that set it off) and `cnt` (counted with `tCount` when it happens). `tSafe` says a sentence only touches opponents' things, so it can be skipped quietly. A `count` step asks how often the others didn't pay (Smothering Tithe), `tot` is a limit on the total mana value of a pick, `evs` offers only the cards that set the trigger off, `loop` starts its steps again as long as you do them, and `notes` in `tSteps` holds a part that's the player's without stopping the rest.
- Costs: `tCost(c, fromCommandZone, way)` counts tax and cards that make things cheaper (`tLess`), `TALT` lists other ways to cast (kicker, flashback, evoke…), and X is picked in the pop-up (`UI.tx`).
- `T.hist` is the list behind "What happened this game". Messages that come with a change are added by `tDo` and `tSay`, and Undo takes them back.
- Offline, the card cache keeps exactly the cards in `allCardNames()`: every deck and version, Recently deleted, the collection, packages, friends' decks and trade lists. Anything new that shows cards must be added there.
- Simulate (`vSim`, functions starting with `sm`): the app only asks the questions and shows results. `d.simA` holds a deck's answers, `S.simPod` the chosen deck ids, `S.simN` the games to ask for and `S.simRes` the results. `smText()` is what "Copy pod and answers" copies, and `tools/sim/pod.py` reads it, so change them together. `smRead()` checks a pasted results code: `{"btb":"sim","id","date","games","note","decks":[{"n","w","why":[],"lost":[],"setup","low"}],"answers":[{"c":commander,"a":{...}}]}`. Set `low` when the AI rarely pulls off a deck's plan. How to run the games is in `tools/sim/README.md`.
- Other files: `cards.bin` holds card picture fingerprints for the scanner. `.github/workflows/card-fingerprints.yml` rebuilds it monthly with `tools/build_hashes.py`, whose fingerprint math must match the scanner code in the app.

## Outside data (all fetched from the browser)

- Scryfall through `sf()`. It spaces heavy requests at least 600 ms apart (Scryfall allows 2 a second), and after a 429 it waits 30 seconds and retries once. A search's `q` must stay under 1,000 characters, so use `qChunks()` for lists of names. Look up many names at once with `byNames()`. Scryfall ignores a `keyword:` it doesn't know and then matches every card, so only keywords in `KWS` are searched for.
- EDHREC JSON through `edhFetch(slug, kind)`. json.edhrec.com allows browser requests. Some addresses (split cards, partner pairs in the other order) answer with only `{redirect:"/cards/…"}`, which `edhFetch` follows once. Confirmed December 2026: the `week` commanders list, `similar` on card and commander pages (6 names each), and combo lists, whose entries carry `combo.results` but no steps or prerequisites. `S.noEdh` turns EDHREC off.
- Commander Spellbook (`csbFetch`) only allows browser requests from its own site, so in practice combos show EDHREC's results and links to both sites.
- Archidekt deck links (`linkImport`): its API doesn't allow browser requests either. Neither Archidekt nor Moxfield links can be read, and the app explains how to paste the list instead.

## Commander brackets (Wizards' December 14, 2026 update)

- `BRACKETS`: 1 Exhibition, 2 Battlecruiser, 3 Clash, 4 High-Power, 5 Unlimited.
- Brackets 1 and 2 allow no Game Changers. Bracket 3 allows up to 3, none of them Permanent Fast Mana. Bracket 4 allows up to 6, at most 3 of them fast mana. Brackets 1 to 3 allow no two-card combos and one extra-turn card at most. Brackets 1 to 4 allow no mass land denial.
- The Game Changers list is built in (`GC_CATS`: 59 cards in 5 categories) and overrides Scryfall's flag.
- Wizards checks in on March 8, June 21, October 4 and December 13, 2027. After each check-in, update `GC_CATS`, `GCV` and `NOW_LEGAL` (newly unbanned cards). If the rules changed, also update `brEst`/`brWhy`, Autofill (`brOk`, `brRoom`), Pick 3 at a time (`gpOk`) and the bracket check in `tests/smoke.js`.
- The `S.mBr26` migration moved old Bracket 4 (Optimized) decks and games to 5, because Wizards merged the old 4 and 5.

## Tests and screenshots

- `npm test` runs `tests/smoke.js` with Playwright. Run `npm install` and `npx playwright install chromium` first. If Playwright is installed globally instead, run `NODE_PATH=$(npm root -g) node tests/smoke.js`. To finish sooner, run `SHARD=1/4` to `SHARD=4/4` at the same time. It takes a few minutes, and GitHub Actions runs it on every push.
- `tests/helpers.js` serves the repo locally and answers every other request with a 404, so tests never touch the network. `open({look, desk})` opens the app on an iPhone-size screen, or 1280×800 with `desk`, with a seeded deck called "Desert slinger" (commander Muad'Dib). To fake Scryfall or EDHREC, replace `window.sf` or `edhFetch` inside `p.evaluate`.
- `node tests/shot.js [look] [screen] [desk] [dark]` saves screenshots to `shots/`, in every look by default. Look at them before calling a visual change done.

## Looks (check UI changes in all of them)

- `S.look`: `plain` is Original (light or dark, following the phone). `R`, `W`, `U`, `B` and `G` are the Retro frame colors (red is the default). `A` is Arcane. `T` is Turn one, named for the app's story: a bird on turn one and the bolt that answers it (`html.tone`; its Bolt side adds `html.storm`, `S.tnSide` is `bird`, `bolt` or empty to follow the phone, and `html.sway` moves the background). There, red (`--bird`) is for main buttons and blue (`--accent`) for what's selected. `work` is At work, which hides icons and looks like a spreadsheet.
- Retro frame and Arcane restyle buttons inside boxes with their own color tokens. Arcane's glass buttons override many styles with `!important`, so check selected states (`.on`) there. Use the tokens (`--accent`, `--accent-ink`, `--ink`, `--sunk`, `--warn`) rather than fixed colors.
- The logo is the owner's choice: the original painted red and orange bird with blue lightning going through it, plus a burst where it hits. Don't redraw the bird or change its colors. `icon-256.png` is the mark used in the app, `icon-180.png` the home screen icon with a night sky.
- The computer layout is `html.desk`: a mouse and a window at least 900 px wide, or chosen in Setup.
- A phone turned sideways gets `html.side` (`isSide()`: wider than tall, at most 520 px tall and at least 560 px wide; `S.side===false` turns it off). Its styles are the last block of the stylesheet: tabs become a bar on the left, and the tester, opening hand, life counter, scanner and pop-ups have their own arrangement. The scanner frame's place is saved separately (`scanGuideL`). Check new screens at 844×340 too.
- Simple view (`simpleV()`, on by default) hides some detail lines.

## Writing in the app

Use plain words and sentence case, and name buttons for what they do. Magic community terms are welcome. Errors and empty screens should say what to do next.

## Open items

- Deck screen density on phones (smaller commander art, fewer rows above Unsorted): the owner hasn't decided.
- Not checked by any audit, because it needs a real phone: the on-screen keyboard, touch dragging, turning a real phone sideways, the live camera and Google sign-in.
- Before any public launch: get EDHREC's written OK or turn the EDHREC features off, keep Scryfall data free, and add the Wizards Fan Content notice. Wizards' Fan Content Policy allows ads, sponsorships and donations, but not putting content behind a paywall.
