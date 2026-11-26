import sys, json, numpy as np
from PIL import Image, ImageDraw
from pyproj import Transformer
S=sys.argv[1]
tr=Transformer.from_crs(4326,32632,always_xy=True)
g=json.load(open(f"{S}/data/ccs2012.geojson"))
def cls(c):
    if c.startswith('3.1'): return 1  # forest
    if c in ('3.2.1.2','3.2.1.3','2.3.1'): return 2  # pasture/meadow
    if c.startswith('3.2.2') or c.startswith('3.3'): return 3
    return 4
xs=[];ys=[]
feats=[]
for f in g['features']:
    polys=[]
    for poly in f['geometry']['coordinates']:
        rings=[]
        for r in poly:
            a=np.array(r); x,y=tr.transform(a[:,0],a[:,1]); rings.append(np.c_[x,y])
        polys.append(rings)
    feats.append((cls(f['properties']['codice']),polys))
allc=np.vstack([r for _,ps in feats for p in ps for r in p])
x0,y0=allc.min(0); x1,y1=allc.max(0); res=20
W=int((x1-x0)/res)+1; H=int((y1-y0)/res)+1
print(x0,y0,x1,y1,W,H)
im=Image.new('L',(W,H),0); d=ImageDraw.Draw(im)
for c,ps in feats:
    for p in ps:
        d.polygon([((x-x0)/res,(y1-y)/res) for x,y in p[0]],fill=c)
        for h in p[1:]: d.polygon([((x-x0)/res,(y1-y)/res) for x,y in h],fill=0)
arr=np.array(im); np.save(f"{S}/data/ccs_cls.npy",arr); json.dump([x0,y1,res],open(f"{S}/data/ccs_gt.json","w"))
pal=np.array([[255,255,255],[245,130,40],[80,180,70],[220,190,120],[60,60,60]],np.uint8)
Image.fromarray(pal[arr]).save(f"{S}/data/ccs_cls.png")
