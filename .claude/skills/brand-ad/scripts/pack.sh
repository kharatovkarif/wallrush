#!/bin/bash
# the finished parts + the re-shot shoe (frames 660-671, spliced by frame number) + the sound -> files small enough for a phone
cd /tmp/claude-0/s/330960108614/scratchpad/ad
for l in en ru; do L=$( [ $l = en ] && echo EN || echo RU )
 ffmpeg -y -loglevel error -f concat -safe 0 -i list_$l.txt -i part_feet_$l.mp4 -i mix.wav -filter_complex "[0:v]split[a][b];[a]trim=end_frame=660,setpts=PTS-STARTPTS[a1];[b]trim=start_frame=672,setpts=PTS-STARTPTS[b1];[1:v]setpts=PTS-STARTPTS[f];[a1][f][b1]concat=n=3:v=1:a=0,format=yuv420p[v]" -map "[v]" -map 2:a -r 24 -frames:v 1008 -c:v libx264 -preset fast -b:v 11M -maxrate 16M -bufsize 22M -profile:v high -g 48 -threads 2 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 256k -movflags +faststart new_$L.mp4 && mv new_$L.mp4 send/wallrush-ad-$L.mp4 &
done; wait; echo PACKED2; date
