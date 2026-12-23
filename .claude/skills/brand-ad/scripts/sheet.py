import sys,cv2,numpy as np
from post import load,finish
exp=float(sys.argv[2]); fs=sys.argv[3:]; ims=[finish(load(f),exp) for f in fs]; h=max(i.shape[0] for i in ims); cv2.imwrite(sys.argv[1],np.concatenate(ims,1)[...,::-1])
