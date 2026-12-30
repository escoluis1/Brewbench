"""Explains Forge Commander games: who killed whom, with what, and what winners had in common.
usage: why.py log.txt [more logs]  [--game N]  [--deck Liesa]  [--json out.json]"""
import re,sys,json,statistics as st,collections as C
P=re.compile(r'Ai\((\d)\)-([^:]*?)(?=( (?:cast|triggered|activated|played|assigned|didn|has|lost|scried|discard)|\s\d|\.|,|$|\)))')
who=lambda s:(lambda m:m.group(1) if m else None)(re.search(r'Ai\((\d)\)',s))
clean=lambda n:re.sub(r' \(\d+\)','',re.split(r' targeting | \[| with X| \(X=| - ',n)[0]).strip().rstrip('.')
def parse(files):
    for f in files:
        t=open(f,errors='replace').read();bad=set(re.findall(r'unsupported card was requested: "(.*?)" from',t))
        if bad:sys.exit(f'{f}: Forge left cards out of the decks, so these games don\'t count: '+', '.join(sorted(bad)))
        p=re.split(r'(?m)^Game Result: (.*)$',t)
        for i in range(0,len(p)-1,2):yield p[i],p[i+1]
def game(body,res):
    g=dict(names={},order=[],kills=[],took=C.defaultdict(C.Counter),selfloss=C.Counter(),gain=C.Counter(),gsrc=C.defaultdict(C.Counter),cast=C.defaultdict(dict),lands=C.defaultdict(C.Counter),low={},hist=[],dmgto=C.defaultdict(lambda:C.defaultdict(C.Counter)))
    for a,b in re.findall(r'Game Outcome: Ai\((\d)\)-(.*?) has (?:won|lost)',body):g['names'][a]=re.sub(r' \[.*','',b)
    m=re.search(r'Ai\((\d)\)',res);g['win']=m.group(1) if m and 'has won' in res else None
    stack=[];turn=None;rnd=C.Counter();pend=C.defaultdict(list);life=C.defaultdict(lambda:40);g['life']=life
    for l in body.split('\n'):
        k,_,x=l.partition(': ')
        if k=='Turn':
            turn=who(x);rnd[turn]+=1;stack=[];pend.clear()
            if turn not in g['order']:g['order'].append(turn)
        elif k=='Add To Stack':
            m=re.match(r'Ai\((\d)\)-.*? (cast|triggered|activated) (.*)$',x)
            if m:
                n=clean(m[3]);stack.append((m[1],n))
                if m[2]=='cast':g['cast'][m[1]].setdefault(n,rnd[m[1]])
        elif k=='Resolve Stack':
            if stack:stack.pop()
        elif k=='Land':
            w=who(x)
            if ' played ' in x:g['lands'][w][rnd[w]]+=1
        elif k=='Damage':
            m=re.match(r'(.*?) \(\d+\) deals (\d+) (combat |non-combat )?damage to Ai\((\d)\)',x)
            if m:pend[m[4]].append((m[1],int(m[2]),bool(m[3] and m[3].startswith('combat'))))
        elif k=='Life':
            m=re.search(r'Ai\((\d)\).*? (-?\d+) > (-?\d+)',x)
            if not m:continue
            v,a,b=m[1],int(m[2]),int(m[3]);life[v]=b;g['low'][v]=min(g['low'].get(v,40),b);d=a-b
            if d<0:
                g['gain'][v]-=d;s=stack[-1][1] if stack else 'Lifelink';g['gsrc'][v][s]-=d;continue
            real=min(d,max(0,a));q=pend.pop(v,None)
            if q:
                tot=sum(z for _,z,_ in q) or 1;parts=[((turn if c else (stack[-1][0] if stack else turn)),n+(' (attacking)' if c else ''),real*z/tot) for n,z,c in q]
            elif stack:parts=[(stack[-1][0],stack[-1][1],real)]
            else:parts=[(v,'costs',real)]
            for c,n,z in parts:
                if c==v:g['selfloss'][v]+=z
                else:g['took'][c][n]+=z;g['dmgto'][c][v][n]+=z;g['hist'].append((rnd[c] if c==turn else rnd[turn],c,v,n,z))
            if b<=0 and a>0:
                bp=max(parts,key=lambda z:z[2]);g['kills'].append(dict(victim=v,by=bp[0],with_=bp[1],round=rnd[turn],from_=a))
    g['rounds']=max(rnd.values() or [0]);return g
def reason(g,cmd={}):
    w=g['win'];T=sum(g['took'][w].values());A=sum(sum(c.values()) for c in g['took'].values()) or 1
    foes=[v for v in g['names'] if v!=w];tot=sum(sum(g['took'][c].values()) for c in g['names'])or 1
    onfoes=sum(z for r,c,v,n,z in g['hist'] if v!=w)or 1;mine=sum(z for r,c,v,n,z in g['hist'] if c==w)
    share=mine/onfoes;kills=[k for k in g['kills'] if k['by']==w];last=g['rounds']
    late=C.Counter();[late.update({n:z}) for r,c,v,n,z in g['hist'] if c==w and r>=last-1]
    atk=sum(z for n,z in g['took'][w].items() if 'attacking' in n)/(T or 1);top=g['took'][w].most_common(3);L=sum(late.values())
    kb=C.Counter(k['with_'] for k in kills)
    if kb and kb.most_common(1)[0][1]>=2 and 'attacking' not in kb.most_common(1)[0][0]:t='One card finished several players'
    elif share<.5:t='Opponents wore each other down'
    elif L/(T or 1)>.6:t='Big burst in the last two rounds'
    elif atk>.6:t='Attacking'
    elif atk<.4:t='Steady drain'
    else:t='Mix of drain and attacks'
    return dict(type=t,share=share,atk=atk,top=top,kills=kills,burst=L/(T or 1))
