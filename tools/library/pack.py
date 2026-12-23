# Turns the LDraw parts library plus the LDCad shadow library into the compact files in app/data.
# Run it through build.py, which sets the folders.
import os,re,sys,json,math,zlib,collections
from scan import F,num,L
SH=os.environ['SHADOW_DIR'].rstrip('/')
OUT=os.environ['OUT_DIR'].rstrip('/'); os.makedirs(OUT,exist_ok=True)
for f in os.listdir(OUT):
    if re.match(r's\d+\.json|core|catalog',f): os.remove(OUT+'/'+f)
sys.setrecursionlimit(5000)
B='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
def vu(n,o):
    while True:
        d=n&31;n>>=5
        if n:o.append(B[d|32])
        else:o.append(B[d]);return
def vs(n,o): vu((n<<1) if n>=0 else ((-n<<1)|1),o)

# ---------- parse ----------
P={}
def parse(k):
    if k in P:return P[k]
    p,isp=F[k];t=None;cat=None;org='';refs=[];faces=[];edges=[];ccw=True;inv=False;kw=[]
    for ln in open(p,encoding='utf8',errors='replace'):
        s=ln.split()
        if not s:continue
        c=s[0]
        if c=='0':
            if t is None:t=ln.strip()[1:].strip()
            elif len(s)>1:
                if s[1]=='!CATEGORY':cat=' '.join(s[2:])
                elif s[1]=='!LDRAW_ORG':org=' '.join(s[2:])
                elif s[1]=='!KEYWORDS':kw.append(' '.join(s[2:]))
                elif s[1]=='BFC':
                    if 'CW' in s[2:]:ccw=False
                    if 'CCW' in s[2:]:ccw=True
                    if 'INVERTNEXT' in s[2:]:inv=True
            continue
        try:
            col=int(s[1],0)
            if c=='1':
                v=[float(x) for x in s[2:14]];r=' '.join(s[14:]).lower().replace('\\','/')
                refs.append((r,col,inv,v))
            elif c=='2':v=[float(x) for x in s[2:8]];edges.append((v[:3],v[3:]))
            elif c in'34':
                n=int(c);v=[float(x) for x in s[2:2+3*n]];q=[v[i*3:i*3+3] for i in range(n)]
                if len(v)<3*n:continue
                if not ccw:q.reverse()
                faces.append((col,q))
        except ValueError:pass
        inv=False
    P[k]=dict(t=t or '',cat=cat,org=org,refs=[r for r in refs if r[0] in F],faces=faces,edges=edges,isp=isp,kw=kw)
    return P[k]

def encode(k,idx):
    d=parse(k);o=[]
    pts=[x for _,q in d['faces'] for x in q]+[x for e in d['edges'] for x in e]
    m=max((abs(c) for x in pts for c in x),default=0)
    prec=2 if m>4 else 4
    vu(prec,o);vu(len(d['refs']),o)
    for r,col,inv,v in d['refs']:
        vu(idx(r),o);vs(col,o);vu(1 if inv else 0,o)
        for x in v[:3]:vs(round(x*1000),o)
        for x in v[3:]:vs(round(x*10000),o)
    vid={};vl=[]
    def vi(p):
        q=tuple(round(c*10**prec) for c in p)
        if q not in vid:vid[q]=len(vl);vl.append(q)
        return vid[q]
    by=collections.OrderedDict()
    for col,q in d['faces']:by.setdefault(col,([],[]))[len(q)-3].append([vi(p) for p in q])
    ed=[[vi(p) for p in e] for e in d['edges']]
    vu(len(vl),o);pv=(0,0,0)
    for q in vl:
        for a,b in zip(q,pv):vs(a-b,o)
        pv=q
    vu(len(by),o);last=0
    for col,(tr,qu) in by.items():
        vs(col,o)
        for lst in(tr,qu):
            vu(len(lst),o)
            for f in lst:
                for i in f:vs(i-last,o);last=i
    vu(len(ed),o)
    for f in ed:
        for i in f:vs(i-last,o);last=i
    return ''.join(o)

