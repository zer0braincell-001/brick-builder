# find balls and ball sockets from the geometry itself
import re,json,math,sys,collections,numpy as np
import pathlib
src=(pathlib.Path(__file__).parent/'pack.py').read_text().split('# ---------- choose parts')[0].replace("os.remove(OUT+'/'+f)","pass")
exec(src)
def tris(k,M=None,flip=False,out=None):
    d=parse(k)
    if out is None:out=[];M=np.eye(4)
    for _,q in d['faces']:
        P=[(M@np.array([*p,1.]))[:3] for p in q]
        if flip:P.reverse()
        out.append((P[0],P[1],P[2]))
        if len(P)==4:out.append((P[0],P[2],P[3]))
    for r,_,inv,v in d['refs']:
        A=np.array([[v[3],v[4],v[5],v[0]],[v[6],v[7],v[8],v[1]],[v[9],v[10],v[11],v[2]],[0,0,0,1.]])
        tris(r,M@A,flip^bool(inv)^(np.linalg.det(A[:3,:3])<0),out)
    return out
def seeds(k,M=None,out=None):
    d=parse(k)
    if out is None:out=[];M=np.eye(4)
    for r,_,inv,v in d['refs']:
        A=np.array([[v[3],v[4],v[5],v[0]],[v[6],v[7],v[8],v[1]],[v[9],v[10],v[11],v[2]],[0,0,0,1.]]);B=M@A
        if re.search(r'sphe|axlesphe|joint|t0[48]',r):out.append(B[:3,3])
        seeds(r,B,out)
    return out
def fit(p,n):    # sphere through surface points with normals: centre where the normals meet
    A=np.eye(3)*len(n)-n.T@n;b=((p-(np.sum(p*n,1)[:,None]*n))).sum(0)
    return np.linalg.lstsq(A,b,rcond=None)[0]
def find(k,R=12.8):
    lo,hi=R-.6,R+1.1*R/12.8
    T=np.array(tris(k));
    if not len(T):return []
    c=T.mean(1);n=np.cross(T[:,1]-T[:,0],T[:,2]-T[:,0]);ar=np.linalg.norm(n,axis=1)/2;ok=ar>1e-4;c,n,ar,T=c[ok],n[ok]/(2*ar[ok])[:,None],ar[ok],T[ok]
    b0=T.reshape(-1,3).min(0);b1=T.reshape(-1,3).max(0);cand=[]
    def add(p):
        if not any(np.linalg.norm(p-q)<1 for q in cand):cand.append(p)
    for s in seeds(k):add(s)
    # votes: step 12.8 inward/outward along each face normal; balls and sockets pile votes up on their centre
    for sg in(-1,1):
        q=c+sg*n*R;key=collections.defaultdict(float);pt={}
        for i in range(len(q)):
            g=tuple(np.round(q[i]/2.5).astype(int));key[g]+=ar[i];pt.setdefault(g,[]).append(i)
        for g,w in sorted(key.items(),key=lambda x:-x[1])[:12]:
            idx=[i for d in np.ndindex(3,3,3) for i in pt.get((g[0]+d[0]-1,g[1]+d[1]-1,g[2]+d[2]-1),[])]
            if len(idx)>=8:add(fit(c[idx],n[idx]))
    res=[]
    for p in cand:
        v=c-p;r=np.linalg.norm(v,axis=1);dv=(v*n).sum(1)/np.maximum(r,1e-6);near=(r>lo-.4)&(r<hi)
        for sign,g in((1,'M'),(-1,'F')):
            m=near&(dv*sign>.985);a=ar[m].sum()/(4*math.pi*R**2)
            if m.sum()<8:continue
            # how much of the sphere is covered, by direction
            u=v[m]/r[m][:,None];cells={(int((z+1)*3.99),int((math.atan2(y,x)+math.pi)*1.27)) for x,y,z in u}
            res.append((g,a,len(cells)/64,np.round(p,1)))
    best=[]
    for x in sorted(res,key=lambda x:-x[1]):
        if not any(np.linalg.norm(x[3]-y[3])<3 for y in best):best.append(x)
    return best
def joints(k,R=12.8):
    out=[]
    for g,a,cv,p in find(k,R):
        if g=='M' and a>=.33 and cv>=.65 or g=='F' and a>=.15 and cv>=.3:out.append((g,[float(round(v/10)*10) if abs(v-round(v/10)*10)<1.4 else float(v) for v in p]))
    return out
