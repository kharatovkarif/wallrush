"""is every move heard? the move track and the finished mix are both looked at, 5 ms steps"""
import sys,numpy as np,soundfile as sf
sys.argv=['x']; from mix import moves,filt,SR
b=np.load('buses.npy')[2]; x,_=sf.read(sys.argv[1] if len(sys.argv)>1 else 'mix.wav',dtype='float32'); h=np.abs(filt(x,'high',1200)).max(1); h=h[:len(h)//240*240].reshape(-1,240).max(1)
bad=[]; soft=[]; mv=moves()
for f,k,p,*e in mv:
    i=int(round(f/24*200)); r=lambda q:q[i-1:i+7].max()/(np.median(q[max(0,i-9):i-1])+1e-5)
    if r(b)<1.5: bad.append((f,k,p,round(float(r(b)),2)))
    if r(h)<1.15: soft.append((f,k,p,round(float(r(h)),2)))
print('moves',len(mv),'| own hit on the move track',len(mv)-len(bad),bad,'| stands out in the finished mix',len(mv)-len(soft),soft)