# ---------- connectors ----------
def mv(m,v):return [m[0]*v[0]+m[1]*v[1]+m[2]*v[2],m[3]*v[0]+m[4]*v[1]+m[5]*v[2],m[6]*v[0]+m[7]*v[1]+m[8]*v[2]]
SF={}
def shadow(k):
    if k in SF:return SF[k]
    res=[]
    for p in((SH+'/parts/'+k),(SH+'/p/'+k)):
        if os.path.exists(p):
            for ln in open(p,encoding='utf8',errors='replace'):
                m=re.match(r'0\s+!LDCAD\s+(SNAP_\w+)(.*)',ln)
                if m:res.append((m[1],{a.lower():b.strip() for a,b in re.findall(r'\[(\w+)=([^\]]*)\]',m[2])}))
            break
    SF[k]=res;return res
def grid(s):
    t=s.split();ax=[];i=0
    while True:
        if t[i].upper()=='C':ax.append((True,int(float(t[i+1]))));i+=2
        else:ax.append((False,int(float(t[i]))));i+=1
        if len(t)-i==len(ax):break
        if len(ax)>3:raise ValueError(s)
    st=[float(x) for x in t[i:]]
    if len(ax)==3:ax=[ax[0],ax[2],ax[1]];st=[st[0],st[2],st[1]]
    else:ax.append((False,1));st.append(0)
    P=lambda n,a:(a-(ax[n][1]-1)/2 if ax[n][0] else a)*st[n]
    return [(P(0,a),P(2,c),P(1,b)) for a in range(ax[0][1]) for b in range(ax[1][1]) for c in range(ax[2][1])]
def yes(p,k,d):return p.get(k,'true' if d else 'false').lower()=='true'
CC={}
def conn(k,stack=()):
    """list of dict(pos,dir,kind,g,caps,grp,secs,id,scale)"""
    if k in CC:return CC[k]
    if k in stack:return []
    st=stack+(k,);inh=[]
    if k in F:
        for r,_,_,v in parse(k)['refs']:
            inh+=xf(conn(r,st),v[:3],v[3:])
    own=[]
    for cmd,p in shadow(k):
        if cmd=='SNAP_CLEAR':
            i=p.get('id','').lower()
            inh=[c for c in inh if i and c['id']!=i]
            continue
        pos=[float(x) for x in p.get('pos','0 0 0').split()];ori=[float(x) for x in p.get('ori','1 0 0 0 1 0 0 0 1').split()]
        gr=grid(p['grid']) if 'grid' in p else [(0,0,0)]
        if cmd=='SNAP_INCL':
            ref=p['ref'].lower().replace('\\','/')
            base=conn(ref,st)
            for gx,gy,gz in gr:
                o=mv(ori,(gx,gy,gz));own+=xf(base,[pos[i]+o[i] for i in range(3)],ori)
            continue
        for gx,gy,gz in gr:
            o=mv(ori,(gx,gy,gz));q=[pos[i]+o[i] for i in range(3)];d=mv(ori,(0,-1,0))
            c=dict(pos=q,dir=d,grp=p.get('group',''),id=p.get('id','').lower(),scale=p.get('scale','none').lower(),caps='none',secs=[])
            if cmd=='SNAP_CYL':
                t=p['secs'].split();secs=[]
                for i in range(0,len(t)-2,3):secs.append([t[i].upper(),float(t[i+1]),float(t[i+2])])
                c.update(kind='C',g=p.get('gender','M').upper()[0],caps=p.get('caps','one').lower(),secs=secs)
                if yes(p,'center',0):
                    h=sum(s[2] for s in secs)/2;c['pos']=[q[i]-d[i]*h for i in range(3)]
            elif cmd=='SNAP_CLP':
                r=float(p.get('radius',4));l=float(p.get('length',8))
                c.update(kind='C',g='F',secs=[['R',r,l]])
                if yes(p,'center',0):c['pos']=[q[i]-d[i]*l/2 for i in range(3)]
            elif cmd=='SNAP_FGR':
                seq=[float(x) for x in p.get('seq','4').split()];T=sum(seq)
                c.update(kind='H',g=p.get('genderofs','M').upper()[0],secs=[['R',float(p.get('radius',6)),T]])
                if not yes(p,'center',1):c['pos']=[q[i]+d[i]*T/2 for i in range(3)]
            elif cmd=='SNAP_GEN':
                b=p.get('bounding','pnt').split();sph=b[0]=='sph'
                c.update(kind='S' if sph else 'G',g=p.get('gender','M').upper()[0],secs=[['R',float(b[1]) if len(b)>1 else 0,float(b[2]) if len(b)>2 else 0]])
            own.append(c)
    CC[k]=inh+own
    return CC[k]
