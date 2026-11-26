import sys, json, numpy as np, cv2, shapely
from shapely.geometry import shape, mapping, Polygon, MultiPolygon, box
from shapely.ops import unary_union
from shapely import wkt
from scipy import ndimage
from rasterio import features
from rasterio.transform import Affine
from pyproj import Transformer
S=sys.argv[1]; OUT=f"{S}/site/data"; import os; os.makedirs(OUT,exist_ok=True)
X0,Y0=648000,5052000
NAMES=['Prati e pascoli','Zone boscate','Aree a vegetazione rada','Rocce nude','Prati stabili (foraggere permanenti)',
'Zone urbanizzate di tipo residenziale','Zone industriali, commerciali ed infrastrutturali','Pozze alpeggio','Malghe',
'Zone verdi artificiali non agricole','Corsi di acqua naturale','Zone estrattive, cantieri, discariche e terreni artefatti e abbandonati']
COLS=[(79,184,72),(245,130,42),(225,191,108),(84,91,86),(153,85,161),(24,64,110),(100,77,159),(86,200,224),(227,36,64),(126,197,108),(206,126,166),(93,97,172)]
def vasa(c):
    if c.startswith('1.1'): return 5
    if c.startswith('1.2'): return 6
    if c.startswith('1.3'): return 11
    if c.startswith('1.4'): return 9
    if c.startswith('2.'): return 4
    if c.startswith('3.1'): return 1
    if c=='3.2.1.1': return 8
    if c.startswith('3.2.1'): return 0
    if c.startswith('3.2.2') or c.startswith('3.3.3'): return 2
    if c.startswith('3.3'): return 3
    if c.startswith('5.1.1'): return 10
    if c.startswith('5.1.2'): return 7
    return None
P=wkt.loads(open(f"{S}/data/perimetro_utm.wkt").read())
reg=json.load(open(f"{S}/data/regione.geojson")); VEN=shape(reg['features'][0]['geometry']).buffer(0)
Pv=P.intersection(VEN); Pt=P.difference(VEN)
print('perimetro ha',P.area/1e4,'veneto',Pv.area/1e4,'fuori veneto',Pt.area/1e4)

def vectorize(imgpath, gt, minpx):
    img=cv2.imread(imgpath)[:,:,::-1].astype(float)
    cols=np.array(COLS,float)
    d=np.sqrt(((img[:,:,None,:]-cols[None,None])**2).sum(-1))
    lab=d.argmin(-1).astype(np.int16); lab[d.min(-1)>45]=-1
    # drop tiny specks of non-point classes (antialias noise)
    for k in range(12):
        if k in (7,8): continue
        m=lab==k; n,cc,st,_=cv2.connectedComponentsWithStats(m.astype(np.uint8),8)
        small=np.isin(cc,np.where(st[:,4]<minpx)[0]) & m
        lab[small]=-1
    # fill gaps with nearest label
    idx=ndimage.distance_transform_edt(lab<0,return_distances=False,return_indices=True)
    lab=lab[idx[0],idx[1]]
    tf=Affine(gt['px'],0,gt['ox'],0,-gt['py'],gt['oy'])
    pm=features.rasterize([P.buffer(3*gt['px'])],out_shape=lab.shape,transform=tf,fill=0,default_value=1).astype(bool)
    lab=np.where(pm,lab,-1).astype(np.int16)
    out=[]
    for geom,val in features.shapes(lab,mask=lab>=0,transform=tf,connectivity=8):
        out.append((int(val),shape(geom)))
    return out

def tolocal(g, tol):
    g=g.simplify(tol,preserve_topology=True)
    return shapely.transform(g,lambda a: np.round(a-[X0,Y0]))
def feat(g,c,src,code=None,tol=2):
    g=g.buffer(0)
    if g.is_empty or g.area<1: return None
    p={'c':c,'f':src,'a':round(g.area/1e4,3)}
    if code: p['k']=code
    return {'type':'Feature','properties':p,'geometry':mapping(tolocal(g,tol))}
