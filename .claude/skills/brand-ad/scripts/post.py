"""scene-linear picture -> film look (bloom, tone curve, grain)"""
import numpy as np, cv2, OpenEXR
def load(fn):
    with OpenEXR.File(fn) as f:
        ch=f.channels(); k='RGB' if 'RGB' in ch else None
        if k: a=ch[k].pixels
        else: a=np.stack([ch[c].pixels for c in 'RGB'],-1)
    return a.astype(np.float32)
def bloom(a,s=0.16,wide=0.10,clip=30):
    a=np.minimum(a,clip); h,w=a.shape[:2]; out=np.zeros_like(a); tot=0; cur=a
    for i,wt in enumerate((0.30,0.26,0.20,0.14,0.10,0.07)):
        cur=cv2.GaussianBlur(cv2.resize(cur,(max(4,cur.shape[1]//2),max(4,cur.shape[0]//2)),interpolation=cv2.INTER_AREA),(0,0),1.6); out+=wt*cv2.resize(cur,(w,h),interpolation=cv2.INTER_CUBIC); tot+=wt
    far=cv2.resize(cv2.GaussianBlur(cv2.resize(a,(w//16,h//16),interpolation=cv2.INTER_AREA),(0,0),w/16*0.16),(w,h),interpolation=cv2.INTER_CUBIC)
    return a*(1-s*0.6)+np.maximum(out,0)/tot*s*1.6+np.maximum(far,0)*wide
def tone(a,exp=1.0):
    a=np.maximum(a,0)*exp
    m=a.max(-1,keepdims=True); d=np.clip((m-3.0)/26,0,1)**0.8*0.5; a=a*(1-d)+m*d                 # very hot colours drift to white like film
    x=a; y=(x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14)                                                   # filmic curve
    return np.clip(y,0,1)**(1/2.2)
def finish(a,exp=1.0,vig=0.35,grain=0.018,seed=0,s=0.16,wide=0.10):
    y=tone(bloom(a,s,wide),exp); h,w=y.shape[:2]
    Y,X=np.mgrid[0:h,0:w].astype(np.float32); r=((X/w-.5)**2*1.1+(Y/h-.5)**2)*2; y=y*(1-vig*np.clip(r,0,1)[...,None]**1.4)
    if grain: g=np.random.default_rng(seed).normal(0,1,(h,w,1)).astype(np.float32); g=cv2.GaussianBlur(g,(0,0),0.7)[...,None]; y=y+g*grain*1.7*(0.35+0.65*np.sqrt(np.clip(y.mean(-1,keepdims=True),0,1)))
    return (np.clip(y,0,1)*255+0.5).astype(np.uint8)
