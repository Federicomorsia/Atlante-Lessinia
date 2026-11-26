import sys, json, numpy as np, cv2
S=sys.argv[1]
img=cv2.imread(f"{S}/pdf/map_p5.png")[:,:,::-1].astype(int)
R,G,B=img[...,0],img[...,1],img[...,2]
orange=(R>200)&(G>100)&(G<170)&(B<90)
green=(R<120)&(G>150)&(B<110)
print('orange px',orange.sum(),'green',green.sum())
tpl=orange.astype(np.float32)-green.astype(np.float32)
cv2.imwrite(f"{S}/data/pdf_cls.png",((tpl+1)*127).astype(np.uint8))
ccs=np.load(f"{S}/data/ccs_cls.npy")
ref=np.where(ccs==1,1.0,np.where(ccs==2,-1.0,0.0)).astype(np.float32)
pad=400; refp=cv2.copyMakeBorder(ref,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=0)
best=None
for s in np.arange(0.6,1.6,0.02):  # pdf px per 20 m cell -> template scaled by 1/s
    t=cv2.resize(tpl,None,fx=1/s,fy=1/s,interpolation=cv2.INTER_AREA)
    if t.shape[0]>=refp.shape[0] or t.shape[1]>=refp.shape[1]: continue
    r=cv2.matchTemplate(refp,t,cv2.TM_CCORR)
    _,mx,_,loc=cv2.minMaxLoc(r)
    score=mx/np.abs(t).sum()
    if best is None or score>best[0]: best=(score,s,loc)
    print(round(s,2),round(score,3),loc)
print('BEST',best)
json.dump({'score':float(best[0]),'s':float(best[1]),'loc':[int(best[2][0])-pad,int(best[2][1])-pad]},open(f"{S}/data/match.json","w"))
