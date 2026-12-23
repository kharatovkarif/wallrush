#!/bin/bash
cd /tmp/claude-0/s/330960108614/scratchpad/ad
for l in en ru; do f=out/wallrush-ad-$l.mp4
 echo "== $l $(ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,channels,sample_rate -show_entries format=duration,size,bit_rate -of csv=p=0 $f | tr '\n' ' ')"
 ffmpeg -hide_banner -nostats -i $f -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|LRA|Peak):" | tr '\n' ' '; echo
 ffmpeg -hide_banner -nostats -i $f -vf "blackdetect=d=0.1:pix_th=0.06" -an -f null - 2>&1 | grep -o "black_start.*" | tr '\n' ';'; echo
done
bl/bin/python - <<'P'
import subprocess,numpy as np,cv2
fs=[0,20,75,100,112,126,150,186,217,240,290,314,350,380,425,475,515,531,560,577,590,608,640,664,684,700,722,736,760,785,806,818,860,905,950,990]
for l in('en','ru'):
    sel='+'.join(f'eq(n,{f})' for f in fs); w,h=162,288
    raw=subprocess.run(['ffmpeg','-loglevel','error','-i',f'out/wallrush-ad-{l}.mp4','-vf',f"select='{sel}',scale={w}:{h}",'-vsync','0','-f','rawvideo','-pix_fmt','bgr24','-'],capture_output=True).stdout
    a=np.frombuffer(raw,np.uint8).reshape(-1,h,w,3); print(l,len(a),'frames'); rows=[np.concatenate(list(a[i:i+12]),1) for i in range(0,len(a),12)]; cv2.imwrite(f't_final_{l}.png',np.concatenate(rows,0))
P
