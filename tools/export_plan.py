"""Run AegisOps on the Lucknow exercise and write assets/data/plan.json.

    python tools/export_plan.py path/to/aegisops-ai [http://127.0.0.1:5000]

Needs AegisOps' requirements, tex/meta.json from render_map.py, and an OSRM server built from
deploy/osm/lucknow.osm.pbf. The committed file was made at AegisOps 5e81f3a with OSRM 26.10.0
(osrm-bindings), car profile, MLD.

Every fault is one of AegisOps' own mutators applied to the clean plan. Two of them need an idle
unit of the type they touch and the exercise has no idle boat, so they get an ambulance assignment
first, and `unavailable_unit` also takes one idle ambulance offline.
"""
import json,sys,os
os.environ['NO_PROXY']='127.0.0.1'
APP=os.path.abspath(sys.argv[1]);sys.path.insert(0,APP)
from pathlib import Path
from aegisops.domain.models import Scenario,Citation
from aegisops.planning.osrm import OSRMProvider
from aegisops.planning.solver import solve,SolverDecisionEngine
from aegisops.communication.sitrep import render_sitrep
from tests.fault_injection.corpus import FaultCase,_retriever,_first_sentence
from tests.fault_injection.mutators import MUTATORS
raw=json.load(open(APP+'/evals/data/lucknow_exercise_v1.json'))
raw={k:v for k,v in raw.items() if k in Scenario.model_fields}
prov=OSRMProvider(sys.argv[2] if len(sys.argv)>2 else 'http://127.0.0.1:5000')
def station_names():
    import osmium
    ids={r['id'].split('-')[2] for r in raw['resources']};out={}
    class H(osmium.SimpleHandler):
        def node(s,n):
            if 'n%d'%n.id in ids:out['n%d'%n.id]=n.tags.get('name:en') or n.tags.get('name')
        def way(s,w):
            if 'w%d'%w.id in ids:out['w%d'%w.id]=w.tags.get('name:en') or w.tags.get('name')
    H().apply_file(APP+'/deploy/osm/lucknow.osm.pbf');return out
def case(raw):
    sc=Scenario.model_validate(raw);m=prov.matrix(sc);ref=solve(sc,m)
    ev=tuple(_retriever().retrieve_evidence("resource allocation capability"))
    cite=Citation(evidence_id=ev[0].id,quote=_first_sentence(ev[0]))
    p=SolverDecisionEngine().result_from_solve(sc,ref)
    p=p.model_copy(update={"assignments":[a.model_copy(update={"citations":[cite]}) for a in p.assignments],"evidence":list(ev)})
    return FaultCase(0,sc,m,ref,p,ev,(render_sitrep(p,sc,m),))
c=case(raw)
import math
meta=json.load(open('tex/meta.json'));names=station_names()
names.update({'n6635438740':'a police post','w1124288529':'a fire station'})
PX=lambda lon,lat:[round((lon-meta['lon'])*meta['kx']/meta['km']+.5,4),round(.5-(lat-meta['lat'])*meta['ky']/meta['km'],4)]
sc=c.scenario;inc={i.id:i for i in sc.incidents};res={r.id:r for r in sc.resources}
r=c.verify();assert r.verdict=='pass' and len(r.checks)==19
def station(rid):
    p=rid.split('-');return names[p[2]]
W={'boat':'Boat','rescue_team':'Rescue team','ambulance':'Ambulance','fire_unit':'Fire unit'}
A=[]
for a in c.plan.assignments:
    g=prov.route(res[a.resource_id].location,inc[a.incident_id].location);assert g.geometry=='road'
    pts=[PX(*q) for q in g.coordinates]
    A.append(dict(i=a.incident_id,u=W[a.resource_type.value],s=station(a.resource_id),m=round(a.travel_minutes,2),p=pts))
I=[dict(id=i.id,t=i.type.value,sev=i.severity.value,n=i.people_affected,at=PX(i.location.lon,i.location.lat),r=i.report) for i in sc.incidents]
# the exercise leaves no idle boat, so two mutators need a different first assignment
def first_amb(c):
    s=sorted(c.plan.assignments,key=lambda a:a.resource_type.value!='ambulance')
    return c.with_plan(c.plan.model_copy(update={'assignments':s}))
used={a.resource_id for a in c.plan.assignments}
idle=next(x['id'] for x in raw['resources'] if x['type']=='ambulance' and x['id'] not in used)
raw2=json.loads(json.dumps(raw))
for x in raw2['resources']:
    if x['id']==idle:x['available']=False
c2=case(raw2);assert [ (a.incident_id,a.resource_id) for a in c2.plan.assignments]==[(a.incident_id,a.resource_id) for a in c.plan.assignments]
assert c2.verify().verdict=='pass'
F=[]
for m in MUTATORS:
    base={'unavailable_unit':first_amb(c2),'over_assignment':first_amb(c)}.get(m.name,c)
    assert base.verify().verdict=='pass'
    mc=m.apply(base);rr=mc.verify();bad=rr.failed();assert m.expected_check in {x.id for x in bad}
    F.append(dict(k=m.name,d=m.description,x=m.expected_check,v=rr.verdict.value,bad=[[x.id,x.severity.value,x.message] for x in bad]))
    old={(a.incident_id,a.resource_id):a for a in base.plan.assignments};new=[(a.incident_id,a.resource_id,a.travel_minutes) for a in mc.plan.assignments]
    chg=[n for n in new if (n[0],n[1]) not in old or old[(n[0],n[1])].travel_minutes!=n[2]]
    print(m.name,rr.verdict.value,'changed',chg,'gone',[k for k in old if k not in {(n[0],n[1]) for n in new}],[x.id for x in bad])
sr=c.drafts[0].text;print(sr[:700]);print('idle',idle,names[idle.split('-')[2]])
json.dump(dict(inc=I,asg=A,checks=[[x.id,x.severity.value,x.message] for x in r.checks],faults=F),open('assets/data/plan.json','w'),ensure_ascii=False,separators=(',',':'))
print(os.path.getsize('assets/data/plan.json'));L=max(A,key=lambda a:a['m']);print(L['s'],L['i'],L['m'],len(L['p']),L['p'][0],L['p'][-1])
