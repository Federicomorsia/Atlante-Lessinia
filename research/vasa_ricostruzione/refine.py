import sys, json, numpy as np, cv2
S=sys.argv[1]
tpl=cv2.imread(f"{S}/data/pdf_cls.png",0).astype(np.float32)/127-1
tpl=np.round(tpl)
ccs=np.load(f"{S}/data/ccs_cls.npy")
ref=np.where(ccs==1,1.0,np.where(ccs==2,-1.0,0.0)).astype(np.float32)
pad=400; refp=cv2.copyMakeBorder(ref,pad,pad,pad,pad,cv2.BORDER_CONSTANT,value=0)
best=None
for sx in np.arange(1.13,1.20,0.005):
  for sy in np.arange(1.13,1.20,0.005):
    t=cv2.resize(tpl,(int(round(tpl.shape[1]/sx)),int(round(tpl.shape[0]/sy))),interpolation=cv2.INTER_AREA)
    r=cv2.matchTemplate(refp,t,cv2.TM_CCORR); _,mx,_,loc=cv2.minMaxLoc(r)
    sc=mx/np.abs(t).sum()
    if best is None or sc>best[0]: best=(sc,sx,sy,loc,t.shape)
print(best)
sc,sx,sy,loc,shp=best
x0,y1,res=json.load(open(f"{S}/data/ccs_gt.json"))
# pdf pixel (u,v) -> ccs cell (loc-pad + u*(shp_w/W)) ; use exact ratio
H,W=tpl.shape
kx=shp[1]/W; ky=shp[0]/H
cx=loc[0]-pad; cy=loc[1]-pad
gt={'ox':x0+res*cx,'oy':y1-res*cy,'px':res*kx,'py':res*ky,'score':float(sc),'W':W,'H':H}
print(gt, 'm/px', gt['px'], gt['py'], 'extent km', W*gt['px']/1000, H*gt['py']/1000)
json.dump(gt,open(f"{S}/data/pdf_georef.json","w"))
