"""look at a track: loudness per beat, low/high energy, beat phase"""
import sys,numpy as np,soundfile as sf
from scipy.signal import butter,sosfilt
for fn in sys.argv[1:]:
    x,sr=sf.read(fn); m=x.mean(1); n=sr//4; k=len(m)//n
    lo=sosfilt(butter(4,120,'low',fs=sr,output='sos'),m); hi=sosfilt(butter(4,3000,'high',fs=sr,output='sos'),m); md=sosfilt(butter(4,[300,3000],'band',fs=sr,output='sos'),m)
    db=lambda y:20*np.log10(np.sqrt((y[:k*n].reshape(k,n)**2).mean(1))+1e-5)
    # onset phase at 120 bpm
    e=np.abs(np.diff(np.sqrt(np.convolve(m**2,np.ones(480)/480,'same')[::240]))); per=sr//2//240; ph=np.array([e[p::per].sum() for p in range(per)]); print(fn,'len',round(len(m)/sr,1),'best beat phase ms',round(ph.argmax()*240/sr*1000),'sharp',round(ph.max()/ph.mean(),2))
    B=db(m); L=db(lo); M=db(md); Hh=db(hi)
    for nme,v in(('all',B),('low',L),('mid',M),('high',Hh)): print(f'  {nme:4s}',' '.join(f'{int(round(a)):3d}' for a in v.reshape(-1)[:k//2*2].reshape(-1,2).max(1)))
