import subprocess,numpy as np,cv2,sys
L=sys.argv[1]; w,h=216,384; f=f'send/wallrush-ad-{L}.mp4'
raw=subprocess.run(['ffmpeg','-loglevel','error','-i',f,'-vf',f'scale={w}:{h}','-fps_mode','passthrough','-f','rawvideo','-pix_fmt','bgr24','-'],capture_output=True).stdout
a=np.frombuffer(raw,np.uint8).reshape(-1,h,w,3); m=a.reshape(len(a),-1).mean(1); d=np.abs(a[1:].astype(np.int16)-a[:-1]).reshape(len(a)-1,-1).mean(1)
print(L,'frames',len(a),'| frozen pairs',int((d<0.02).sum()),'| black frames',int((m<2).sum()),np.where(m<2)[0][[0,-1]] if (m<2).any() else '')
fs=[62,109,226,250,312,380,430,470,520,585,606,664,668,682,704,722,750,818,860,960]; rows=[np.concatenate(list(a[fs[i:i+10]]),1) for i in(0,10)]; cv2.imwrite(f't_last_{L}.png',np.concatenate(rows,0))
