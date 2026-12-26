"""Makes the five Retro frame materials (red rock, blue water, green leaves, black smoke, white marble) as seamless 400 px WebP pictures.
Run: pip install numpy scipy pillow, then: python3 tools/looks/tex.py OUTPUT_FOLDER
It writes R.webp, U.webp and so on. In index.html they are the --tex of :root.retro[data-c="..."], as data:image/webp;base64 addresses."""
import sys,os
import numpy as np
from PIL import Image,ImageDraw
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree
N=400
def noise(seed,beta=1.8,ax=1,ay=1,lo=1,hi=200):
    r=np.random.default_rng(seed);f=np.fft.fftfreq(N)*N;fx,fy=np.meshgrid(f*ax,f*ay);k=np.hypot(fx,fy);k[0,0]=1
    a=np.where((k>=lo)&(k<=hi),k**(-beta),0);z=np.fft.ifft2(a*np.exp(2j*np.pi*r.random((N,N)))).real;z-=z.mean();return z/z.std()
Y,X=np.mgrid[0:N,0:N].astype(float)
warp=lambda z,dx,dy:map_coordinates(z,[Y+dy,X+dx],order=1,mode='grid-wrap')
def vor(seed,n,dx,dy):
    r=np.random.default_rng(seed);p=r.random((n,2))*N;P=np.concatenate([p+[a,b] for a in(-N,0,N) for b in(-N,0,N)]);t=cKDTree(P)
    d,i=t.query(np.stack([(Y+dy)%N,(X+dx)%N],-1).reshape(-1,2),k=2);return(d[:,1]-d[:,0]).reshape(N,N),(i[:,0]%n).reshape(N,N)
def ramp(t,stops):
    t=np.clip(t,0,1);xs=[s[0] for s in stops];cs=np.array([[int(s[1][i:i+2],16) for i in(1,3,5)] for s in stops],float);return np.stack([np.interp(t,xs,cs[:,c]) for c in range(3)],-1)
def shade(h,k):  # relief lit from the top left
    gx=np.roll(h,-1,1)-np.roll(h,1,1);gy=np.roll(h,-1,0)-np.roll(h,1,0);return(-(gx+gy)*k)[...,None]
n01=lambda z:(z-z.min())/(z.max()-z.min())
out={}
# red: baked rock with a glow in the cracks
a,b=noise(1,1.9)*9,noise(2,1.9)*9;d,i=vor(5,34,a,b);m=noise(3,1.6);g=noise(4,.9,lo=12)
h=np.clip(d/9,0,1)**.6+m*.07+g*.045;img=ramp(.5+m*.17+(np.random.default_rng(1).random(34)[i]-.5)*.25,[(0,'#6f1f1a'),(.5,'#8a2c22'),(1,'#a13f2c')])+shade(h,13)
c=np.exp(-(d/2.1)**2);heat=np.clip(noise(8,2.2)*.5+.35,0,1);img=img*(1-c[...,None]*.6)+c[...,None]*heat[...,None]*np.array([200,84,26])*.62;out['R']=img
# blue: light on moving water
a,b=noise(11,2.1)*26,noise(12,2.1)*26;z=warp(noise(13,2.4,ay=1.7,lo=3,hi=20),a,b);r1=1-np.abs(z)/1.0;z2=warp(noise(14,2.4,ay=1.7,lo=4,hi=24),b,a);r2=1-np.abs(z2)
l=np.clip(r1,0,1)**5*.6+np.clip(r2,0,1)**6*.4;img=ramp(.45+noise(15,2.3)*.16,[(0,'#143f65'),(.5,'#1f527e'),(1,'#296893')])+l[...,None]*np.array([38,50,54])+shade(z*.6,16);out['U']=img
# green: layered leaves
S=3;im=Image.new('RGB',(N*S,N*S),'#1d4727');r=np.random.default_rng(21);cols=['#225530','#2a6139','#316c3f','#265a33','#3a7646','#2f6438']
for k in range(330):
    x,y,ang,L=r.random()*N,r.random()*N,r.random()*6.283,r.uniform(26,46);W=L*r.uniform(.2,.29);t=np.linspace(0,1,14);w=W*np.sin(np.pi*t**.8)
    up=np.stack([t*L,-w],1);dn=np.stack([t*L,w],1)[::-1];R=np.array([[np.cos(ang),-np.sin(ang)],[np.sin(ang),np.cos(ang)]]);col=np.array([int(cols[r.integers(6)][q:q+2],16) for q in(1,3,5)])*(.62+.38*k/330)
    lay=Image.new('L',(1,1))
    for ox in(-N,0,N):
        for oy in(-N,0,N):
            if not(-60<x+ox<N+60 and -60<y+oy<N+60):continue
            T=lambda p:[tuple(v) for v in((p@R.T+[x+ox,y+oy])*S)];d_=ImageDraw.Draw(im);sh=[(u+4,v+6) for u,v in T(np.concatenate([up,dn]))];d_.polygon(sh,fill=tuple(int(v*.55) for v in col));d_.polygon(T(np.concatenate([up,np.stack([t*L,0*t],1)[::-1]])),fill=tuple(int(min(255,v*1.1)) for v in col));d_.polygon(T(np.concatenate([dn,np.stack([t*L,0*t],1)])),fill=tuple(int(v*.92) for v in col));d_.line(T(np.stack([t*L*.96,0*t],1)),fill=tuple(int(min(255,v*1.35)) for v in col),width=2)
img=np.asarray(im.resize((N,N),Image.LANCZOS)).astype(float);out['G']=img*.86+np.array([47,102,60])*.14+noise(22,2.2)[...,None]*5
# black: smoke over char
a,b=noise(31,2.2,lo=2)*34,noise(32,2.2,lo=2)*34;z=warp(noise(33,2.3,lo=3,hi=14),a,b);z2=warp(noise(35,2.3,lo=4,hi=22),b,-a);r1=np.clip(1-np.abs(z)/.9,0,1)**2.6;r2=np.clip(1-np.abs(z2)/.7,0,1)**3;g=noise(34,1.0,lo=8);fade=np.clip(noise(36,2.4)*.4+.6,.1,1)
img=ramp(.36+noise(37,2.2)*.16,[(0,'#1e1b1e'),(.5,'#332e31'),(1,'#4a4146')])+((r1*.65+r2*.45)*fade)[...,None]*np.array([50,43,46])+g[...,None]*2.2;out['B']=img
# white: marble with grey and gold veins
def vein(s,k,p):
    a,b=noise(s,2.0)*30,noise(s+1,2.0)*30;z=warp(noise(s+2,2.6,lo=1.5,hi=9),a,b);return np.clip(1-np.abs(z)/k,0,1)**p*np.clip(noise(s+3,2.4)*.5+.55,0,1)
img=ramp(.5+noise(41,2.2)*.2,[(0,'#cfc7b2'),(.5,'#dcd5c4'),(1,'#e9e4d7')])-vein(42,.2,1.5)[...,None]*np.array([64,62,54])-vein(52,.6,2)[...,None]*np.array([22,20,17])-vein(62,.09,1)[...,None]*np.array([16,34,78]);out['W']=img
to=sys.argv[1] if len(sys.argv)>1 else '.'
os.makedirs(to,exist_ok=True)
for k,v in out.items():Image.fromarray(np.clip(v,0,255).astype('uint8')).save(os.path.join(to,k+'.webp'),quality=48,method=6)