def tell(g):
    n=g['names'];w=g['win'];r=reason(g);o=[f"{n[w]} won in round {g['rounds']}: {r['type'].lower()}."]
    o.append('  Took life with: '+', '.join(f"{a} {b:.0f}" for a,b in r['top'])+f". Did {r['share']*100:.0f}% of the damage to the others.")
    for k in g['kills']:o.append(f"  Round {k['round']}: {n[k['by']]} knocked out {n[k['victim']]} with {k['with_']} (from {k['from_']} life).")
    o.append(f"  Winner's lowest life {g['low'].get(w,40)}, gained {g['gain'][w]}.");return '\n'.join(o)
def deck(G,name):
    id=next(k for k,v in G[0]['names'].items() if v==name);W=[g for g in G if g['win']==id];Lo=[g for g in G if g['win']!=id];N=len(G);pc=lambda a,b:f'{100*a/b:.0f}%' if b else '-'
    print(f'\n=== {name}: won {len(W)} of {N} ({pc(len(W),N)})')
    if W:
        print('How it won:',', '.join(f'{k} {pc(v,len(W))}' for k,v in C.Counter(reason(g)['type'] for g in W).most_common()))
        s=C.Counter()
        for g in W:s.update(g['took'][id])
        T=sum(s.values());print('Life taken in wins by:',', '.join(f'{k} {pc(v,T)}' for k,v in s.most_common(10)))
        kb=C.Counter(k['with_'] for g in W for k in g['kills'] if k['by']==id);print('Knockouts with:',', '.join(f'{k} {v}' for k,v in kb.most_common(8)))
        print('Share of the work done by itself: median',f"{100*st.median(reason(g)['share'] for g in W):.0f}%",'| wins round median',st.median(g['rounds'] for g in W),'| lowest life median',st.median(g['low'].get(id,40) for g in W))
    if Lo:
        k=C.Counter();
        for g in Lo:
            for z in g['kills']:
                if z['victim']==id:k[(g['names'][z['by']],z['with_'])]+=1
        print('Knocked out by:',', '.join(f'{a}: {b} {v}' for (a,b),v in k.most_common(8)));print('Out first:',pc(sum(bool(g['kills']) and g['kills'][0]['victim']==id for g in Lo),len(Lo)),'of losses')
    base=len(W)/N
    def split(lbl,f):
        a=[g for g in G if f(g)];b=[g for g in G if not f(g)]
        if len(a)>=10 and len(b)>=10:print(f'  {lbl}: {pc(sum(g["win"]==id for g in a),len(a))} of {len(a)} games, otherwise {pc(sum(g["win"]==id for g in b),len(b))}')
    cm=[c for c in C.Counter(x for g in G for x in g['cast'][id]) if c.startswith(CMD.get(name,'~'))]
    if cm:
        for R in(5,6):split(f'Win rate with commander out by round {R}',lambda g:any(g['cast'][id].get(c,99)<=R for c in cm))
    split('Win rate with 4+ lands played by round 5',lambda g:sum(v for r,v in g['lands'][id].items() if r<=5)>=4)
    rows=[]
    for c in {x for g in G for x in g['cast'][id]}:
        a=[g for g in G if g['cast'][id].get(c,99)<=5]
        if len(a)>=12:rows.append((sum(g['win']==id for g in a)/len(a),len(a),c))
    rows.sort(reverse=True);print('  Best early cards (cast by round 5, win rate, games):',', '.join(f'{c} {100*r:.0f}% ({n})' for r,n,c in rows[:8]));print('  Worst:',', '.join(f'{c} {100*r:.0f}% ({n})' for r,n,c in rows[-6:]))
CMD={'UrDragon':'The Ur-Dragon','Longshot':'Longshot','Hazezon':'Hazezon','Liesa':'Liesa','Temur Roar':"Eshki",'Squirreled Away':'Hazel','Quick Draw':'Stella'}
if __name__=='__main__':
    a=sys.argv[1:];gi=int(a.pop(a.index('--game')+1)) if '--game' in a else None;a=[x for x in a if x!='--game'];G=[game(b,r) for b,r in parse(a)];G=[g for g in G if g['win']]
    if gi is not None:print(tell(G[gi]))
    else:
        for n in dict.fromkeys(G[0]['names'].values()):deck(G,n)
        # bookkeeping check: life lost must be explained
        tot=sum(z for g in G for *_,z in g['hist'])+sum(sum(g['selfloss'].values()) for g in G);cost=sum(sum(g['selfloss'].values()) for g in G);print('\nlife explained',round(tot),'of which own costs',round(cost),'games with 3 knockouts',sum(len(g['kills'])==3 for g in G),'of',len(G))
