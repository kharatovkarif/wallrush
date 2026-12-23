#!/bin/bash
cd /tmp/claude-0/s/330960108614/scratchpad/ad
tac need.txt | while read n l; do LIST=$l TUNE="use_light_tree=0" bl/bin/python board.py $n 540x960 5 0 999 1 2>&1 < /dev/null | grep --line-buffered "Error:\|FRAME"; done
echo ALLDONE
