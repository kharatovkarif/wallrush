"""big condensed type, cut hard on the beat"""
import numpy as np,cv2,functools
from PIL import Image,ImageDraw,ImageFont
from cut import T,LOGO,END,T0
W,H=1080,1920
F='fonts/SofiaSansExtraCondensed-900.ttf'; INT='/usr/share/fonts/opentype/inter/'
@functools.lru_cache(None)
def block(lines,maxw,maxsize,lead=0.80,track=0,same=True):
    """lines set to one common size, centred; returns alpha (float 0..1)"""
    s=maxsize
    while s>20:
        f=ImageFont.truetype(F,s); ws=[f.getlength(l)+track*(len(l)-1) for l in lines]
        if max(ws)<=maxw: break
        s-=4
    asc=f.getbbox('H')[3]-f.getbbox('H')[1]; top=f.getbbox('H')[1]; step=int(s*lead); w=int(max(ws))+120; h=step*(len(lines)-1)+asc+180
    im=Image.new('L',(w,h),0); d=ImageDraw.Draw(im)
    for i,l in enumerate(lines):
        x=(w-ws[i])/2; y=90-top+i*step
        if track:
            for ch in l: d.text((x,y),ch,font=f,fill=255); x+=f.getlength(ch)+track
        else: d.text((x,y),l,font=f,fill=255)
    return np.asarray(im,np.float32)/255
def paste(canvas,a,cx,cy,scale):
    """a scaled about its centre -> full frame alpha"""
    M=np.float32([[scale,0,cx-a.shape[1]*scale/2],[0,scale,cy-a.shape[0]*scale/2]])
    return np.maximum(canvas,cv2.warpAffine(a,M,(W,H),flags=cv2.INTER_LINEAR if scale>=1 else cv2.INTER_AREA))
STY={'slam':(880,520,0.80),'hero':(900,640,0.80),'fade':(880,420,0.82),'quiet':(700,190,0.92)}
def alpha(f,lang):
    """alpha of the type on frame f, plus its strength of drop shadow"""
    for t in T:
        if t['at']<=f<t['end']:
            k=f-t['at']; n=t['end']-t['at']; st=t['st']; mw,ms,ld=STY[st]; ms=t.get('ms',ms); a=block(tuple(t[lang]),mw,ms,ld+(0.11 if lang=='ru' else 0),track=6 if st=='quiet' else 0); c=np.zeros((H,W),np.float32); cy=H*t.get('y',0.47); op=1.0
            if st in('slam','hero'):
                z=1+0.26*max(0,1-k/3.0)**2+0.030*k/n; dx=dy=0
                if k<5: r=np.random.default_rng(t['at']*31+k); dx,dy=r.normal(0,9*(1-k/5),2)
                c=paste(c,a,W/2+dx,cy+dy,z)
                if k<2: c=np.clip(cv2.GaussianBlur(c,(0,0),7-3*k)*1.1,0,1)
                if n-k<=2: op=0.55 if n-k==1 else 1
            elif st=='fade': z=1+0.05*k/n; c=paste(c,a,W/2,cy,z); op=min(1,(k+1)/5)*min(1,(n-k)/4)
            else: z=1+0.03*k/n; c=paste(c,a,W/2,cy,z); op=min(1,(k+1)/7)*min(1,(n-k)/5)
            return c*op,0.55
    return None,0
def card(f,lang):
    """name, line and where to get it under the 3D logo"""
    k=f-(LOGO+30)
    if k<0: return None,0
    c=np.zeros((H,W),np.float32); e=lambda a,b: float(np.clip((k-a)/b,0,1)); out=lambda x:1-(1-x)**3
    def line(txt,font,size,y,a,b,track=0,rise=26,mx=930):
        t=e(a,b)
        if t<=0: return
        s=size
        while True:
            ft=ImageFont.truetype(font,s); w=sum(ft.getlength(ch) for ch in txt)+track*(len(txt)-1) if track else ft.getlength(txt)
            if w<=mx: break
            s-=2
        im=Image.new('L',(W,int(s*1.7)),0); d=ImageDraw.Draw(im); x=(W-w)/2
        if track:
            for ch in txt: d.text((x,s*0.2),ch,font=ft,fill=255); x+=ft.getlength(ch)+track
        else: d.text((x,s*0.2),txt,font=ft,fill=255)
        a_=np.asarray(im,np.float32)/255; yy=int(y+rise*(1-out(t))); h=a_.shape[0]; c[yy:yy+h]=np.maximum(c[yy:yy+h],a_*t)
    line('WallRush',INT+'InterDisplay-Black.otf' ,176,1010,0,6,rise=0)
    line({'en':'THERE IS ALWAYS A WAY.','ru':'ПУТЬ ЕСТЬ ВСЕГДА.'}[lang],F,104,1262,12,8)
    line({'en':'Free on Google Play','ru':'Бесплатно в Google Play'}[lang],INT+'Inter-SemiBold.otf',50,1440,26,8,mx=860)
    line('wallrush.online',INT+'Inter-SemiBold.otf',50,1512,32,8,mx=860)
    return c,0
def over(img,f,lang):
    a,sh=alpha(f,lang) if f<LOGO else card(f,lang)
    if a is None: return img
    x=img.astype(np.float32)
    if sh:
        s=cv2.resize(cv2.GaussianBlur(cv2.resize(a,(W//4,H//4),interpolation=cv2.INTER_AREA),(0,0),11),(W,H)); x*=(1-np.clip(s*1.25,0,1)*sh)[...,None]
    a=a[...,None]; return np.clip(x*(1-a)+248*a,0,255).astype(np.uint8)
if __name__=='__main__':
    import sys
    fs=[80,120,240,296,320,440,rule] if False else [80,120,250,296,320,440,490,T0+14,T0+70,T0+110,T0+190,T0+290,END-10]
    for lang in('en','ru'):
        row=[cv2.resize(over(np.full((H,W,3),38,np.uint8),f,lang),(216,384),interpolation=cv2.INTER_AREA) for f in fs]
        cv2.imwrite(f't_txt_{lang}.png',np.concatenate(row,1))
