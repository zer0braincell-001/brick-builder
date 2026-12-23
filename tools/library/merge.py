# Joins two copies of the LDraw library: python3 merge.py OLD NEW OUT. Everything from NEW, plus files that only OLD has (unofficial parts).
import os,sys,shutil
old,new,out=sys.argv[1:4]; n=0
os.makedirs(out)
for a in('p','parts'):
    have=set()
    for r,_,fs in os.walk(f'{new}/{a}'):
        rel=os.path.relpath(r,f'{new}/{a}'); os.makedirs(f'{out}/{a}/{rel}',exist_ok=True)
        for f in fs: have.add(os.path.normpath(f'{rel}/{f}').lower()); os.link(f'{r}/{f}',f'{out}/{a}/{rel}/{f}')
    for r,_,fs in os.walk(f'{old}/{a}'):
        rel=os.path.relpath(r,f'{old}/{a}').lower(); os.makedirs(f'{out}/{a}/{rel}',exist_ok=True)
        for f in fs:
            k=os.path.normpath(f'{rel}/{f}').lower()
            if k not in have and f.lower().endswith('.dat'): os.link(f'{r}/{f}',f'{out}/{a}/{k}'); n+=1; have.add(k)
shutil.copy(f'{new}/LDConfig.ldr',out); print('kept from old',n)