def write(name,feats):
    feats=[f for f in feats if f]
    json.dump({'type':'FeatureCollection','features':feats},open(f"{OUT}/{name}.json","w"),separators=(',',':'))
    print(name,len(feats),os.path.getsize(f"{OUT}/{name}.json")//1024,'KB')
    return feats
def stats(feats,label):
    a=np.zeros(12)
    for f in feats: a[f['properties']['c']]+=f['properties']['a']
    print(label); [print(f"  {NAMES[i][:40]:40s} {a[i]:9.2f}") for i in range(12)]; print('  TOT',a.sum())
    return a

# ---- ATTUALE
g5=json.load(open(f"{S}/data/pdf_georef.json"))
pdf5=vectorize(f"{S}/pdf/map_p5.png",g5,4)
pozze=unary_union([g for c,g in pdf5 if c==7]).intersection(P)
tr=Transformer.from_crs(4326,32632,always_xy=True)
ccs=json.load(open(f"{S}/data/ccs2012.geojson"))
att=[]
for f in ccs['features']:
    c=vasa(f['properties']['codice'])
    if c is None: continue
    g=shapely.transform(shape(f['geometry']),lambda a: np.c_[tr.transform(a[:,0],a[:,1])])
    if not g.intersects(Pv): continue
    g=g.intersection(Pv).difference(pozze)
    att.append(feat(g,c,'ccs',f['properties']['codice'],1.5))
for c,g in pdf5:
    if c==7: gg=g.intersection(P)
    else: gg=g.intersection(Pt)
    att.append(feat(gg,c,'pdf',None,g5['px']*0.5))
att=write('attuale',att); a_att=stats(att,'ATTUALE ricostruita')
# pdf-only full digitization stats
a_pdf5=np.zeros(12)
for c,g in pdf5: a_pdf5[c]+=g.intersection(P).area/1e4
print('ATTUALE solo PDF', np.round(a_pdf5,1))
# ---- 1954
g6=json.load(open(f"{S}/data/pdf6_georef.json"))
pdf6=vectorize(f"{S}/pdf/map_p6.png",g6,6)
y54=write('uso1954',[feat(g.intersection(P),c,'pdf',None,g6['px']*0.5) for c,g in pdf6]); a54=stats(y54,'1954')
# ---- foreste 1954 regione
fo=json.load(open(f"{S}/data/foreste1954.geojson"))
fs=[]
for f in fo['features']:
    g=shape(f['geometry']).buffer(0)
    if f['properties'].get('classe')=='bosco' and g.intersects(P):
        fs.append(feat(g.intersection(P),1,'rv1954',f['properties'].get('classe'),3))
write('foreste1954',fs)
print('foreste1954 ha in perimetro', sum(f['properties']['a'] for f in fs if f))
# ---- perimetro & confine
json.dump({'type':'FeatureCollection','features':[{'type':'Feature','properties':{'a':round(P.area/1e4,1)},'geometry':mapping(tolocal(P,2))}]},open(f"{OUT}/perimetro.json","w"),separators=(',',':'))
ext=box(X0-2000,Y0-2000,X0+26000,Y0+17000)
json.dump({'type':'FeatureCollection','features':[{'type':'Feature','properties':{},'geometry':mapping(tolocal(VEN.boundary.intersection(ext),5))}]},open(f"{OUT}/confine.json","w"),separators=(',',':'))
json.dump({'names':NAMES,'cols':['#%02x%02x%02x'%c for c in COLS],'att':list(np.round(a_att,2)),'y54':list(np.round(a54,2)),
 'pdf_att':[5858.79,3829.85,291.91,232.54,78.59,31.14,25.29,13.59,6.00,5.71,3.29,0.74],'pdf_54':[5858.09,2795.28,1337.97,226.12,84.05,31.75,19.87,14.12,5.89,0.95,2.67,0.66],
 'veneto_ha':round(Pv.area/1e4,1),'trentino_ha':round(Pt.area/1e4,1),'perim_ha':round(P.area/1e4,1),
 'g5':g5,'g6':g6,'X0':X0,'Y0':Y0},open(f"{OUT}/meta.json","w"))
# ---- pozze points
pz=json.load(open(f"{S}/data/pozze_pts.json"))
for key,name in [('map_p5','pozze_attuale'),('map_p6','pozze_1954')]:
    fs=[{'type':'Feature','properties':{'c':7,'f':'pdf'},'geometry':{'type':'Point','coordinates':[round(x-X0),round(y-Y0)]}} for x,y,a,k in pz[key] if k=='pascolo']
    json.dump({'type':'FeatureCollection','features':fs},open(f"{OUT}/{name}.json","w"),separators=(',',':')); print(name,len(fs))
# images
for src,dst in [('map_p5','pdf_attuale.jpg'),('map_p6','pdf_1954.jpg')]:
    cv2.imwrite(f"{S}/site/{dst}",cv2.imread(f"{S}/pdf/{src}.png"),[cv2.IMWRITE_JPEG_QUALITY,85])
