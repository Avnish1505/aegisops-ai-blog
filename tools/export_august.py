"""Run the August 2026 engine and write assets/data/august.json for the "What changed" post.

    git -C path/to/aegisops-ai worktree add /tmp/august ceb8e04
    python tools/export_august.py /tmp/august [seed]

ceb8e04 (14 August 2026) still has the 0-100 grid and the greedy allocator. The seed only picks
which random scenario is drawn; 0-49 all come from the same generator.
"""
import json,sys,os
sys.path.insert(0,os.path.abspath(sys.argv[1]))
from aegisops.application.scenario_service import generate_scenario
from aegisops.infrastructure.rule_based_engine import RuleBasedDecisionEngine
def run(seed):
    s=generate_scenario(seed=seed);d=RuleBasedDecisionEngine().recommend(s)
    I=[i.id for i in s.incidents];R=[r.id for r in s.resources]
    return dict(seed=seed,commit='ceb8e04',
        inc=[[*i.location,i.severity.value,i.type.value] for i in s.incidents],
        units=[[*r.location,r.type.value] for r in s.resources],
        asg=[[I.index(a.incident_id),R.index(a.resource_id),a.travel_minutes] for a in d.assignments],
        status=d.status.value)
if len(sys.argv)>2:
    out=run(int(sys.argv[2]));json.dump(out,open('assets/data/august.json','w'),separators=(',',':'));print(out)
else:
    for k in range(50):
        o=run(k);up=sum(i[1]<56 for i in o['inc']);print(k,'incidents in the upper part',up,'assignments',len(o['asg']),[round(a[2]) for a in o['asg']])
