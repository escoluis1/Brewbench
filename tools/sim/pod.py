"""Turns the text the app copies (Simulate, "Copy pod for Forge") into Forge decks and the strategy notes its AI reads.
usage: python3 pod.py pod.txt outdir      writes one .dck per deck and notes.txt
A deck marked "Instead of" is a changed list: it gets its own .dck and takes the other deck's seat in half of the games."""
import os, re, sys

STOP = "Rest in Peace;Leyline of the Void;Grafdigger's Cage;Torpor Orb;Cursed Totem;Blood Moon;Authority of the Consuls;Blind Obedience;Ghostly Prison;Propaganda;Damping Sphere;Night of Souls' Betrayal"
WAIT = {'My commander is out': 'commander|turn>=8', 'I have enough mana': 'mana>=7', 'I have enough creatures': 'creatures>=5', 'My setup is in play': 'setup|turn>=9', 'It can knock someone out': 'commander,spells>=4,turn>=5'}
XKILL = {'Exsanguinate', 'Debt to the Deathless', 'Torment of Hailfire', 'Villainous Wealth', 'Crackle with Power', 'Comet Storm'}  # held by the AI until they take 8 or kill
MULL = {'Not for this': 0, 'Once': 1, 'To six cards': 2, 'To five cards': 3}
split = lambda s: [x.strip() for x in s.split(';') if x.strip()]
front = lambda s: re.sub(r' // [^;@/\n]+', '', s)  # Forge calls a two-sided card by its front name, and so do the notes


def parse(text):
    decks = []
    for block in re.split(r'(?m)^=== ', text)[1:]:
        lines = block.strip().split('\n'); d = {'name': lines[0].strip(), 'cards': [], 'a': {}}; cards = False
        for l in lines[1:]:
            l = l.strip()
            if l == 'Cards:': cards = True
            elif cards:
                m = re.match(r'(\d+) (.+)', l)
                if m: d['cards'].append((int(m[1]), m[2]))
            elif ': ' in l:
                k, v = l.split(': ', 1); d['a'][k] = v
        decks.append(d)
    return decks


def notes(d, key):
    a = d['a']; out = [f'[{key}]']; tutor = []; first = []; hold = []
    groups = [split(g.split(' = ', 1)[-1]) for g in a.get('Winning setup', '').split(' | ') if g]
    if groups:
        out.append('parts=' + '/'.join(';'.join(g) for g in groups))
        out.append('setup=' + ';'.join(c for g in groups for c in g))
    how = a.get('Cast commander', '')
    if how == 'As soon as I can': out.append('cmdfirst=turn>=0')
    for c in split(a.get('Commander', '')):
        if how == 'When I can use them right away': hold.append(f'{c}@setup|turn>=5')
        if how == 'Late, to finish': hold.append(f'{c}@turn>=7')
        if how == 'Rarely': hold.append(f'{c}@turn>=9')
    n = MULL.get(a.get('Mulligan', ''), 1)  # not answered: once, because the first one is free
    if n and a.get('Opening hand needs'): out.append(f"keep={n}:" + ';'.join(split(a['Opening hand needs'])))
    first += [f'{c}@turn<=4' for c in split(a.get('First three turns', ''))]
    if a.get('Search when stopped'): tutor += [f'{c}@stopped' for c in split(a['Search when stopped'])]; out.append('stoppers=' + STOP)
    tutor += [f'{c}@turn<=5' for c in split(a.get('Search early', ''))]
    if groups: tutor.append('parts')
    tutor += split(a.get('Search later', ''))
    for h in split(a.get('Hold back', '')):
        c, w = h.rsplit(' = ', 1)
        if c in XKILL and w == 'It can knock someone out': out.append('holdx=8') if 'holdx=8' not in out else None
        else: hold.append(f'{c}@{WAIT[w]}')
    if a.get('What else can win'): out.append('makers=' + ';'.join(split(a['What else can win'])))
    for k, v in (('tutor', tutor), ('first', first), ('hold', hold)):
        if v: out.append(f'{k}=' + ';'.join(v))
    if a.get('Easy to get wrong'): out.append('# in their words, not read by the AI: ' + a['Easy to get wrong'])
    return [front(l) for l in out]


if __name__ == '__main__':
    out = sys.argv[2]; os.makedirs(out, exist_ok=True); N = []; used = set()
    text = open(sys.argv[1], encoding='utf8').read(); q = re.search(r'(?m)^Question: (.+)$', text.split('\n=== ')[0])
    if q: print('Question:', q[1])
    for d in parse(text):
        key = base = re.sub(r'[^A-Za-z0-9]', '', d['name']) or 'Deck'; i = 2
        while key.lower() in used: key = f'{base}{i}'; i += 1
        used.add(key.lower()); of = d['a'].pop('Instead of', '')
        cmd = split(d['a'].get('Commander', ''))
        with open(os.path.join(out, key + '.dck'), 'w') as f:
            f.write(f'[metadata]\nName={key}\n[Commander]\n' + ''.join(f'1 {front(c)}\n' for c in cmd) + '[Main]\n' + ''.join(f'{q} {front(c)}\n' for q, c in d['cards']))
        N += notes(d, key) + ['']
        print(key, '|', ' + '.join(cmd), '|', sum(q for q, _ in d['cards']) + len(cmd), 'cards |', len(d['a']) - 1, 'answers' + (f' | plays instead of {of} in half of the games' if of else ''))
    open(os.path.join(out, 'notes.txt'), 'w').write('\n'.join(N))
