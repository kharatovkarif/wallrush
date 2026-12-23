"""tiny clean-ups and coloured stage light on the stills (fictional people, no real person)"""
import cv2,numpy as np,sys
def lin(x): return (x.astype(np.float32)/255)**2.2
def out(x): return (np.clip(x,0,1)**(1/2.2)*255+.5).astype(np.uint8)
def tint(a,col,amount,keep=0.25):
    """relight with one colour: keep luminance and shape, swap the hue of the light"""
    l=(a*np.array([0.11,0.59,0.30],np.float32)).sum(-1,keepdims=True); c=np.array(col[::-1],np.float32); c=c/ (c*np.array([0.11,0.59,0.30],np.float32)).sum(); c=np.minimum(c,6.0)
    t=l*c*(1-keep)+a*keep; return a*(1-amount)+t*amount
def faceoff(src='img/faceoff_704_7.png',dst='img/faceoff_fix.png'):
    im=cv2.imread(src); m=np.zeros(im.shape[:2],np.uint8); cv2.ellipse(m,(280,614),(12,22),0,0,360,255,-1); im=cv2.inpaint(im,m,5,cv2.INPAINT_TELEA)
    m[:]=0; cv2.rectangle(m,(618,1150),(660,1280),255,-1); cv2.rectangle(m,(60,1210),(84,1280),255,-1); im=cv2.inpaint(im,m,5,cv2.INPAINT_TELEA)
    a=lin(im); h,w=a.shape[:2]; x=np.linspace(0,1,w,dtype=np.float32)[None,:,None]
    k=1/(1+np.exp((x-0.50)*22)); blue=tint(a,(0.05,0.24,1.0),0.74,0.30)*1.10; red=tint(a,(1.0,0.05,0.05),0.74,0.30)*1.05; b=blue*k+red*(1-k)
    y=np.linspace(0,1,h,dtype=np.float32)[:,None,None]; b=b*(1-0.75*np.clip((y-0.42)/0.45,0,1)); b=b*1.25
    o=out(b); c=o[24:24+1056,62:62+581]; cv2.imwrite(dst,cv2.resize(c,(704,1280),interpolation=cv2.INTER_LANCZOS4)); return dst

def blue(src='img/blue_ecu_704_11.png',dst='img/blue_fix.png'):
    a=lin(cv2.imread(src)); b=tint(a,(0.04,0.22,1.0),0.80,0.26); b=b*1.15; h,w=a.shape[:2]; y=np.linspace(0,1,h,dtype=np.float32)[:,None,None]; b*=1-0.6*np.clip((y-0.62)/0.35,0,1); cv2.imwrite(dst,out(b)); return dst
def eyes0(src='img/blue_ecu_704_7.png',dst='img/eyes0_fix.png'): return blue(src,dst)
def crop(a,cx,cy,z):
    h,w=a.shape[:2]; cw,ch=w/z,w/z*1280/704; ch=min(ch,h); cw=ch*704/1280; x=min(max(0,cx*w-cw/2),w-cw); y=min(max(0,cy*h-ch/2),h-ch); return cv2.resize(a[int(y):int(y+ch),int(x):int(x+cw)],(704,1280),interpolation=cv2.INTER_LANCZOS4)
def red(src='img/red_704_11.png',dst='img/red_fix.png'):
    a=lin(crop(cv2.imread(src),0.52,0.34,1.28)); b=tint(a,(1.0,0.035,0.04),0.72,0.30)*1.12; cv2.imwrite(dst,out(b)); return dst
def yellow(src='img/yellow_608_11.png',dst='img/yellow_fix.png'):
    a=lin(crop(cv2.imread(src),0.52,0.33,1.30)); b=tint(a,(1.0,0.58,0.03),0.70,0.34)*1.18; cv2.imwrite(dst,out(b)); return dst
def green(src='img/green_608_11.png',dst='img/green_fix.png'):
    a=lin(crop(cv2.imread(src),0.50,0.34,1.30)); b=tint(a,(0.05,1.0,0.20),0.66,0.34)*1.12; cv2.imwrite(dst,out(b)); return dst
def neon(a,pts,col,w=3.0,core=3.2,gl=1.5):
    """bright tube along a line, with its glow, added in linear light"""
    h,wd=a.shape[:2]; m=np.zeros((h,wd),np.float32); p=(np.array(pts,np.float32)*16).astype(np.int32); cv2.polylines(m,[p],False,1.0,max(1,int(round(w))),cv2.LINE_AA,4); c=np.array(col[::-1],np.float32)
    m=cv2.GaussianBlur(m,(0,0),0.8); return a+m[...,None]*(c*0.6+0.4)*core+(cv2.GaussianBlur(m,(0,0),7)*2.2+cv2.GaussianBlur(m,(0,0),26)*4.0)[...,None]*c*gl
