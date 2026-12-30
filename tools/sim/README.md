# Playing the Simulate tab's pods

The "Pod" tab's games are played by [Forge](https://github.com/Card-Forge/forge), a free Magic program (GPL-3.0), with changes that let its AI follow a deck owner's answers. What "One deck" shows is worked out in the app (`smWatch` and `dmgSim`).

1. Clone Forge, check out `adde6b7fc9d842add3fe0cfb99856257df3e618d` and apply `forge-changes.patch` (`git apply`). The patch is under Forge's license.
2. Build it from the forge folder and write its libraries to `cp.txt`: `mvn -q -B -pl forge-gui-desktop -am -DskipTests -Dcheckstyle.skip=true compile dependency:build-classpath -Dmdep.outputFile=$PWD/cp.txt`.
3. Save what "Copy pod for Forge" copied as `pod.txt` and run `python3 pod.py pod.txt <folder>`. It writes the decks and `notes.txt`. "Easy to get wrong" isn't read by the AI: turn it into notes by hand. The rules are explained at the top of `DeckNotes.java` in the patch, and `notes-example.txt` shows a finished set.
4. Play: `FORGE=<forge folder> POD=<folder> ./run.sh 100 1 -c 400 -- A.dck B.dck C.dck D.dck > 1.txt`. Needs Java 17+ and xvfb. Two at a time on two cores takes about 40 minutes for 200 games. Seats and who goes first are random. Look at the first lines of a log before playing hundreds of games: "An unsupported card was requested" means Forge plays the deck without that card. Two-sided cards need their front name only, which `pod.py` takes care of, and `why.py` refuses logs with missing cards.
5. `python3 why.py 1.txt 2.txt` gives win rates and why each deck won, and `python3 lost.py <deck name> 1.txt 2.txt` why it lost. Add each deck to `CMD` in `why.py` first (deck name in Forge: start of its commander's name).
6. Write the results code for "Paste results" (its shape is in `CLAUDE.md`). Keep the deck names as they were copied, so the app can link results to decks. Add `turn` (the median round it won in) for each deck.

The copied message carries a short version of this page (`SM_FORGE` in `index.html`), so any chat it's pasted into can do this. Change both together.

What the patch adds, besides the notes explained at the top of `DeckNotes.java` (`cmdfirst`, `landtype`, `holdx`, `tutor`, `hold`, `first`, `use`, `keep`, `setup`):

- `parts=A;B/C;D`: the groups of the winning setup. `parts` in `tutor` searches for one that's missing.
- `makers`, `payoffs`, `stoppers`: other cards that make the deck work, cards that get paid by it, and opponents' cards that are in the way. They're used in the conditions `maker`, `nomaker`, `payoff` and `stopped`.
- `holdab=A@cond`: like `hold`, for a card's ability.
- Toxic Deluge pays the life that kills the most of the others' creatures for the least of the deck's own, and Curse of the Swine isn't cast at nothing.
- `outlets`, `recycle`, `spend`, `mass`, `fillyard`: for decks that are paid when lands enter. Lands are sacrificed and played again, or fetched and returned many at a time.
- `tokens`: cards that turn small tokens into cards or mana (Skullclamp, Baylen).
- `pitch=A;B`: for decks that are paid for discarding lands (Doctor Doom). Once the commander or one of the `payoffs` is out, spare lands are thrown at someone with these cards (Seismic Assault, Molten Vortex, Land's Edge), cycled, or go first in any other discard. The first land is kept until five are in play.

## Notes nobody had to write

Lines that start with `App:` are what the app read in a deck by itself (`smAuto` in `index.html`, off with "Add what the app sees"). `pod.py` uses them where the owner left a question empty: `ramp` goes first in the first four turns, `plays well here` (the cards that do more the more the deck plays its own cards) gets a small nudge (`like`), the commander is cast as soon as possible (`cmdfirst`), the first of the `combos` becomes `parts` and is what tutors look for, and `throws lands`, `paid for discards` and `small tokens` become `pitch`, `payoffs` and `tokens`.

Check any change to these by playing a deck against itself: copy its `.dck` file under a second name, leave that name's block in `notes.txt` empty, and put both copies of two decks at one table. In December 2026 that gave 55 wins with the notes and 45 without in 100 games (eight decks, so within what luck can do), with the commander cast in 189 of 200 seats instead of 170. An earlier version put the `plays well here` cards in `first` and made them what tutors look for. The commander had to wait, and it won 13 and lost 18.

Forge tells its AI never to cast about 2,400 cards, because it plays some of them badly. `USE` in `pod.py` lists the ones it plays well when `use` allows them, found by letting it play 70 popular ones for 20 games and reading what it did. Left out because it wastes them: Dark Deal and Winds of Change (it throws away a full hand), Rakdos Charm (always the same mode), Past in Flames, Krark-Clan Ironworks, Scroll Rack and Goblin Bombardment (cast, then hardly used).

The copied text starts with a question:

- **Who wins, and why?** One set of games, as above.
- **Does X win more than Y?** The deck marked "Instead of: Y" is a changed list. Play half of the games with Y and half with X in the same seat, against the same other decks and with the same seeds. In the results code, give both decks `g` (the games each one played) and the changed one `of` (Y's name). The other decks count all games.
- **Is this table fair?** Play the games, then say in `note` which deck is ahead, which is behind and what small changes would even it out (up to 300 characters).

What to tell people: 200 games give a win rate within about 7 points. The AI doesn't make deals or gang up on the leader, and it plays steady drain decks much better than decks that need careful sequencing. Read a few games before trusting a number, and set `low` when a deck's plan rarely comes together.

## Checking quick games against Forge

The app's quick games (Simulate, Pod) should win about as often as the same decks do in Forge. These are Forge's own ready-made decks (`forge-gui/res/quest/commanderprecons`), played with our patched AI in December 2026. The share of games each deck won, with Forge first and quick games (version 5.135.0, 600 a pod) second:

| Pod | Games | Forge / quick |
| --- | --- | --- |
| A | 120 | Blood Rites 40 / 37, Temur Roar 38 / 23, Quick Draw 12 / 22, Squirreled Away 10 / 18 |
| B | 120 | Virtue and Valor 52 / 54, Sliver Swarm 18 / 19, Elven Empire 16 / 14, Draconic Destruction 15 / 14 |
| C | 120 | Explorers of the Deep 36 / 55, Mardu Surge 28 / 19, Desert Bloom 24 / 21, Undead Unleashed 12 / 5 |
| D | 80 | Breed Lethality 42 / 50, Eternal Might 38 / 41, Blight Curse 14 / 7, Evasive Maneuvers 6 / 1 |
| E | 80 | Blame Game 49 / 36, Family Matters 26 / 37, Faceless Menace 15 / 16, Buckle Up 10 / 9 |

5.135.0 reads far more cards (planeswalkers, reanimation, copies, paid abilities). The average distance to Forge stayed about the same: 6.5 points, 5.9 in 5.134.0. Quick Draw, Family Matters and Blame Game moved most. Forge's AI rarely plays spell-copying and extra combats well, so don't turn numbers to follow it there. When you test your own list, empty `S.decks` first: the test page has a sample deck called "Desert slinger".

Forge's numbers can be off by 6 to 11 points from luck alone. Pods A to C were used to find what quick games missed. D and E were played afterwards, as a fair test: 4 points off on average then. Evasive Maneuvers fell from 3 to 1 in 5.133.0 because Kazandu Tuskcaller stopped making its level 6 Elephants before it had levelled up, so the old number was luck from a misread card.