def xf(cs,t,m):
    if not cs:return []
    col=[math.hypot(m[i],m[i+3],m[i+6]) for i in range(3)]
    r=[]
    for c in cs:
        d=mv(m,c['dir']);n=math.hypot(*d)
        if n<1e-6:continue
        if max(abs(x-1) for x in col)>.02:
            # scaled reference: only length scaling along the connector is meaningful
            if c['scale'] not in('yonly','yandr') : continue
            if abs(col[0]-1)>.02 or abs(col[2]-1)>.02:continue
        p=mv(m,c['pos']);e=dict(c);e['pos']=[p[i]+t[i] for i in range(3)];e['dir']=[x/n for x in d]
        if abs(n-1)>.02:e['secs']=[[s[0],s[1],s[2]*n] for s in c['secs']]
        r.append(e)
    return r

BB={}
def bbox(k):
    if k in BB:return BB[k]
    d=parse(k);lo=[1e9]*3;hi=[-1e9]*3
    def add(p):
        for i in range(3):
            lo[i]=min(lo[i],p[i]);hi[i]=max(hi[i],p[i])
    BB[k]=None
    for _,q in d['faces']:
        for p in q:add(p)
    for r,_,_,v in d['refs']:
        b=bbox(r)
        if b:
            for i in range(8):
                p=mv(v[3:],[b[(i>>j)&1][j] for j in range(3)]);add([p[j]+v[j] for j in range(3)])
    BB[k]=(lo,hi) if hi[0]>-1e8 else None
    return BB[k]

