"""the sound: original music + public-domain effects, every move on the board has its own hit"""
import numpy as np,soundfile as sf,json,sys
from scipy.signal import butter,sosfilt,fftconvolve,resample_poly
from cut import S,T,T0,LOGO,END
SR=48000; FPS=24; N=int((END/FPS)*SR); fr=lambda f:int(round(f/FPS*SR)); rng=np.random.default_rng(3)
KIT='/tmp/claude-0/s/330960108614/scratchpad/vk/.claude/skills/meme-reels/sfx/'
def rd(p):
    x,sr=sf.read(p,dtype='float32',always_2d=True); x=x[:,:2] if x.shape[1]>1 else np.repeat(x,2,1); assert sr==SR; return x
FX={n:rd(f'fs/{n}.wav') for n in 'heart hit1 hits hit2 boom punch metal smash1 smash3 braam braam2 braam3 drop riser rev crowd wh1 wh2 wh3 puddle bell1 bell2'.split()}
KT={n:rd(KIT+n+'.wav') for n in 'crowd impact move ooh riser whoosh win'.split()}
def cut(x,a,b=None,fi=0.003,fo=0.05):
    y=x[int(a*SR):int(b*SR) if b else None].copy(); i,o=int(fi*SR),min(int(fo*SR),len(y)//2)
    if i: y[:i]*=np.linspace(0,1,i)[:,None]
    if o: y[-o:]*=np.linspace(1,0,o)[:,None]**1.5
    return y
def pitch(x,semi):
    r=2**(semi/12); n=int(len(x)/r); t=np.arange(n)*r; i=t.astype(int).clip(0,len(x)-2); w=(t-i)[:,None]; return (x[i]*(1-w)+x[i+1]*w).astype(np.float32)
def filt(x,kind,f,order=2): return sosfilt(butter(order,f,kind,fs=SR,output='sos'),x,axis=0).astype(np.float32)
BUS={k:np.zeros((N+SR*6,2),np.float32) for k in('music','fx','move','low')}
def put(bus,x,f,g=1.0,pan=0.0,sync=0.0,sec=None):
    """x is placed so that its moment 'sync' (seconds) falls on frame f"""
    i=fr(f)-int(sync*SR) if sec is None else int(sec*SR)-int(sync*SR); a=0
    if i<0: a=-i; i=0
    y=x[a:a+len(BUS[bus])-i]; p=np.array([min(1,1-pan),min(1,1+pan)],np.float32); BUS[bus][i:i+len(y)]+=y*g*p
def ir(sec,lp=5000,seed=0):
    r=np.random.default_rng(seed); n=int(sec*SR); t=np.arange(n)/SR; x=r.normal(0,1,(n,2)).astype(np.float32)*np.exp(-t*6.9/sec)[:,None]; x[:int(.012*SR)]*=0.2; x=filt(x,'low',lp); x=filt(x,'high',140); return x/np.sqrt((x**2).sum(0).max())
HALL=ir(3.2,4200,1); ROOM=ir(1.1,6000,2)
def verb(x,imp,wet,tail=None): y=np.stack([fftconvolve(np.pad(x[:,c],(0,len(imp))),imp[:,c])[:len(x)+len(imp)] for c in(0,1)],1).astype(np.float32); y*=wet; y[:len(x)]+=x; return y
def sub(f0,f1,sec,drive=2.0): n=int(sec*SR); t=np.arange(n)/SR; f=f1+(f0-f1)*np.exp(-t*9/sec*1.3); p=2*np.pi*np.cumsum(f)/SR; y=np.tanh(np.sin(p)*drive)*np.exp(-t*4.2/sec)*np.minimum(1,t/0.004); return np.repeat(y[:,None],2,1).astype(np.float32)
norm=lambda x,p=0.9:x*(p/(np.abs(x).max()+1e-9))
def strike(x,q=0.6):
    """seconds from the start of a sample to the moment it really hits"""
    e=np.abs(x[:int(.6*SR)]).max(1); return max(0.0,np.argmax(e>q*e.max())/SR-0.003)
def dry(x,sec,sh=1.4):
    """only the hit itself: starts on the strike, dies within sec"""
    i=int(strike(x)*SR); y=x[i:i+int(sec*SR)].copy(); y[:96]*=np.linspace(0,1,96)[:,None]; return norm(y*np.linspace(1,0,len(y))[:,None]**sh)
# ---------- building blocks
SLAM=[cut(FX['smash1'],1.90,4.6,fo=1.0),cut(FX['smash3'],0.98,3.6,fo=1.0),cut(FX['metal'],0.28,2.4,fo=0.8)]
BOOM=cut(FX['boom'],0.0,4.5,fo=2.0); HIT=cut(FX['hit2'],0.0,3.5,fo=1.6); PUN=cut(FX['punch'],0.0,2.6,fo=1.4); DROP=cut(FX['drop'],0.30,4.2,fo=1.6)
KNOCK=dry(cut(KT['impact'],0.12,0.62),0.30)
HB=[cut(FX['heart'],0.05,0.40,fo=0.1),cut(FX['heart'],0.44,0.95,fo=0.2)]
def heart(f,g=1.0): 
    for k,(x,d) in enumerate(zip(HB,(0,0.24))): put('low',filt(norm(x,0.9),'low',900)+0.0,f+d*FPS,g*(1,0.85)[k])
    put('low',sub(62,44,0.26,1.4),f,g*0.55); put('low',sub(58,40,0.30,1.4),f+0.24*FPS,g*0.48)
def bigslam(f,which=0,g=1.0,pan=0.0,subg=0.9):
    put('move',verb(norm(SLAM[which%3]),HALL,0.35),f,0.85*g,pan,sync=strike(SLAM[which%3])); put('move',norm(PUN),f,0.45*g,pan*0.5); put('low',sub(96,34,1.1,2.4),f,0.75*g*subg); put('move',norm(KT['impact']),f,0.5*g,pan,sync=0.20)
def suck(f,sec=0.55,g=0.5):
    x=norm(FX['rev']); put('fx',cut(x,2.2-sec,2.24,fi=0.08,fo=0.02),f,g,sync=sec)
STEP=norm(cut(KT['move'],0,0.40)); STEP_LOW=sub(120,58,0.16,1.6)
def step(f,who=0,semi=0.0,g=1.0,pan=0.0):
    put('move',verb(pitch(STEP,semi+(0 if who==0 else -5)),ROOM,0.22),f,(0.62 if who==0 else 0.52)*g,pan); put('low',STEP_LOW,f,(0.42 if who==0 else 0.25)*g)
def bell(f,semi,g=0.4,pan=0.0): put('fx',verb(pitch(norm(FX['bell1']),semi),HALL,0.55),f,g,pan)
# ---------- moves on the board, taken from the shots themselves

MAZE_F=[6+3*i for i in range(12)]+[42+2*i for i in range(12)]; LOG=json.load(open('game.json'))['log']
MOVES={'red':[(7,'s',0),(17,'s',0),(24,'W',1)],'yellow':[(6,'W',2)],'green':[(6,'W',3)],
 'maze':[(f,'s' if m['type']=='pawn' else 'w',m['p'],m['c']) for f,m in zip(MAZE_F,LOG[8:32])],
 'run':[(9+6*i,'s',0) for i in range(5)]+[(12+6*i,'s',1) for i in range(4)],
 'jump':[(6,'s',1),(9,'J',0)],'chase':[(9+7*i,'s',0) for i in range(4)]+[(13+7*i,'s',1) for i in range(4)],
 'finish':[(7,'s',0),(14,'s',0),(24,'G',0)]+[(7+6*i,'s',1) for i in range(3)]}
def choke(f,k,ms=5):
    """everything still ringing on the move track steps back, so the new hit is heard on its own"""
    i=fr(f); n=int(ms/1000*SR); BUS['move'][i-n:i]*=np.linspace(1,k,n)[:,None].astype(np.float32); BUS['move'][i:]*=k
def moves():
    """(global frame, kind, player, extra) of every move that is on screen"""
    out=[]
    for s in S:
        k,_,n=s['src'].partition(':')
        if k!='3d': continue
        for m in MOVES.get(n,[]):
            if s['a']<=m[0]<s['a']+s['n']: out.append((s['at']+m[0]-s['a'],*m[1:]))
    return sorted(out,key=lambda x:x[0])
def at(src,k=0): return [s['at'] for s in S if s['src']==src][k]
def lufs(x):
    """integrated loudness, ITU-R BS.1770"""
    b1,a1=[1.53512485958697,-2.69169618940638,1.19839281085285],[1.0,-1.69065929318241,0.73248077421585]; b2,a2=[1.0,-2.0,1.0],[1.0,-1.99004745483398,0.99007225036621]
    from scipy.signal import lfilter
    y=lfilter(b2,a2,lfilter(b1,a1,x,axis=0),axis=0); n=int(.4*SR); h=int(.1*SR); p=np.array([(y[i:i+n]**2).mean(0).sum() for i in range(0,len(y)-n,h)]); l=-0.691+10*np.log10(p+1e-12); g=p[l>-70]; t=-0.691+10*np.log10(g.mean())-10; return -0.691+10*np.log10(p[l>max(-70,t)].mean())
def pitch_of(x,a,b,lo=28,hi=220):
    y=x[int(a*SR):int(b*SR)].mean(1); n=2**19; F=np.abs(np.fft.rfft(y*np.hanning(len(y)),n)); f=np.fft.rfftfreq(n,1/SR); s=np.zeros_like(F); 
    m=(f>lo)&(f<hi); i=np.where(m)[0]; h=np.array([sum(F[min(len(F)-1,j*k)]/k**0.5 for k in(1,2,3,4)) for j in i]); return f[i[h.argmax()]]
def to_note(x,a,b,target=36.708):
    f=pitch_of(x,a,b); s=12*np.log2(target/f); s=(s+6)%12-6; return pitch(x,s),round(float(f),1),round(float(s),1)
if __name__=='__main__':
    M=rd('mus/drop_1.wav'); M=M/np.abs(M).max(); OFF=0.02            # its beats sit 20 ms late
    D=T0/FPS
    # ---- music: quiet half, dead stop, breath in, drop, final hit
    a=cut(M,OFF,384/FPS+OFF,fi=0.01,fo=0.03); g=np.interp(np.arange(len(a))/SR,[0,4,8,13,16],[5.0,5.6,6.2,7.0,8.5])[:,None].astype(np.float32); a=np.tanh(a*g*1.0)*0.9; put('music',verb(a,HALL,0.22),0,0.62)
    r=cut(M,13.4+OFF,16.0+OFF,fi=0.6,fo=0.01); put('music',filt(np.tanh(r*9),'high',160)*np.linspace(0.15,1,len(r))[:,None].astype(np.float32),T0,0.55,sync=len(r)/SR)
    n1=14.0; b=cut(M,16.0+OFF,16.0+n1+OFF,fi=0.001,fo=0.02)
    j0,j1=(T0+104)/FPS-D,(T0+144)/FPS-D; t=np.arange(len(b))/SR; w=np.interp(t,[j0-0.02,j0+0.12,j1-0.04,j1],[0,1,1,0])[:,None].astype(np.float32); muff=filt(filt(b,'low',320),'low',320)*1.15; b=b*(1-w)+muff*w      # the air goes out of the music while the ball flies
    put('music',b,T0,0.80); put('music',cut(M,32.0+OFF,36.5,fi=0.002,fo=1.5),T0+336,0.95)
    # ---- low bed under the quiet half
    br,f1,s1=to_note(FX['braam'],0.5,5.0); br2,f2,s2=to_note(FX['braam2'],0.4,2.5); br3,f3,s3=to_note(FX['braam3'],0.9,4.0); print('braams tuned to D from',f1,f2,f3,'by',s1,s2,s3)
    put('fx',filt(cut(br,0,9,fi=1.6,fo=3.5),'low',240),0,0.42); put('fx',filt(cut(br,0,8,fo=3.0),'low',1300),132,0.40); put('fx',filt(cut(br,0,7,fi=0.5,fo=3),'low',300),232,0.50); put('fx',filt(cut(br,0,9,fi=1.2,fo=4),'low',210),400,0.42)
    for f,g in ((4,.8),(28,.8),(52,.7),(140,.9),(164,.95)): heart(f,g)
    # ---- intro hits
    ig=at('3d:goal')+10; put('fx',verb(norm(SLAM[2]),HALL,0.6),ig,0.34,sync=strike(SLAM[2])); put('low',sub(80,38,0.9),ig,0.45); put('fx',norm(cut(FX['wh1'],0,1.7)),ig,0.16,sync=0.62)
    put('fx',norm(HIT),60,0.42); put('low',sub(74,36,1.0),60,0.5)
    for k,(f,p) in enumerate(((96,-.25),(108,.25),(120,0))): put('fx',verb(norm(PUN),HALL,0.30),f,0.62,p); put('fx',norm(br2[int(.18*SR):int(1.3*SR)]*np.linspace(1,0,int(1.3*SR)-int(.18*SR))[:,None]**1.3),f,0.42,p); put('low',sub(92,36,0.55),f,0.62)
    put('fx',verb(norm(BOOM),HALL,0.25),132,0.55); put('low',sub(84,33,1.3),132,0.65); put('fx',norm(cut(FX['wh1'],0,1.7)),180,0.42,sync=0.62); put('fx',norm(PUN),180,0.40)
    # ---- every move on the board
    mv=moves(); bs=at('3d:maze'); cnt={}
    for f,k,p,*e in mv:
        cnt[(k,p)]=cnt.get((k,p),0)+1
        if bs<=f<bs+84: choke(f,0.16)
        elif f>=T0: choke(f,0.45)
        if k=='s': step(f,p,semi=0 if f<T0 else 2*(cnt[(k,p)]%3),g=(2.6 if bs<=f<bs+84 else 2.6) if f<T0 else (2.1 if f>=T0+216 else 1.9))
        elif k=='W': suck(f,0.5,0.30); bigslam(f,which=p-1,g=1.05,pan=(0,0,.25,-.25)[p]); put('fx',norm(br3[int(.70*SR):int(2.6*SR)]*np.linspace(1,0,int(2.6*SR)-int(.70*SR))[:,None]),f,0.34)
        elif k=='w':
            u=(f-bs-6)/58; pan=(e[0]-4.5)/9; x=pitch(dry(SLAM[(p+e[0])%3],0.34),(-3,0,2,4)[p]+3*u); put('move',verb(x,ROOM,0.10),f,0.62+0.24*u,pan); put('move',pitch(KNOCK,(0,3,5,7)[p]+3*u),f,0.42+0.16*u,pan); put('low',sub(105,52,0.16,2.0),f,0.30+0.25*u)
        elif k=='J': step(f,0,3,2.6); put('fx',norm(cut(FX['wh2'],2.41,4.2,fi=.3,fo=.6)),f+16,0.50,sync=0.50); put('fx',norm(KT['whoosh']),f+8,0.42,sync=0.28)       # the air moves after the push, not over it
        elif k=='G': pass
    stop=384; put('fx',verb(norm(BOOM),HALL,0.5),stop,0.62); put('low',sub(88,30,2.0),stop,0.8)
    # ---- quiet: a heart, one rule
    ru=[t['at'] for t in T if t['st']=='quiet'][0]-8
    for f,g in ((412,.75),(440,.7),(ru+10,.95),(ru+34,.95),(at('vid:eyes')+10,.9)): heart(f,g)
    put('low',sub(60,36,1.2,1.3),ru+8,0.30)
    # ---- the golden way: one note per cell, D minor pentatonic going up
    pa=at('3d:path'); sc=[0,3,5,7,10]; base=12*np.log2(293.66/pitch_of(FX['bell1'],0.02,0.9,200,4000)); base=(base+6)%12-6
    for i in range(15): bell(pa+14+2*i,base+sc[i%5]+12*(i//5)-12,0.16+0.012*i,pan=0.5*np.sin(i))
    put('fx',norm(cut(FX['riser'],4.4,8.36,fi=1.8,fo=0.02)),T0,0.42,sync=3.96)
    # ---- the drop
    put('fx',verb(norm(BOOM),HALL,0.3),T0,0.85); put('fx',norm(SLAM[0]),T0,0.45,sync=strike(SLAM[0])); put('low',sub(110,30,1.8,2.6),T0,0.85); put('fx',norm(DROP),T0,0.30)
    cr=norm(FX['crowd'],1.0); put('fx',cut(cr,8.0,12.0,fi=0.05,fo=2.8),T0,0.34)
    W1=norm(cut(FX['wh1'],0,1.7))
    for src in ('vid:sprint2','3d:run','vid:feet','3d:chase'): put('fx',W1,at(src),0.34,sync=0.62)
    put('fx',W1,at('vid:sprint2',1),0.34,sync=0.62); put('fx',norm(FX['puddle'][int(1.72*SR):int(2.6*SR)]),at('vid:feet')+2,0.55); put('fx',norm(cut(FX['puddle'],2.38,2.62,fo=0.12)),at('vid:feet')+8,0.45)
    for k in range(4): put('fx',norm(FX['puddle'][int(1.72*SR):int(2.2*SR)]),at('vid:sprint2')+3+6*k,0.22,pan=(-.3,.3)[k%2])
    ld=T0+144; put('move',verb(norm(PUN),HALL,0.35),ld,0.75); put('move',norm(SLAM[1]),ld,0.45,sync=strike(SLAM[1])); put('low',sub(100,32,1.2,2.4),ld,0.85); put('fx',norm(HIT),ld,0.35)
    put('fx',norm(KT['ooh']),at('vid:shock')+4,0.50,sync=0.43)
    go=T0+240; suck(go,0.45,0.5); put('move',verb(norm(BOOM),HALL,0.35),go,0.95); put('move',norm(PUN),go,0.55); put('low',sub(120,28,2.2,2.6),go,1.0)
    for i,s in enumerate((0,7,12,15,19,24)): bell(go+i*1.0,base+s-12,0.24,pan=0.6*np.sin(i*2))
    put('fx',cut(cr,15.6,19.2,fi=0.10,fo=1.4),go,0.62); put('fx',cut(cr,8.0,12.5,fi=0.4,fo=2.5),go+24,0.42)
    # ---- three walls become the logo
    for i,(f,g) in enumerate(((LOGO+6,.70),(LOGO+18,.80),(LOGO+30,1.1))): put('fx',verb(norm(SLAM[(2,1,0)[i]]),HALL,0.35),f,0.75*g,(-.2,.2,0)[i],sync=strike(SLAM[(2,1,0)[i]])); put('low',sub(100,30,(0.5,0.5,2.4)[i],2.4),f,0.85*g)
    put('fx',verb(norm(BOOM),HALL,0.5),LOGO+30,0.75); put('fx',filt(cut(br3,0.70,7.0,fo=3.5),'low',2600),LOGO+30,0.42)
    # ---- desk: music steps back for the hits, one gentle limiter
    fx=BUS['fx']+BUS['move']*1.05; e=np.convolve(np.abs(BUS['move']+BUS['low']*0.5).max(1),np.ones(int(.03*SR))/int(.03*SR),'same'); d=1-np.clip(e*0.9,0,0.45); mus=BUS['music']*d[:,None]
    # ---- no move may drown: its hit against everything else, 60 ms after it lands
    A=filt(filt(BUS['move'][:N],'high',300),'low',9000); B=filt(filt((mus+BUS['fx'])[:N],'high',300),'low',9000); R=[]; Q=lambda n:round(float(20*np.log10(np.sqrt((filt(BUS[n][fr(678):fr(684)],'high',300)**2).mean())+1e-6)),1); print('at the jump',{n:Q(n) for n in('music','fx','move')})
    for f,k,p,*e in mv: i=fr(f); w=int(.06*SR); R.append((round(float(20*np.log10((np.sqrt((A[i:i+w]**2).mean())+1e-6)/(np.sqrt((B[i:i+w]**2).mean())+1e-6))),1),f,k,p))
    print('move against the rest, dB, weakest first:',sorted(R)[:12])
    x=mus+fx+filt(BUS['low'],'high',26)*0.85; x=x[:N]; f0=int(1.6*SR); x[-f0:]*=np.linspace(1,0,f0)[:,None]**1.2
    x=filt(x,'high',24); g=10**((-14.0-lufs(x))/20)
    for _ in range(5):
        y=x*g; pk=np.abs(y).max(1); win=int(.004*SR); from scipy.ndimage import maximum_filter1d,uniform_filter1d
        env=uniform_filter1d(maximum_filter1d(pk,win*2+1),win*2+1); gain=np.minimum(1,0.84/np.maximum(env,1e-6)); rel=gain.copy(); k=np.exp(-1/(0.09*SR)); 
        from scipy.signal import lfilter
        sm=1-lfilter([1-k],[1,-k],1-gain); gain=np.minimum(gain,sm); y=np.clip(y*gain[:,None],-0.93,0.93); l=lufs(y); g*=10**((-14.0-l)/20)
    sf.write('mix.wav',y,SR,subtype='PCM_24'); np.save('buses.npy',np.stack([np.abs(b[:N]).max(1)[:N//240*240].reshape(-1,240).max(1) for b in(BUS['music'],BUS['fx'],BUS['move'],BUS['low'])])); print('loudness',round(l,2),'peak',round(20*np.log10(np.abs(y).max()),2),'moves on screen',len(mv),{k:sum(1 for m in mv if m[1]==k) for k in 'sWwJG'},'length',round(len(y)/SR,2))
