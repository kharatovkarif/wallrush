"""makes a single frame breathe: hand-held camera, a face that comes closer than its background, drifting smoke, light flicker"""
import numpy as np,cv2
W,H=1080,1920; cv2.setNumThreads(1)
def _noise(seed,n=768,p=1.55):
    r=np.random.default_rng(seed); f=np.fft.fftfreq(n)[:,None]**2+np.fft.fftfreq(n)[None]**2; f[0,0]=1; a=np.fft.ifft2(np.fft.fft2(r.normal(0,1,(n,n)))/f**(p/2)).real; a=(a-a.mean())/a.std(); return a.astype(np.float32)
_N=None
def smoke(f,seed=0,col=(1,1,1),amt=0.16,rise=1.0):
    """two sheets of soft noise sliding over each other"""
    global _N
    if _N is None: _N=[_noise(i) for i in (11,12,13)]
    h,w=H//4,W//4; out=1.0; Y,X=np.mgrid[0:h,0:w].astype(np.float32)
    wob=cv2.remap(_N[2],(X*0.9+f*0.7+seed*91)%767,(Y*0.9+seed*37)%767,cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP)*16
    for i,(s,vx,vy) in enumerate(((1.10,0.9,1.5),(1.9,-1.3,2.3))): out=out*np.clip(cv2.remap(_N[i],(X*s+vx*f+wob+seed*53)%767,(Y*s*0.8+vy*f*rise+wob*.6+seed*29)%767,cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP)*0.42+0.55,0,1.6)
    g=np.clip((Y/h-0.10)/0.9,0,1)**0.8; m=cv2.GaussianBlur(np.clip(out-0.18,0,1.4)*(0.35+0.65*g),(0,0),1.5); m=cv2.resize(m,(W,H),interpolation=cv2.INTER_CUBIC)[...,None]; return np.clip(m,0,1.4)*np.array(col,np.float32)*amt
def hand(f,seed,amp=1.0):
    t=f/24; r=np.random.default_rng(seed).uniform(0,6.28,8); s=lambda a,b,i:np.sin(a*t*6.28+r[i])*0.6+np.sin(b*t*6.28+r[i+1])*0.4
    return s(.55,1.35,0)*7*amp,s(.7,1.6,2)*8*amp,s(.4,1.1,4)*0.28*amp
_G=None
def bulge(y,k,cx,cy,sig=0.30):
    """k>0: the middle (the face) comes towards us faster than the edges"""
    global _G
    if _G is None: Y,X=np.mgrid[0:H,0:W].astype(np.float32); _G=(X,Y)
    X,Y=_G; dx,dy=X-cx*W,Y-cy*H; w=np.exp(-(dx*dx+dy*dy)/(2*(sig*H)**2)); s=(1-float(k)*w).astype(np.float32); return cv2.remap(y,(cx*W+dx*s).astype(np.float32),(cy*H+dy*s).astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT)
COLOR={'blue':(0.25,0.50,1.0),'eyes':(0.9,0.6,0.25),'red':(1.0,0.12,0.10),'yellow':(1.0,0.66,0.16),'green':(0.15,1.0,0.36),'wall':(1.0,0.12,0.10),'shock':(1.0,0.35,0.15),'victory':(1.0,0.72,0.30),'leap':(1.0,0.72,0.30),'sprint':(0.55,0.65,1.0),'sprint2':(0.9,0.75,0.5),'feet':(0.35,0.55,1.0),'walkout':(1.0,0.75,0.40),'kneel':(0.55,0.6,0.9),'faceoff':(0.75,0.45,0.75)}
FACE={'blue':(.5,.37),'red':(.5,.33),'yellow':(.5,.33),'green':(.5,.33),'eyes':(.5,.5),'shock':(.5,.40),'victory':(.5,.42),'walkout':(.5,.6),'wall':(.5,.68),'kneel':(.5,.6),'leap':(.5,.45),'sprint':(.5,.45),'sprint2':(.5,.40),'feet':(.5,.6),'faceoff':(.5,.40)}
def cam2(y,z=1.0,dx=0,dy=0,rot=0):
    M=cv2.getRotationMatrix2D((W/2,H/2),rot,z); M[0,2]+=dx; M[1,2]+=dy; return cv2.warpAffine(y,M,(W,H),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT)
