"""clean 1.5x enlargement of the acted shots (Real-ESRGAN general, BSD-3)"""
import sys,glob,os,time,torch,cv2,numpy as np
import torch.nn as nn,torch.nn.functional as F
from safetensors.torch import load_file
torch.set_num_threads(int(os.environ.get('TH','4')))
class Net(nn.Module):
    def __init__(s,nf=64,nc=32,up=4):
        super().__init__(); b=[nn.Conv2d(3,nf,3,1,1),nn.PReLU(nf)]
        for _ in range(nc): b+=[nn.Conv2d(nf,nf,3,1,1),nn.PReLU(nf)]
        b+=[nn.Conv2d(nf,3*up*up,3,1,1)]; s.body=nn.ModuleList(b); s.up=up; s.ps=nn.PixelShuffle(up)
    def forward(s,x):
        o=x
        for l in s.body: o=l(o)
        return s.ps(o)+F.interpolate(x,scale_factor=s.up,mode='nearest')
sd=load_file('m/esr/model.safetensors'); sd={k.replace('params.',''):v for k,v in sd.items()}; net=Net(); print(net.load_state_dict(sd,strict=False)); net=net.eval().to(torch.bfloat16).to(memory_format=torch.channels_last)
def up(im,W=1080,H=1920,mixin=0.55):
    x=torch.from_numpy(im[...,::-1].copy()).permute(2,0,1)[None].float()/255
    with torch.inference_mode(): y=net(x.to(torch.bfloat16).to(memory_format=torch.channels_last)).float()
    y=F.interpolate(y,size=(H,W),mode='area')[0].clamp(0,1).permute(1,2,0).numpy()[...,::-1]*255; b=cv2.resize(im,(W,H),interpolation=cv2.INTER_CUBIC).astype(np.float32)
    return np.clip(y*mixin+b*(1-mixin),0,255).astype(np.uint8)          # half and half keeps real skin, not plastic
if sys.argv[1]=='stills':
    os.makedirs('up',exist_ok=True)
    for n in sys.argv[2:]:
        t=time.time(); cv2.imwrite(f'up/{n}_still.png',up(cv2.imread(f'img/{n}_fix.png'),mixin=0.6)); print(n,round(time.time()-t,1),flush=True)
    sys.exit()
for a in sys.argv[1:]:
    fs=[a] if a.endswith('.png') else sorted(glob.glob(f'vid/{a}/*.png')); out=f'up/{a}' if not a.endswith('.png') else None
    if out: os.makedirs(out,exist_ok=True)
    t=time.time(); n=0
    for f in fs:
        o=f'{out}/{os.path.basename(f)}' if out else 't_up.png'
        if out and os.path.exists(o): continue
        cv2.imwrite(o,up(cv2.imread(f))); n+=1
    print(a,n,'frames',round((time.time()-t)/max(1,n),2),'s each',flush=True)
