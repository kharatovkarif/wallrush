import os,sys
m=[(l.split()[0],i) for l in open('need.txt') for i in l.split()[1].split(',') if not os.path.exists(f"r/{l.split()[0]}/{int(i):04d}.exr")]
print(len(m),m[:3]); sys.exit(1 if m else 0)
