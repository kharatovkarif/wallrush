"""puts the film together. usage: edit.py sheet f1,f2,.. out.png | edit.py part first last out  (writes out_en.mp4 and out_ru.mp4)"""
import sys,os,glob,subprocess,functools,numpy as np,cv2
from cut import S,T,T0,LOGO,END
from post import load,bloom,tone
from titles import over
from life import alive
cv2.setNumThreads(1); W,H=1080,1920
FL={'red':(1.0,0.10,0.10),'yellow':(1.0,0.72,0.10),'green':(0.15,1.0,0.35),'gold':(1.0,0.78,0.35),'white':(1,1,1)}
EXP={'goal':1.05,'red':0.95,'yellow':0.92,'green':0.95,'maze':1.0,'path':1.0,'run':1.0,'jump':1.05,'chase':0.95,'finish':0.85,'logo':1.0}
PICK=eval(open('pick.txt').read()) if os.path.exists('pick.txt') else {}
R3=os.environ.get('R3','r')
@functools.lru_cache(4)
def src3d(shot,i):
    fs=sorted(glob.glob(f'{R3}/{shot}/*.exr')); fn=f'{R3}/{shot}/{i:04d}.exr'
    if not os.path.exists(fn):
        if not fs: return np.zeros((H,W,3),np.float32)
        fn=min(fs,key=lambda p:abs(int(os.path.basename(p)[:4])-i))
    a=load(fn); y=tone(bloom(a,0.16,0.10),EXP.get(shot,1.0)); y=cv2.resize(y,(W,H),interpolation=cv2.INTER_CUBIC) if y.shape[1]!=W else y
    if a.shape[1]<W: b=cv2.GaussianBlur(y,(0,0),1.3); y=np.clip(y+(y-b)*0.55,0,1)
    return y.astype(np.float32)
STILL=set()
@functools.lru_cache(4)
def srcvid(n,i):
    d=PICK.get(n,n+'_1'); STILL.discard(n)
    for base in ('up','vid') if d else ():
        fs=sorted(glob.glob(f'{base}/{d}/*.png'))
        if fs: im=cv2.imread(fs[min(i,len(fs)-1)]); break
    else:
        STILL.add(n); c=[f for f in (f'up/{n}_still.png',f'img/{n}_fix.png',f'img/{n}_608_11.png',f'img/{n}_704_11.png',f'img/{n}_704_7.png',f'img/{n}_ecu_704_11.png',f'img/{n}_ecu_704_7.png') if os.path.exists(f)]
        if not c: 
            im=np.full((H,W,3),24,np.uint8); cv2.putText(im,n,(260,960),0,4,(200,200,200),8); 
        else: im=cv2.imread(c[0])
    y=cv2.resize(im,(W,H),interpolation=cv2.INTER_CUBIC if im.shape[1]<W else cv2.INTER_AREA)[...,::-1].astype(np.float32)/255
    return y
GR={}
def grade(y,n):
    """deep blacks, clear mids, a touch of colour in the shadows"""
    y=np.clip((y-0.018)/(1-0.018),0,1); y=y*y*(3-2*y)*0.42+y*0.58
    l=y.mean(-1,keepdims=True); y=np.clip(l+(y-l)*1.10,0,1); y=y+np.array([0.000,0.004,0.012],np.float32)*(1-l)
    return y
def warp(y,z,dx=0,dy=0,rot=0):
    if abs(z-1)<1e-4 and not dx and not dy and not rot: return y
    M=cv2.getRotationMatrix2D((W/2,H/2),rot,z); M[0,2]+=dx; M[1,2]+=dy
    return cv2.warpAffine(y,M,(W,H),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE if dy==LY else cv2.BORDER_REFLECT)