def wall(src='img/wall_608_11.png',dst='img/wall_fix.png'):
    a=lin(cv2.imread(src)); b=neon(a,[(86,795),(130,43),(473,43),(517,795)],(1.0,0.10,0.09)); cv2.imwrite(dst,out(b*1.05)); return dst
def sat(a,k): l=(a*np.array([0.11,0.59,0.30],np.float32)).sum(-1,keepdims=True); return np.maximum(0,l+(a-l)*k)
def kneel(src='img/kneel_608_11.png',dst='img/kneel_fix.png'):
    a=lin(cv2.imread(src)); h,w=a.shape[:2]; y=np.arange(h,dtype=np.float32)[:,None,None]; up=np.clip((420-y)/120,0,1); b=sat(a,1.45)*(1+0.12*up); X,Y=np.meshgrid(np.arange(w,dtype=np.float32),np.arange(h,dtype=np.float32))
    man=np.exp(-(((X-312)/190)**4+((Y-690)/250)**4))[...,None]; b=b*(1-man)+(tint(a,(0.10,0.34,1.0),0.62,0.35)*1.75)*man
    R,G,Yl,B=(1.0,0.10,0.09),(0.10,1.0,0.32),(1.0,0.66,0.10),(0.16,0.42,1.0)
    b=neon(b,[(0,398),(157,352),(140,0)],R,3,2.2,0.9); b=neon(b,[(163,0),(163,335),(450,335),(451,0)],Yl,2.4,1.6,0.6); b=neon(b,[(608,396),(456,352),(473,0)],G,3,2.2,0.9)
    for q in ([(162,727),(133,727),(56,984),(560,984),(485,727),(460,727)],): b=neon(b,q,B,3.4,2.6,1.25)
    cv2.imwrite(dst,out(b)); return dst
def victory(src='img/victory_608_11.png',dst='img/victory_fix.png'):
    im=cv2.imread(src); a=lin(crop(im,0.52,0.30,1.27)); h,w=a.shape[:2]; X,Y=np.meshgrid(np.arange(w,dtype=np.float32)/w,np.arange(h,dtype=np.float32)/h)
    b=sat(a,1.28)*1.12; g=np.exp(-(((X-0.5)/0.42)**2+((Y-0.24)/0.26)**2))[...,None]; b=b+b*g*np.array((0.10,0.42,0.80),np.float32)*0.55+g*np.array((0.02,0.12,0.26),np.float32)*0.30          # the gold light blooms
    side=np.clip((np.abs(X-0.5)-0.26)/0.24,0,1)[...,None]*np.clip((Y-0.30)/0.2,0,1)[...,None]; b=b*(1-side*0.55)+tint(b,(0.12,0.38,1.0),0.75,0.3)*side*0.75; cv2.imwrite(dst,out(b)); return dst
def walkout(src='img/walkout_608_11.png',dst='img/walkout_fix.png'):
    a=lin(cv2.imread(src)); h,w=a.shape[:2]; X,Y=np.meshgrid(np.arange(w,dtype=np.float32)/w,np.arange(h,dtype=np.float32)/h); l=a.mean(-1,keepdims=True); hi=np.clip((l-0.05)/0.4,0,1)
    b=a*(1-hi*0.85)+(tint(a,(1.0,0.60,0.16),0.9,0.25))*hi*0.85; b=b+(cv2.GaussianBlur(b*hi,(0,0),30)*0.55+cv2.GaussianBlur(b*hi,(0,0),9)*0.25); sh=1-hi; b=b*hi+(tint(b,(0.16,0.34,0.9),0.45,0.4))*sh          # gold ahead, cold blue in the shadows
    b=b*(1-0.35*np.clip((Y-0.55)/0.4,0,1)[...,None]); cv2.imwrite(dst,out(sat(b,1.12))); return dst
