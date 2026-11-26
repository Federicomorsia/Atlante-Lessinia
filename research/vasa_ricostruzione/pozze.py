import sys, json, numpy as np, cv2
from shapely import wkt
from shapely.geometry import Point
S=sys.argv[1]
P=wkt.loads(open(f"{S}/data/perimetro_utm.wkt").read()).buffer(-60)
out={}
for name,gtf,maxa,maxs in [('map_p5','pdf_georef',14,6),('map_p6','pdf6_georef',30,8)]:
    gt=json.load(open(f"{S}/data/{gtf}.json"))
    img=cv2.imread(f"{S}/pdf/{name}.png")[:,:,::-1].astype(int)
    dark=(img.sum(-1)<230).astype(np.uint8)
    n,cc,st,cen=cv2.connectedComponentsWithStats(dark,8)
    pts=[]
    for i in range(1,n):
        x,y,w,h,a=st[i]
        if a>maxa or w>maxs or h>maxs or a<2: continue
        # surrounded by green (pasture) ring
        y0,y1,x0,x1=max(0,y-2),y+h+2,max(0,x-2),x+w+2
        ring=img[y0:y1,x0:x1].reshape(-1,3); ring=ring[ring.sum(-1)>=230]
        if len(ring)==0: continue
        g=np.median(ring,0)
        X=gt['ox']+(cen[i][0]+.5)*gt['px']; Y=gt['oy']-(cen[i][1]+.5)*gt['py']
        if not P.contains(Point(X,Y)): continue
        pts.append((X,Y,int(a),'pascolo' if (g[1]>150 and g[0]<130) else 'altro'))
    out[name]=pts
    import collections; print(name,len(pts),collections.Counter(p[3] for p in pts))
json.dump(out,open(f"{S}/data/pozze_pts.json","w"))