# ---------- choose parts ----------
GROUPS=[('Brick',['Brick','Arch','Baseplate','Base','Panel','Wall']),('Plate',['Plate','Bracket','Wedge Plate','Wing']),('Tile',['Tile','Tail']),
('Slope',['Slope','Wedge','Roof','Windscreen','Cockpit','Nose']),('Round',['Cylinder','Cone','Dish','Sphere','Round','Support','Fence','Bar','Ladder','Staircase']),
('Technic',['Technic','Gear','Pneumatic','Hinge','Turntable','Crane','Electric','Hose','String','Propellor','Propeller','Winch','Belt','Joint','Constraction','Bionicle','Magnet','Motor','Tap','Hook']),
('Roda',['Wheel','Tyre','Train','Car','Vehicle','Boat','Plane','Bike','Motorcycle','Truck','Tractor','Excavator','Forklift','Trailer','Bucket','Digger','Jack','Conveyor','Landing','Monorail','Helicopter','Exhaust']),
('Jendela & pintu',['Window','Door','Glass','Gate','Garage','Shutter','Frame']),
('Minifig',['Minifig','Minidoll','Figure','Homemaker','Fabuland','Belville','Scala']),
('Alam & dekor',['Plant','Animal','Rock','Tree','Flag','Food','Container','Chair','Cupboard','Mast','Sail','Flower','Grass','Crystal','Star','Barrel','Box','Chest','Umbrella','Antenna','Cloth','Hair']),
('Duplo',['Duplo','Quatro','Primo','Znap','Modulex','Clikits'])]
G={c.lower():g for g,cs in GROUPS for c in cs}
POP='''3005 3004 3622 3010 3009 3008 3003 3002 3001 2456 3007 3024 3023 3623 3710 3666 3460 3022 3021 3020 3795 3034 3031 3032 3035 3030 3958 3036 41539
3070b 3069b 63864 2431 6636 3068b 87079 3040b 3039 3038 3037 54200 85984 3665 3660b 3062b 4073 6141 3941 4032b 4589 6143 3942c 4740 3960
3794b 87580 4070 87087 30414 99207 99781 44728 2412b 2420 2357 60478 48336 2555 2432 6019 4085c 3700 3701 3702 3703 2780 3673 6558 3749 3705 3706 3707 3708 32523 32316 32524 32525 41239 32140 32526 3713 32123b 3647 3648b 3649 32062 6536 32054 43093
60592 60593 60594 60601 60602 60603 3853 3854 3855a 3856 60596 60623 60616a 3626bp01 3626b 973 3815b 3816c 3817c 3818 3819 3820 3901 3833 3624 4485b 6233
3811 3867 3857 4186 3645 30414 3659 3455 4490 6005 6091 11477 15068 50950 93273 6231 2877 98283 15533 3245c 14716 3754 30136 2453a 
4600 6014b 6015 30027a 30028 4624 3641 3139 3482 3483 3829c01 3823 2436 4865b 4864b 2362b 3937 3938 2429 2430 4275b 4276b 3741 3742 2417 2423 3470 3471 6148 30176 33291 24866 32607 3899 2343 4727 4728 6255 6064
50746 11211 47905 26604 22885 2412a 3176 3839b 4477 60479 92438 91405 91988 3002 3006 3039 3297 3298 3747a 4460b 60481 4286 4287 3676 13548 15573 34103 33909 27925 25269 24246 98138 85861 20482 25893 33909 18674 92947 2654 4150 3063b 85080 48092 30562 6016 4495b 3957a 30374 87994 59900 64644 4697b 577 3899'''.split()
skipre=re.compile(r'sticker|pattern',re.I)
listed=[];alias={};K2={}
for k,(p,isp) in sorted(F.items()):
    if not isp or '/' in k:continue
    d=parse(k);t=d['t'];i=k[:-4]
    m=re.match(r'~Moved to\s+(\S+)',t)
    if m:alias[i]=m[1].lower().replace('\\','/').replace('.dat','');continue
    if t.startswith('=') and len(d['refs'])==1 and not d['faces']:alias[i]=d['refs'][0][0][:-4];continue
    if t[:1] in '~_|=':continue
    std=i in('3626bp01','3626cp01')
    if not std and (skipre.search(t) or re.search(r'\dp[0-9a-z]{2,}$',i) or re.search(r'[a-z0-9]d\w\w$',i) and 'with' in t.lower() and 'print' in t.lower()):continue
    if 'physical_colour' in d['org'].lower() or 'alias' in d['org'].lower():
        if len(d['refs'])==1:alias[i]=d['refs'][0][0][:-4]
        continue
    cat=(d['cat'] or re.sub(r'^\W+','',t).split(' ')[0]).strip().title()
    w=cat.split()[0].lower()
    g=G.get(cat.lower()) or G.get(w) or 'Lainnya'
    listed.append((i,re.sub(r'\s+',' ',t),cat,g))
ids={x[0] for x in listed}
pop=[];miss=[]
for i in dict.fromkeys(POP):
    j=i
    while j in alias:j=alias[j]
    if j not in ids:j=next((j+x for x in 'abc' if j+x in ids),j)      # newer releases add a variant letter
    if j in ids:
        if j not in pop:pop.append(j)
    else:miss.append(i)
# ---------- parts that sets use but nobody browses for: inner halves, superseded moulds, hose segments, stickers ----------
def resolve(i):      # the same rules as resolveId in library.js
    for _ in range(6):
        if i in ids:return i
        if i in alias:i=alias[i];continue
        b=re.sub(r'(p[0-9a-z]{1,4}|d[0-9a-z]{2})$','',i)
        if b!=i and b:i=b;continue
        for x in 'abc':
            if i+x in ids:return i+x
        if re.search(r'\d[a-d]$',i):i=i[:-1];continue
        return None
hidden=[]
for k,(p,isp) in sorted(F.items()):
    i=k[:-4]
    if not isp or '/' in k or i in ids or i in alias:continue
    t=re.sub(r'\s+',' ',parse(k)['t']);st=bool(re.search('sticker',t,re.I) and not re.search('pattern',t,re.I))
    if t[:1] not in '~|' and not st and resolve(i):continue            # a printed version of a listed mould: the plain one stands in
    old='(Obsolete)' in t;n=t.lstrip('~|_= ');c=(parse(k)['cat'] or re.sub(r'^\W+','',n).split(' ')[0]).strip().title()
    hidden.append((i,'' if st else (n if old else t),'Sticker' if st else c if old or c in('Wheel','Tyre') else '','Lainnya'))