def leap(src='img/leap_608_11.png',dst='img/leap_fix.png'):
    im=cv2.imread(src); m=np.zeros(im.shape[:2],np.uint8); cv2.ellipse(m,(420,673),(7,11),0,0,360,255,-1); cv2.ellipse(m,(469,659),(6,8),0,0,360,255,-1); im=cv2.inpaint(im,m,4,cv2.INPAINT_TELEA)
    a=lin(im); l=a.mean(-1,keepdims=True); hi=np.clip((l-0.08)/0.4,0,1); b=sat(a,1.35); b=b*(1-hi*0.6)+tint(b,(1.0,0.62,0.18),0.8,0.3)*hi*0.6; b=b*1.10+cv2.GaussianBlur(b*hi,(0,0),22)*0.45; cv2.imwrite(dst,out(b)); return dst
def shock(src='img/red_704_11.png',dst='img/shock_fix.png'):
    a=lin(crop(cv2.imread(src),0.515,0.265,1.80)); h,w=a.shape[:2]; x=np.linspace(0,1,w,dtype=np.float32)[None,:,None]; r=tint(a,(1.0,0.035,0.04),0.80,0.25); g=tint(a,(1.0,0.60,0.16),0.70,0.35)*1.35; k=1/(1+np.exp((x-0.56)*12)); cv2.imwrite(dst,out(g*k+r*(1-k))); return dst
def sprint2(src='img/sprint2_608_11.png',dst='img/sprint2_fix.png'):
    a=lin(cv2.imread(src)); h,w=a.shape[:2]; X,Y=np.meshgrid(np.arange(w,dtype=np.float32),np.arange(h,dtype=np.float32)); b=sat(a,1.7)*1.15
    # the lamps go out, the golden cell burns at the end of the corridor
    lamp=np.clip(1-np.abs(X-298)/16,0,1)*np.clip((236-Y)/12,0,1); b=b*(1-lamp[...,None]*0.93)
    g=np.exp(-(((X-302)/120)**2+((Y-330)/150)**2))[...,None]; gold=np.array((0.10,0.52,1.0),np.float32); man=np.clip(1-np.clip((a.mean(-1,keepdims=True)-0.012)/0.05,0,1),0,1); b=b+g*gold*(0.75*(1-man*0.92))*(0.35+3.0*np.clip(a.mean(-1,keepdims=True),0,0.5))
    R,G,B,O=(1.0,0.10,0.09),(0.10,1.0,0.32),(0.16,0.42,1.0),(1.0,0.66,0.18)
    b=neon(b,[(0,822),(188,624),(188,250),(72,0)],R,3,2.0,0.8); b=neon(b,[(608,806),(416,624),(416,250),(528,0)],G,3,2.0,0.8)
    for q in ([(236,655),(86,1088)],[(376,655),(545,1088)]): b=neon(b,q,B,2.2,1.5,0.8)
    cv2.imwrite(dst,out(b)); return dst
def feet(src='img/feet_608_11.png',dst='img/feet_fix.png'):
    im=cv2.imread(src); m=np.zeros(im.shape[:2],np.uint8); cv2.ellipse(m,(379,587),(12,12),0,0,360,255,-1); im=cv2.inpaint(im,m,4,cv2.INPAINT_TELEA); a=lin(im)      # nothing that could be read as a brand mark
    k=np.zeros(im.shape[:2],np.float32); cv2.fillPoly(k,[np.array(q,np.int32) for q in ([(328,734),(394,734),(394,752),(352,768),(328,766)],[(446,730),(488,738),(488,764),(446,752)])],1.0); k=cv2.GaussianBlur(k,(0,0),1.6)[...,None]; l=a.mean(-1,keepdims=True); a=a*(1-k)+np.minimum(a,a*0.022/np.maximum(l,0.022))*k; h,w=a.shape[:2]; X,Y=np.meshgrid(np.arange(w,dtype=np.float32),np.arange(h,dtype=np.float32)); up=np.clip((430-Y)/330,0,1)[...,None]; b=a*(1-0.92*up); r=np.clip((X-400)/80,0,1)*np.clip((470-Y)/60,0,1); b=b*(1-0.85*r[...,None])
    b=b*0.35+tint(b,(0.10,0.36,1.0),0.75,0.35)*0.95; B=(0.14,0.50,1.0)
    for q,t in (([(162,696),(100,880),(24,1088)],5),([(306,752),(311,880),(316,1088)],6),([(0,884),(608,882)],3),([(0,801),(608,797)],2),([(0,743),(276,741)],1.6),([(484,738),(608,738)],1.6)): b=neon(b,q,B,t,1.4,0.85)
    cv2.imwrite(dst,out(sat(b,1.1)*1.15)); return dst
if __name__=='__main__': print(globals()[sys.argv[1]](*sys.argv[2:]))
