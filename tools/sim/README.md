# Playing the Simulate tab's pods

The games are played by [Forge](https://github.com/Card-Forge/forge), a free Magic program (GPL-3.0), with changes that let its AI follow a deck owner's answers. The app itself never runs games.

1. Clone Forge, check out `adde6b7fc9d842add3fe0cfb99856257df3e618d` and apply `forge-changes.patch` (`git apply`). The patch is under Forge's license.
2. Build it from the forge folder and write its libraries to `cp.txt`: `mvn -q -B -pl forge-gui-desktop -am -DskipTests -Dcheckstyle.skip=true compile dependency:build-classpath -Dmdep.outputFile=$PWD/cp.txt`.
3. Save what "Copy pod and answers" copied as `pod.txt` and run `python3 pod.py pod.txt <folder>`. It writes the decks and `notes.txt`. "Easy to get wrong" isn't read by the AI: turn it into notes by hand. The rules are explained at the top of `DeckNotes.java` in the patch, and `notes-example.txt` shows a finished set.
4. Play: `FORGE=<forge folder> POD=<folder> ./run.sh 100 1 -c 400 -- A.dck B.dck C.dck D.dck > 1.txt`. Needs Java 17+ and xvfb. Two at a time on two cores takes about 40 minutes for 200 games. Seats and who goes first are random.
5. `python3 why.py 1.txt 2.txt` gives win rates and why each deck won, and `python3 lost.py <deck name> 1.txt 2.txt` why it lost. Add each deck to `CMD` in `why.py` first (deck name in Forge: start of its commander's name).
6. Write the results code for "Paste results" (its shape is in `CLAUDE.md`).

What to tell people: 200 games give a win rate within about 7 points. The AI doesn't make deals or gang up on the leader, and it plays steady drain decks much better than decks that need careful sequencing. Read a few games before trusting a number, and set `low` when a deck's plan rarely comes together.