ids|={x[0] for x in hidden}
for a in list(alias):
    b=resolve(alias[a])
    if b:alias[a]=b
print('hidden',len(hidden),'stickers',sum(x[2]=='Sticker' for x in hidden),'dead aliases',sum(b not in ids for b in alias.values()))
print('listed',len(listed),'alias',len(alias),'popular',len(pop),'missing',miss)

def closure(k,s):
    if k in s:return
    s.add(k)
    for r,*_ in parse(k)['refs']:closure(r,s)
# primitive usage across parts
use=collections.Counter();clo={}
for i,*_ in listed+[x for x in hidden if x[2]!='Sticker']:
    s=set();closure(i+'.dat',s);clo[i]=s
    use.update(x for x in s if not F[x][1])
core=sorted([k for k,n in use.items() if n>=25],key=lambda k:(-use[k],k))
cidx={k:n for n,k in enumerate(core)}
enc={}
def E(k,idx):return encode(k,idx)
json.dump([E(k,lambda r:cidx[r] if r in cidx else 1/0) if all(r[0] in cidx for r in parse(k)['refs']) else None for k in core],open(OUT+'/core.json','w'),separators=(',',':'))
bad=[k for k in core if not all(r[0] in cidx for r in parse(k)['refs'])]
print('core',len(core),'bad',bad[:9])

info={x[0]:x for x in listed+hidden}
cov=collections.Counter()
import balls
found={}
def addballs(i,cs):
    t=info[i][1];big=re.search(r'Constraction|Bionicle|Technic|Ball Joint|Ball Socket|^Brick 2 x 2 with',t) and not re.search(r'2\.25 Diameter|Wheel|Tyre|Gear|Electric|Mask|Flame|Shock|Turntable|Shift Lever',t);small=re.search(r'Towball|Ball Joint-8|Socket Joint-8',t)
    for on,R,rad,grp in((big,12.8,12.7,'techBallJnt'),(small,8,8,'')):
        if not on or small and any(c['kind']=='S' for c in cs) and grp=='':continue
        cs=[dict(c,grp='techBallJnt',secs=[['R',12.7,0]]) if grp and c['kind']=='S' and c['grp']=='' and 12.5<=c['secs'][0][1]<=13.1 else c for c in cs]
        for g,p in balls.joints(i+'.dat',R):
            if any(c['kind']=='S' and c['grp']==grp and math.dist(c['pos'],p)<4 for c in cs):continue
            found.setdefault((i,t[:50]),[]).append((g,rad,p))
            cs=cs+[dict(pos=p,dir=[0,-1,0],kind='S',g=g,caps='none',grp=grp,secs=[['R',rad,0]])]
    return cs
def conpack(i,prof):
    cs=addballs(i,conn(i+'.dat'));b=bbox(i+'.dat');grp={}
    if not any(c['g']=='F' and c['kind']=='C' or c['kind']!='C' for c in cs) and b:cov['fallback']+=1
    # no published connection data: guess an underside grid from the footprint
    if b and info[i][3] in('Brick','Plate','Tile','Slope','Round','Alam & dekor','Jendela & pintu') and not re.search('Baseplate|Duplo|Fabuland|Quatro',info[i][1]) and not any(c['kind']=='C' and c['g']=='F' and c['dir'][1]<-.9 for c in cs):
        (x0,_,z0),(x1,y1,z1)=b;nx=round((x1-x0)/20);nz=round((z1-z0)/20)
        if nx>0 and nz>0 and abs(nx*20-(x1-x0))<1.5 and abs(nz*20-(z1-z0))<1.5:
            cov['guessed']+=1
            for a in range(nx):
                for e in range(nz):cs=cs+[dict(pos=[(x0+x1)/2+(a-(nx-1)/2)*20,y1,(z0+z1)/2+(e-(nz-1)/2)*20],dir=[0,-1,0],kind='C',g='F',caps='one',grp='',secs=[['S',6,4]])]
    seen=set()
    for c in cs:
        key=json.dumps([c['kind'],c['g'],c['caps'],c['grp'],[[s[0],round(s[1],2),round(s[2],2)] for s in c['secs']]],separators=(',',':'))
        if key not in prof:prof[key]=len(prof)
        dr=[round(x*1000) for x in c['dir']];ps=[round(x*100) for x in c['pos']]
        t=(prof[key],*dr,*ps)
        if t in seen:continue
        seen.add(t);grp.setdefault((prof[key],*dr),[]).extend(ps)
    return [list(a)+b for a,b in grp.items()]
