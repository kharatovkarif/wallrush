#!/bin/bash
# checks on the very files that go to the owner
cd /tmp/claude-0/s/330960108614/scratchpad/ad
one(){ L=$1; f=send/wallrush-ad-$L.mp4; { echo "== $L $(ffprobe -v error -show_entries stream=codec_name,width,height,r_frame_rate,nb_frames,channels,sample_rate -show_entries format=duration,size -of csv=p=0 $f | tr '\n' ' ')"
 ffmpeg -hide_banner -nostats -i $f -vf "blackdetect=d=0.1:pix_th=0.06" -af ebur128=peak=true -f null - 2>&1 | grep -E "^ +(I|Peak):|black_start|rror" | sed 's/.*black_start/black/' | tr '\n' ' '; echo; } > qc_$L.txt 2>&1; }
one EN & one RU & wait; cat qc_EN.txt qc_RU.txt
