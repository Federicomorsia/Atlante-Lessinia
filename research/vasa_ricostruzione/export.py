import sys, json, numpy as np, shapely, shutil
from shapely.geometry import shape, mapping
S,D=sys.argv[1],sys.argv[2]
m=json.load(open(f"{S}/site/data/meta.json")); X0,Y0=m['X0'],m['Y0']
SRC={'ccs':'CCS 2012 Regione Veneto','pdf':'digitalizzato da PDF','rv1954':'Regione Veneto foreste1954'}
for name,out in [('attuale','uso_suolo_attuale'),('uso1954','uso_suolo_1954'),('foreste1954','boschi_1954_regione_veneto'),('perimetro','perimetro_alti_pascoli'),('pozze_attuale','pozze_attuale'),('pozze_1954','pozze_1954'),('confine','confine_veneto')]:
    g=json.load(open(f"{S}/site/data/{name}.json")); fs=[]
    for f in g['features']:
        geom=shapely.transform(shape(f['geometry']),lambda a:a+[X0,Y0]); p=f['properties']; q={}
        if 'c' in p: q['categoria_vasa']=m['names'][p['c']]; q['colore']=m['cols'][p['c']]
        if 'f' in p: q['fonte']=SRC[p['f']]
        if 'k' in p and p['f']=='ccs': q['codice_ccs']=p['k']; q['legenda_ccs']=m['codes'].get(p['k'])
        if 'a' in p: q['area_ha']=p['a']
        fs.append({'type':'Feature','properties':q,'geometry':mapping(geom)})
    json.dump({'type':'FeatureCollection','crs':{'type':'name','properties':{'name':'urn:ogc:def:crs:EPSG::32632'}},'features':fs},open(f"{D}/{out}.geojson","w"))
# world files for georeferenced images (EPSG:32632)
def wld(path,ox,oy,px,py): open(path,'w').write(f"{px}\n0\n0\n{-py}\n{ox+px/2}\n{oy-py/2}\n")
for src,dst,g in [('pdf_attuale.jpg','mappa_pdf_attuale_p6.jpg',m['g5']),('pdf_1954.jpg','mappa_pdf_1954_p7.jpg',m['g6'])]:
    shutil.copy(f"{S}/site/{src}",f"{D}/{dst}"); wld(f"{D}/{dst[:-4]}.jgw",g['ox'],g['oy'],g['px'],g['py'])
shutil.copy(f"{S}/site/orto2015.jpg",f"{D}/ortofoto2015_regione_veneto.jpg"); wld(f"{D}/ortofoto2015_regione_veneto.jgw",648238,5065455,8,8)
for f in ['mappa_pdf_attuale_p6','mappa_pdf_1954_p7','ortofoto2015_regione_veneto']: open(f"{D}/{f}.prj","w").write('PROJCS["WGS 84 / UTM zone 32N",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],PARAMETER["false_northing",0],UNIT["metre",1]]')
