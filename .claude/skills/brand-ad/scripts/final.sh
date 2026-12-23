#!/bin/bash
# sound, four parts at the same time, join, add sound
cd /tmp/claude-0/s/330960108614/scratchpad/ad; set -e
END=$(python3 -c "from cut import END; print(END)"); bl/bin/python mix.py | tail -1
rm -f part_*; Q=$((END/4)); A=0
for i in 1 2 3 4; do B=$((i*Q)); [ $i = 4 ] && B=$END; bl/bin/python edit.py part $A $B part_$i & A=$B; done; wait
for l in en ru; do rm -f list_$l.txt; for i in 1 2 3 4; do echo "file 'part_${i}_$l.mp4'" >> list_$l.txt; done
 ffmpeg -y -loglevel error -f concat -safe 0 -i list_$l.txt -i mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 256k -movflags +faststart -shortest out/wallrush-ad-$l.mp4; done
ls -la out | cut -c24-90
