"""Why a deck lost: each cause is shown for losses AND wins, so only real differences stand out. usage: lost.py Liesa logs..."""
import sys,re,collections as C,statistics as st
import why
name=sys.argv[1];G=[g for g in (why.game(b,r) for b,r in why.parse(sys.argv[2:])) if g['win']]
i=next(k for k,v in G[0]['names'].items() if v==name);cm=why.CMD.get(name,'~')
def f(g):
    c=g['cast'][i];cr=min([v for k,v in c.items() if k.startswith(cm)] or [99]);la=sum(v for r,v in g['lands'][i].items() if r<=5)
    hits=[(r,who,n,z) for r,who,v,n,z in g['hist'] if v==i];lastr=max([h[0] for h in hits] or [0]);T=sum(h[3] for h in hits) or 1
    o=C.Counter();[o.update({h[1]:h[3]}) for h in hits];ko=next((k for k in g['kills'] if k['victim']==i),None)
    early=sum(1 for k,v in c.items() if v<=5)
    return {'Commander came out after round 6, or never':cr>6,'Fewer than 4 lands by round 5':la<4,'Cast 3 or fewer cards by round 5':early<=3,
     'Paid 12+ life for own cards':g['selfloss'][i]>=12,'Gained under 15 life':g['gain'][i]<15,'Took 15+ damage in the final round':sum(h[3] for h in hits if h[0]>=lastr)>=15,
     'One opponent did 60%+ of the damage to it':max(o.values() or [0])/T>=.6 and T>=20,'Never cast an X spell':not any(re.match('Exsang|Debt to|Torment of H',k) for k in c)},dict(cr=cr,ko=ko,o=o,g=g,self=g['selfloss'][i],gain=g['gain'][i],first=bool(ko) and g['kills'][0]['victim']==i)
W=[f(g) for g in G if g['win']==i];L=[f(g) for g in G if g['win']!=i]
print(f'{name}: {len(L)} losses, {len(W)} wins');rows=[]
for k in L[0][0]:
    a=100*sum(x[0][k] for x in L)/len(L);b=100*sum(x[0][k] for x in W)/len(W);se=100*((a/100*(1-a/100)/len(L)+b/100*(1-b/100)/len(W))**.5);rows.append((a-b,a,b,se,k))
for d,a,b,se,k in sorted(rows,reverse=True):print(f'  {k}: {a:.0f}% of losses, {b:.0f}% of wins'+('  <-- real difference' if abs(d)>2*se else ''))
win=C.Counter(x[1]['g']['names'][x[1]['g']['win']] for x in L);print('Who beat it:',dict(win));kb=C.Counter(x[1]['g']['names'][x[1]['ko']['by']] for x in L if x[1]['ko']);print('Who knocked it out:',dict(kb))
print('Out first/second/third:',C.Counter(next((n+1 for n,k in enumerate(x[1]['g']['kills']) if k['victim']==i),0) for x in L));print('median life paid: losses',st.median(x[1]['self'] for x in L),'wins',st.median(x[1]['self'] for x in W),'| gained',st.median(x[1]['gain'] for x in L),st.median(x[1]['gain'] for x in W),'| commander round',st.median(x[1]['cr'] for x in L),st.median(x[1]['cr'] for x in W),'| rounds',st.median(x[1]['g']['rounds'] for x in L),st.median(x[1]['g']['rounds'] for x in W))
S=C.Counter()
for x in L:
    for r,wh,v,n,z in x[1]['g']['hist']:
        if v==i:S[n]+=z
print('Damage taken in losses:',', '.join(f'{a} {100*b/sum(S.values()):.0f}%' for a,b in S.most_common(8)))
x=L[0][1];print(why.tell(x['g']))
