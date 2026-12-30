"""Render roads, water and vegetation around central Lucknow from an OSM extract.

    pip install osmium opencv-python-headless numpy
    python tools/render_map.py path/to/aegisops-ai/deploy/osm/lucknow.osm.pbf

Writes tex/*.png and tex/meta.json (the projection, which export_plan.py needs). Then:

    cwebp -q 40 tex/roads.png -o assets/map/roads.webp
    cwebp -q 55 -resize 1536 1536 tex/roads.png -o assets/map/roads-small.webp
    cwebp -q 80 tex/water.png -o assets/map/water.webp
    cwebp -q 60 tex/veg.png -o assets/map/veg.webp
"""
import osmium,cv2,numpy as np,math,sys,json
from collections import defaultdict
LAT0,LON0,KM=26.8585,80.9520,16.0
N=3072;SS=2;S=N*SS
kx=111.320*math.cos(math.radians(LAT0));ky=110.8
def P(lon,lat):return ((lon-LON0)*kx/KM+.5, .5-(lat-LAT0)*ky/KM)
def px(pts,s=S):return np.array([[int(x*s*16),int(y*s*16)] for x,y in pts],np.int32)
roads=np.zeros((S,S),np.uint8);bld=np.zeros((S,S),np.uint8)
green=np.zeros((N,N),np.uint8);water=np.zeros((S,S),np.uint8)
W={'motorway':(9,255),'trunk':(9,255),'primary':(8,250),'secondary':(6,225),'tertiary':(5,190),'unclassified':(3,130),'residential':(3,120),'living_street':(3,110),'service':(2,80),'track':(2,60),'footway':(1,50),'path':(1,50)}
RW=[];places=[]
G={'park','garden','recreation_ground','grass','meadow','farmland','wood','scrub','forest','golf_course','orchard','common','pitch','cemetery','nature_reserve'}
class H(osmium.SimpleHandler):
    def node(s,n):
        if n.tags.get('place') in('suburb','neighbourhood','quarter','locality') and 'name' in n.tags:
            places.append((n.tags.get('name:en') or n.tags['name'],n.tags.get('name:hi'),*P(n.location.lon,n.location.lat),n.tags['place']))
    def way(s,w):
        h=w.tags.get('highway');r=w.tags.get('railway');ww=w.tags.get('waterway')
        if not(h or r or ww):return
        try:p=[P(n.lon,n.lat) for n in w.nodes]
        except osmium.InvalidLocationError:return
        if all(not(-.05<x<1.05 and -.05<y<1.05) for x,y in p):return
        if h:
            k=h.replace('_link','')
            if k in W:RW.append((W[k],p))
        elif r=='rail':RW.append(((3,170),p))
        elif ww in('river','canal','stream','drain') and not w.is_closed():
            cv2.polylines(water,[px(p)],False,255,{'river':10,'canal':6}.get(ww,3),cv2.LINE_AA,4)
    def area(s,a):
        t=a.tags
        kind=t.get('natural') or t.get('landuse') or t.get('leisure') or ''
        isw=t.get('natural')=='water' or t.get('waterway')=='riverbank' or t.get('landuse') in('basin','reservoir')
        isg=kind in G or t.get('leisure') in G or t.get('landuse') in G
        isb='building' in t
        if not(isw or isg or isb):return
        for o in a.outer_rings():
            try:p=[P(n.lon,n.lat) for n in o]
            except osmium.InvalidLocationError:continue
            if all(not(-.05<x<1.05 and -.05<y<1.05) for x,y in p):continue
            if isw:
                cv2.fillPoly(water,[px(p)],255,cv2.LINE_AA,4)
                for i in a.inner_rings(o):cv2.fillPoly(water,[px([P(n.lon,n.lat) for n in i])],0,cv2.LINE_AA,4)
            elif isg:cv2.fillPoly(green,[px(p,N)],255,cv2.LINE_AA,4)
            elif isb:cv2.fillPoly(bld,[px(p)],255,cv2.LINE_AA,4)
H().apply_file(sys.argv[1],locations=True)
RW.sort(key=lambda r:r[0][1])
for (w,v),p in RW:cv2.polylines(roads,[px(p)],False,v,w,cv2.LINE_AA,4)
R=cv2.resize(np.maximum(roads,(bld*.42).astype(np.uint8)),(N,N),interpolation=cv2.INTER_AREA)
wm=cv2.resize(water,(1536,1536),interpolation=cv2.INTER_AREA)>110
sd=cv2.distanceTransform((~wm).astype(np.uint8),cv2.DIST_L2,5)-cv2.distanceTransform(wm.astype(np.uint8),cv2.DIST_L2,5)
# signed distance, metres; 128 = shore
m=sd*KM*1000/1536
Wt=np.clip(128-m*.5,0,255).astype(np.uint8);Wt=cv2.GaussianBlur(Wt,(0,0),.8)
# built-up density from roads: where the city is not, it is vegetation
dens=cv2.GaussianBlur((R>60).astype(np.float32),(0,0),26)
veg=np.clip(1.0-dens*4.2,0,1);g=cv2.GaussianBlur(green.astype(np.float32)/255,(0,0),2)
V=np.clip(np.maximum(veg*.85,g),0,1);V=cv2.resize(V,(1024,1024),interpolation=cv2.INTER_AREA)
import os;os.makedirs('tex',exist_ok=True)
cv2.imwrite('tex/roads.png',R);cv2.imwrite('tex/water.png',Wt);cv2.imwrite('tex/veg.png',(V*255).astype(np.uint8))
json.dump(dict(lat=LAT0,lon=LON0,km=KM,kx=kx,ky=ky,places=places),open('tex/meta.json','w'),ensure_ascii=False)
print(len(RW),len(places),wm.mean())
