import sys, json, numpy as np, cv2, shapely
from shapely.geometry import Polygon, mapping
from pyproj import Transformer
S=sys.argv[1]
band=(cv2.imread(f"{S}/data/band.png",0)>0).astype(np.uint8)
h,w=band.shape; ff=band.copy(); mask=np.zeros((h+2,w+2),np.uint8); cv2.floodFill(ff,mask,(1,h-2),2)
inside=(ff!=2).astype(np.uint8); outside=1-inside; interior=inside&(1-band)
# centerline: band pixel closer to interior than to outside
d_out=cv2.distanceTransform((1-outside).astype(np.uint8),cv2.DIST_L2,5)
d_in=cv2.distanceTransform((1-interior).astype(np.uint8),cv2.DIST_L2,5)
core=(interior|((band==1)&(d_in<=d_out))).astype(np.uint8)
up=cv2.resize(core,None,fx=4,fy=4,interpolation=cv2.INTER_NEAREST)
up=cv2.GaussianBlur(up.astype(np.float32),(9,9),0)>0.5
cs,_=cv2.findContours(up.astype(np.uint8),cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_NONE)
c=max(cs,key=cv2.contourArea)[:,0,:].astype(float)/4
gt=json.load(open(f"{S}/data/pdf_georef.json"))
X=gt['ox']+(c[:,0]+0.125)*gt['px']; Y=gt['oy']-(c[:,1]+0.125)*gt['py']
P=Polygon(np.c_[X,Y]).buffer(0).simplify(5)
print('area ha',P.area/1e4,len(P.exterior.coords))
tr=Transformer.from_crs(32632,4326,always_xy=True)
Pw=shapely.transform(P,lambda a: np.c_[tr.transform(a[:,0],a[:,1])])
json.dump({'type':'FeatureCollection','features':[{'type':'Feature','properties':{'nome':'Alti Pascoli della Lessinia','fonte':'perimetro ricostruito dalla mappa VASA (Allegato 2, p.6), georiferito su CCS 2012','area_ha':round(P.area/1e4,1)},'geometry':mapping(Pw)}]},open(f"{S}/data/perimetro.geojson","w"))
open(f"{S}/data/perimetro_utm.wkt","w").write(P.wkt)