LY=-172          # the logo sits higher, the name goes under it
VG=None
def picture(f):
    global VG
    s=next(x for x in S if x['at']<=f<x['at']+x['n']); k=f-s['at']; kind,_,n=s['src'].partition(':'); u=k/max(1,s['n']-1)
    if kind=='blk': y=np.zeros((H,W,3),np.float32)
    elif kind=='3d': y=src3d(n,s['a']+k).copy()
    elif kind=='hold': y=warp(src3d(n,s['a']),1+0.018*(1-(1-u)**2),0,LY)
    else:
        y=grade(srcvid(n,int(s['a']+k*s.get('speed',1.0))),n)
        if n in STILL: y=alive(y,n,k,s['n'],f)
        if s.get('flip'): y=y[:,::-1].copy()
    z0,z1=s.get('zoom',(1,1)); z=z0+(z1-z0)*u; dx=0; dy=LY if kind=='3d' and n=='logo' else 0
    if s.get('punch') and k<6: z*=1+0.10*(1-k/6)**2
    if s.get('punch') and k<4: q=0.035*(1-k/4); y=(warp(y,z)+warp(y,z*(1+q))+warp(y,z*(1+2*q)))/3      # zoom blur on the hit
    else: y=warp(y,z,dx,dy)
    if s.get('punch') and k<3: y=y+cv2.GaussianBlur(y,(0,0),9)*0.35*(1-k/3)
    if s.get('flash') and k<4: c=np.array(FL[s['flash']],np.float32); y=y+(c*0.55+y*c*0.8)*(1-k/4)**1.6
    if s.get('fade') and k<s['fade']: y=y*((k+1)/s['fade'])**1.5
    if f>=END-14: y=y*max(0,(END-1-f)/14)
    if VG is None:
        Y,X=np.mgrid[0:H,0:W].astype(np.float32); VG=(1-0.30*np.clip(((X/W-.5)**2*1.0+(Y/H-.5)**2)*2,0,1)**1.4)[...,None]
    if kind!='hold': pass
    y=y*VG
    if kind!='blk': g=np.random.default_rng(f).normal(0,1,(H//2,W//2)).astype(np.float32); g=cv2.resize(g,(W,H),interpolation=cv2.INTER_LINEAR)[...,None]; y=y+g*0.030*(0.30+0.70*np.sqrt(np.clip(y.mean(-1,keepdims=True),0,1)))
    return (np.clip(y,0,1)*255+0.5).astype(np.uint8)
def final(f,lang,base=None):
    b=picture(f) if base is None else base
    if f>=END-14 and f>=LOGO: k=max(0,(END-1-f)/14); return (over(np.zeros_like(b),f,lang)*k+b*(1-0)).clip(0,255).astype(np.uint8) if False else (over((b/max(k,1e-3)).clip(0,255).astype(np.uint8),f,lang)*k).astype(np.uint8)
    return over(b,f,lang)
if __name__=='__main__':
    if sys.argv[1]=='sheet':
        fs=[int(x) for x in sys.argv[2].split(',')]; lang=sys.argv[4] if len(sys.argv)>4 else 'en'; sc=float(sys.argv[5]) if len(sys.argv)>5 else 0.22
        ims=[cv2.resize(final(f,lang),None,fx=sc,fy=sc,interpolation=cv2.INTER_AREA) for f in fs]; per=int(sys.argv[6]) if len(sys.argv)>6 else 9
        rows=[np.concatenate(ims[i:i+per]+[np.zeros_like(ims[0])]*(per-len(ims[i:i+per])),1) for i in range(0,len(ims),per)]; cv2.imwrite(sys.argv[3],np.concatenate(rows,0)[...,::-1])
    else:
        a,b,o=int(sys.argv[2]),int(sys.argv[3]),sys.argv[4]; P={}
        for l in('en','ru'): P[l]=subprocess.Popen(['ffmpeg','-y','-loglevel','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r','24','-i','-','-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-c:v','libx264','-preset','medium','-crf','16','-threads','1','-x264-params','open-gop=0:keyint=48','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',f'{o}_{l}.mp4'],stdin=subprocess.PIPE)
        for f in range(a,min(b,END)):
            base=picture(f)
            for l in P: P[l].stdin.write(final(f,l,base).tobytes())
        for l in P: P[l].stdin.close(); assert P[l].wait()==0
        print('part',a,b,'ok')
