import sys, json, numpy as np, cv2
S=sys.argv[1]
def bandmask(p):
    img=cv2.imread(p)[:,:,::-1].astype(int); R,G,B=img[...,0],img[...,1],img[...,2]
    return ((R>150)&(G>170)&(B<110)&(R-B>90)&(G-R>-5)&(G-R<60)).astype(np.float32)
a=bandmask(f"{S}/pdf/map_p5.png"); b=bandmask(f"{S}/pdf/map_p6.png")
print(a.sum(), b.sum())
a=cv2.GaussianBlur(a,(7,7),0); b=cv2.GaussianBlur(b,(7,7),0)
pad=300; ap=cv2.copyMakeBorder(a,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=0)
best=None
for s in np.arange(1.40,1.75,0.005):  # p6 px per p5 px
    t=cv2.resize(b,None,fx=1/s,fy=1/s,interpolation=cv2.INTER_AREA)
    if t.shape[0]>ap.shape[0] or t.shape[1]>ap.shape[1]: continue
    r=cv2.matchTemplate(ap,t,cv2.TM_CCORR_NORMED); _,mx,_,loc=cv2.minMaxLoc(r)
    if best is None or mx>best[0]: best=(mx,s,loc,t.shape)
print(best)
mx,s,loc,shp=best
gt=json.load(open(f"{S}/data/pdf_georef.json"))
kx=shp[1]/b.shape[1]; ky=shp[0]/b.shape[0]
g6={'ox':gt['ox']+(loc[0]-pad)*gt['px'],'oy':gt['oy']-(loc[1]-pad)*gt['py'],'px':gt['px']*kx,'py':gt['py']*ky,'W':b.shape[1],'H':b.shape[0],'score':float(mx)}
print(g6); json.dump(g6,open(f"{S}/data/pdf6_georef.json","w"))
