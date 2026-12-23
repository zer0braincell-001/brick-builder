# Finds every file in an LDraw library folder and reads the simple ones.
import os,re,sys,collections,zlib
L=os.environ['LDRAW_DIR'].rstrip('/')
F={}
for base,pre in((L+'/p',''),(L+'/parts','')):
    for r,d,fs in os.walk(base):
        for f in fs:
            if f.lower().endswith('.dat'):
                k=os.path.relpath(os.path.join(r,f),base).lower().replace('\\','/')
                if base.endswith('/p') and k in F: continue
                F[k]=(os.path.join(r,f),base.endswith('/parts'))
num=lambda x:(lambda s:s if s!='-0' else '0')(('%.3f'%float(x)).rstrip('0').rstrip('.'))
def comp(p):
    out=[];t=None;cat=None;org='';bfc='CCW'
    for ln in open(p,encoding='utf8',errors='replace'):
        s=ln.split()
        if not s: continue
        if s[0]=='0':
            if t is None: t=ln.strip()[2:].strip()
            elif len(s)>2 and s[1]=='!CATEGORY':cat=' '.join(s[2:])
            elif len(s)>1 and s[1]=='!LDRAW_ORG':org=' '.join(s[2:])
        elif s[0] in ('1','2','3','4'):
            n={'1':14,'2':8,'3':11,'4':14}[s[0]]
            if s[0]!='1': s=s[:n]
            try: [float(x) for x in s[2:14]]
            except: continue
            if len(s)>=n: out.append(s)
    return t or '',cat,org,out