def speed(y,a,cx=.5,cy=.45,keep=0.20):
    """the edges of the frame streak away from the runner"""
    h=cv2.resize(y,(W//2,H//2),interpolation=cv2.INTER_AREA); acc=np.zeros_like(h); n=9
    for i in range(n): M=cv2.getRotationMatrix2D((cx*W/2,cy*H/2),0,1+a*i/(n-1)); acc+=cv2.warpAffine(h,M,(W//2,H//2),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT)
    b=cv2.resize(acc/n,(W,H),interpolation=cv2.INTER_LINEAR); Y,X=np.mgrid[0:H,0:W].astype(np.float32); r=np.sqrt(((X/W-cx)*0.9)**2+((Y/H-cy)*0.8)**2); m=np.clip((r-keep)/0.22,0,1)[...,None]; return y*(1-m)+b*m
def embers(f,seed,n=110,col=(1.0,0.70,0.28),fall=1.0,amt=1.0):
    """golden sparks, drawn as short streaks"""
    r=np.random.default_rng(seed); x0,y0,vx,vy,ph,sz=r.uniform(0,W/2,n),r.uniform(0,H/2,n),r.normal(0,2.0,n),r.uniform(5,15,n)*fall,r.uniform(0,6.28,n),r.uniform(0.4,1.0,n); c=np.zeros((H//2,W//2),np.float32)
    for i in range(n):
        x=(x0[i]+vx[i]*f+7*np.sin(f*0.2+ph[i]))%(W/2); y=(y0[i]+vy[i]*f)%(H/2); b=float(sz[i]*(0.55+0.45*np.sin(f*0.9+ph[i]*3))); cv2.line(c,(int(x*8),int(y*8)),(int((x-vx[i]*0.5)*8),int((y-vy[i]*0.5)*8)),b,1+(sz[i]>0.8),cv2.LINE_AA,3)
    c=c+cv2.GaussianBlur(c,(0,0),4)*2.0; return cv2.resize(c,(W,H),interpolation=cv2.INTER_LINEAR)[...,None]*np.array(col,np.float32)*amt
sm=lambda u:u*u*(3-2*u)
def corridor(k,v=1/6.0):
    """the floor lines and the wall joints rush towards the camera, so he really runs. picture coordinates 608x1088"""
    h,w=H//2,W//2; sx,sy=w/608,h/1088; ly={c:np.zeros((h,w),np.float32) for c in 'brg'}
    def line(c,p,q,a,t): cv2.line(ly[c],(int(p[0]*sx*16),int(p[1]*sy*16)),(int(q[0]*sx*16),int(q[1]*sy*16)),float(a),t,cv2.LINE_AA,4)
    for sub in range(4):
        t=(k+sub*0.16)*v
        for i in range(-1,9):
            z=0.00155+(i-t%1)*0.00062
            if 0.00150<z<0.0052: y=465+1/z; hw=(y-465); x0,x1=302-0.346*hw,302+0.390*hw; a=0.30*min(1,(0.0052-z)/0.0012); T=1+int(y>850)
            else: continue
            if 684<y<884: line('b',(x0,y),(262,y),a,T); line('b',(352,y),(x1,y),a,T)
            else: line('b',(x0,y),(x1,y),a,T)
        for i in range(-1,5):
            z=0.0031+(i-(t*0.5)%1)*0.0019
            if not 0.0031<z<0.0086: continue
            d=1/z; a=0.24*min(1,(0.0086-z)/0.002); T=1+int(d>220); line('r',(304.6-d,501-2.155*d),(304.6-d,501+1.053*d),a,T); line('g',(298.4+d,512-2.232*d),(298.4+d,512+0.948*d),a,T)
    o=np.zeros((h,w,3),np.float32)
    for c,col in (('b',(0.22,0.46,1.0)),('r',(1.0,0.16,0.14)),('g',(0.16,1.0,0.38))): m=ly[c]; g=cv2.GaussianBlur(m,(0,0),5)*2.4+cv2.GaussianBlur(m,(0,0),16)*2.2; o+=g[...,None]*np.array(col,np.float32)+m[...,None]*(np.array(col,np.float32)*0.5+0.5)
    return cv2.resize(np.clip(o,0,1),(W,H),interpolation=cv2.INTER_LINEAR)
BODY={'walkout':(.5,.72,.36,.46),'wall':(.5,.78,.34,.34),'kneel':(.5,.62,.32,.26),'victory':(.5,.70,.46,.40),'sprint2':(.5,.55,.26,.40),'leap':(.5,.5,.3,.3)}
def alive(y,n,k,total,f):
    """y: still picture; k: frame inside the shot; f: frame of the film (for smoke that never repeats)"""
    u=k/max(1,total-1); seed=sum(map(ord,n)); cx,cy=FACE.get(n,(.5,.45)); hx,hy,hr=hand(f,seed,0.9); z=1.035; b=0.015+0.085*u; dx=dy=rot=0.0; sk=0.20; pre=post=None; gain=1.0
    if n in('sprint','sprint2'): st=np.sin(2*np.pi*k/7.0); b=0.01+0.05*u; z=1.06+0.24*u; dy=16*abs(st)-8; dx=9*np.sin(np.pi*k/7.0); rot=0.7*np.sin(np.pi*k/7.0); pre=0.16; hx*=2.2; hy*=2.2; sk=0.14
    elif n=='feet': b=0.01+0.03*u; z=1.08+0.14*u; dy=18*abs(np.sin(np.pi*k/5))-9; pre=0.13; hx*=2.5; hy*=2.5; sk=0.12
    elif n=='leap': b=0.04+0.20*u; z=1.10; dy=70-140*sm(u); rot=-2.2+4.4*u; pre=0.09; sk=0.14
    elif n=='walkout': b=0.0+0.10*u; z=1.04+0.05*u; dy=9*abs(np.sin(np.pi*k/13))-4; dx=5*np.sin(np.pi*k/13); sk=0.26
    elif n=='wall': b=0.02+0.05*u; z=1.13; dy=-95+190*sm(u); gain=1+0.09*np.sin(f*0.55); sk=0.24
    elif n=='kneel': b=0.03+0.018*np.sin(2*np.pi*k/30); z=1.14-0.10*sm(u); sk=0.26
    elif n=='eyes': b=0.02+0.08*u; z=1.04+0.10*u*u; gain=0.62+0.50*sm(u); sk=0.07
    elif n=='faceoff': b=0.0+0.05*u; z=1.04+0.03*u; sk=0.26; X,Y=np.mgrid[0:1,0:W][1].astype(np.float32),None; q=10*sm(u)*np.sin(np.pi*(X/W-0.5))*(np.abs(X/W-0.5)>0.02); mx=np.repeat(X+q,H,0); my=np.repeat(np.arange(H,dtype=np.float32)[:,None],W,1); y=cv2.remap(y,mx.astype(np.float32),my,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REFLECT)
    elif n=='victory': e=np.exp(-k/7); b=0.03+0.07*u+0.02*np.sin(2*np.pi*k/12); z=1.05+0.04*u; hx*=1+3*e; hy*=1+3*e; gain=1+0.16*np.exp(-(k%12)/3.0); post=embers(f,5,140,amt=0.95); sk=0.18
    elif n=='shock': b=0.03+0.12*u; X=np.arange(W,dtype=np.float32)[None,:,None]/W; gain=1+0.55*np.exp(-((X-(-0.2+1.5*u))/0.28)**2)*np.array((1.0,0.80,0.45),np.float32); sk=0.14
    if n=='eyes':                # the golden cell lights up in his eyes
        g=np.clip((k-9)/7,0,1); g=g*g*(3-2*g); X,Y=np.meshgrid(np.arange(W,dtype=np.float32),np.arange(H,dtype=np.float32)); m=0; hl=0
        for ex,ey,w in ((329,738,0.75),(828,738,1.0)): d=((X-ex)/78)**2+((Y-ey)/62)**2; m=m+np.exp(-d**2); hl=hl+w*np.exp(-(((X-ex)/210)**2+((Y-ey)/120)**2))
        m=np.clip(m,0,1)[...,None]; gold=np.array((1.0,0.72,0.22),np.float32); y=y*(1-m)+y*m*(0.22+1.75*g); y=y+hl[...,None]*gold*0.13*g+m*np.clip(y[...,:1]-y[...,2:],0,1)*gold*0.9*g
    if n=='sprint2': y=1-(1-np.clip(y,0,1))*(1-corridor(k))
    if pre: y=speed(y,pre,cx,cy)
    y=bulge(y,b,cx,cy); y=cam2(y,z,dx+hx,dy+hy,rot+hr)*gain
    s=smoke(f*1.0,seed%17,COLOR.get(n,(.8,.85,1)),sk)
    if n in BODY: mx,my,mw,mh=BODY[n]; X,Y=np.meshgrid(np.arange(W,dtype=np.float32)/W,np.arange(H,dtype=np.float32)/H); s=s*(1-0.92*np.exp(-(((X-mx)/mw)**4+((Y-my)/mh)**4)))[...,None]      # smoke stays behind him
    y=1-(1-np.clip(y,0,1))*(1-np.clip(s,0,1))
    if post is not None: y=1-(1-np.clip(y,0,1))*(1-np.clip(post,0,1))
    return y*(1+0.030*np.sin(f*1.7+seed)+0.02*np.sin(f*4.1))