order={g:n for n,(g,_) in enumerate(GROUPS)}
ps=set(pop)
rest=sorted([x for x in listed if x[0] not in ps],key=lambda x:(order.get(x[3],99),x[2],x[0]))
cat=[];shard=0;cur=None
def new():return dict(n=[],idx={},parts={},prof={},size=0)
def flush(s,n):
    json.dump(dict(files=s['n'],prof=[json.loads(k) for k in s['prof']],parts=s['parts']),open(f'{OUT}/s{n:03d}.json','w'),separators=(',',':'))
def put(s,x):
    def idx(r):
        if r in cidx:return cidx[r]
        if r not in s['idx']:
            s['idx'][r]=len(s['n']);s['n'].append(None)
            e=encode(r,idx);s['n'][s['idx'][r]]=e;s['size']+=len(e)
        return s['idx'][r]+len(core)
    f=idx(x[0]+'.dat');c=conpack(x[0],s['prof']);s['parts'][x[0]]=[f,c];s['size']+=len(json.dumps(c))
cur=new()
for i in pop:put(cur,info[i]);cat.append((info[i],0))
print('popular shard',cur['size']);flush(cur,0);shard=1;cur=new();lastg=None
for x in rest:
    if cur['size']>450000 or (x[3]!=lastg and cur['size']>150000):flush(cur,shard);shard+=1;cur=new()
    lastg=x[3];put(cur,x);cat.append((x,shard))
flush(cur,shard)
shard+=1;cur=new();hid=collections.OrderedDict()
for x in sorted(hidden,key=lambda x:(x[2]=='Sticker',x[0])):
    if cur['size']>300000:flush(cur,shard);shard+=1;cur=new()
    put(cur,x);hid.setdefault(shard,[]).append([x[0]] if x[2]=='Sticker' else [x[0],x[1],x[2]])
flush(cur,shard)
cols=[]
for ln in open(L+'/LDConfig.ldr',encoding='utf8',errors='replace'):
    m=re.match(r'0 !COLOUR (\S+)\s+CODE\s+(\d+)\s+VALUE\s+#(\w+)\s+EDGE\s+#?(\w+)(.*)',ln)
    if m:
        r=m[5];a=re.search(r'ALPHA\s+(\d+)',r);fin='chrome' if 'CHROME' in r else 'metal' if 'METAL' in r or 'PEARL' in r else 'rubber' if 'RUBBER' in r else ''
        cols.append([int(m[2]),m[1].replace('_',' '),m[3],m[4],int(a[1]) if a else 255,fin])
al={a:b for a,b in alias.items() if b in ids}
ver=0
for f in ['core.json']+[f's{n:03d}.json' for n in range(shard+1)]:ver=zlib.crc32(open(OUT+'/'+f,'rb').read(),ver)      # so a browser never mixes old and new files
json.dump(dict(v=f'{ver:08x}',groups=[g for g,_ in GROUPS]+['Lainnya'],popular=pop,colors=cols,parts=[[x[0],x[1],x[2],x[3],s] for x,s in cat],alias=al,hidden=hid,prims=' '.join(k[:-4] for k in core)),open(OUT+'/catalog.json','w'),separators=(',',':'))
tot=sum(os.path.getsize(OUT+'/'+f) for f in os.listdir(OUT))
print('shards',shard+1,'total MB',tot/1e6,{f:os.path.getsize(OUT+'/'+f) for f in('core.json','catalog.json','s000.json')},max(os.path.getsize(OUT+'/'+f) for f in os.listdir(OUT)))
print(cov,collections.Counter(x[3] for x in listed));print(collections.Counter(x[2] for x in listed if x[3]=='Lainnya').most_common(60))

print('balls and sockets added to',len(found),'parts');[print(' ',k,v) for k,v in found.items()]
