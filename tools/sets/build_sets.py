# Builds app/data/sets.json: places every brick, checks for clashes, and runs each mechanism.
# Needs: pip install playwright, and Chrome (set CHROME to its path if it is not found).
import sys,pathlib;sys.path.insert(0,str(pathlib.Path(__file__).parent))
from harness import *;import json
JS=r'''async()=>{
const {T,L,W,Mo}=window;
const mk=()=>{const list=[];let step=1;for(const b of[...W.bricks.values()])W.removeBrick(b);
 const put=(p,c,m,tag)=>{const b=W.makeBrick(p,c,m,undefined,step);const cl=[...W.bricks.values()].filter(o=>o.box.intersectsBox(b.box)&&W.clash(p,m,b.inv,b.box,o));if(cl.length)list.push('CLASH '+tag+' with '+cl.map(o=>o.part.id));W.addBrick(b);return b};
 // stud-grid placement: min corner x,z in studs, h = plates up to the underside
 const at=async(id,c,x,z,h,r=0,o)=>{const p=await L.getPart(L.resolveId(id)),q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,-1,0),r*Math.PI/2),m=new T.Matrix4().makeRotationFromQuaternion(q);
  const f=p.cons.filter(k=>k.prof.g==='F'&&k.d.y<-.9);let b=new T.Box3();
  if(f.length&&!o)for(const k of f){const v=k.p.clone().applyMatrix4(m);b.expandByPoint(v.clone().add(new T.Vector3(-10,0,-10)));b.expandByPoint(v.add(new T.Vector3(10,0,10)))}else b.copy(p.box).applyMatrix4(m);
  const bot=f.length&&!o?Math.max(...f.map(k=>k.p.y)):b.max.y;
  m.setPosition(x*20-b.min.x,-h*8-bot,z*20-b.min.z);return put(p,c,m,id+'@'+[x,z,h])};
 const raw=async(id,c,x,y,z,r=0,parent)=>{const p=await L.getPart(L.resolveId(id)),m=new T.Matrix4().makeRotationY(-r*Math.PI/2);m.setPosition(x,y,z);if(parent)m.premultiply(parent);return put(p,c,m,id)};
 // join by the best-fitting pair of connectors
 const join=async(id,c,onto,sel,sel2)=>{const p=await L.getPart(L.resolveId(id));{const w=onto.cons.find(k=>k.prof.kind==='W'&&sel(k)),g=p.cons.find(k=>k.prof.kind==='W');if(w&&g&&L.fits(w.prof,g.prof)){const q=new T.Quaternion().setFromUnitVectors(g.d,w.d);return put(p,c,new T.Matrix4().compose(w.p.clone().sub(g.p.clone().applyQuaternion(q)),q,new T.Vector3(1,1,1)),id)}}for(const w of onto.cons.filter(sel))for(const g of p.cons.filter(sel2)){const M=g.prof.g==='M'?g:w,F=M===g?w:g;for(const same of[true,false]){const of=L.offsets(M.prof,F.prof,same);if(!of.length)continue;const s=same?1:-1,q=new T.Quaternion().setFromUnitVectors(g.d,w.d.clone().multiplyScalar(s)),gp=g.p.clone().applyQuaternion(q),off=of[0],LL=F.prof.len,d=M===g?w.d.clone().multiplyScalar(s):w.d;
   const t=w.p.clone().addScaledVector(d,M===g?(same?off:off-LL):(same?-off:LL-off));const m=new T.Matrix4().compose(t.sub(gp),q,new T.Vector3(1,1,1)),b=W.makeBrick(p,c,m,undefined,step);if([...W.bricks.values()].some(o=>o.box.intersectsBox(b.box)&&W.clash(p,m,b.inv,b.box,o)))continue;W.addBrick(b);return b}}list.push('NOJOIN '+id+' '+JSON.stringify(p.cons.map(k=>[k.prof.kind,k.prof.g,k.prof.caps,k.prof.secs]))+' onto '+JSON.stringify(onto.cons.filter(sel).map(k=>[k.prof.g,k.prof.caps,k.prof.secs])))};
 const AX={x:[1,0,0],y:[0,1,0],z:[0,0,1],'-x':[-1,0,0],'-y':[0,-1,0],'-z':[0,0,-1]},vec=a=>new T.Vector3(...AX[a]);
 const on=async(id,c,la,wa,x,y,z,deg=0)=>{const p=await L.getPart(L.resolveId(id)),q=new T.Quaternion().setFromUnitVectors(vec(la),vec(wa)).premultiply(new T.Quaternion().setFromAxisAngle(vec(wa),deg*Math.PI/180));return put(p,c,new T.Matrix4().compose(new T.Vector3(x,y,z),q,new T.Vector3(1,1,1)),id+'~'+[x,y,z])};
 const basis=async(id,c,X,Y,Z,x,y,z)=>{const p=await L.getPart(L.resolveId(id));return put(p,c,new T.Matrix4().makeBasis(vec(X),vec(Y),vec(Z)).setPosition(x,y,z),id)};
 const next=()=>{step++};
 // turn every driven shaft so the teeth interlock, then report how it runs
 const run=()=>{const all=[...W.bricks.values()],P=Mo.plan(all);if(P.error)return 'JAM '+P.error+' '+(P.bad||[]).map(b=>b.part.id+'@'+b.m.elements.slice(12,15).map(v=>Math.round(v)));
  const o=Mo.pose(P,0);for(const b of all)W.removeBrick(b);for(const t of P.bodies)for(const b of t.bricks)b.m2=o.get(t).clone().multiply(b.m);for(const b of all)W.addBrick(W.makeBrick(b.part,b.col,b.m2||b.m,b.id,b.step));
  const Q=Mo.plan([...W.bricks.values()]);return 'runs, meshes '+P.meshes+' speeds '+P.speeds.map(v=>v.toFixed(3))+' moving '+P.moving.map(t=>t.kind+':'+t.bricks.length)+' drive '+(P.go?P.go.toArray().map(v=>v.toFixed(1)):'-')+' leftover phase '+Math.max(...Q.bodies.map(t=>Math.abs(t.ph))).toFixed(4)};
 const floor=()=>{const B=[...W.bricks.values()],lo=Math.max(...B.map(b=>b.box.max.y));for(const b of B)W.removeBrick(b);for(const b of B)W.addBrick(W.makeBrick(b.part,b.col,new T.Matrix4().makeTranslation(0,-lo,0).multiply(b.m),b.id,b.step))};
 const auto=()=>{for(const b of W.bricks.values())b.step=undefined;const st=W.autoSteps([...W.bricks.values()]);for(const b of W.bricks.values())b.step=st.get(b.id)};
 return{put,list,at,raw,join,on,basis,next,run,floor,auto}};
const save=(k,id,extra)=>{const n=W.bricks.size;const steps=Math.max(...[...W.bricks.values()].map(b=>b.step));out.push({id,...extra,n,steps,ldr:W.toLDR(extra.name)});log.push(id+' n='+n+' steps='+steps+' loose='+W.loose().map(b=>b.part.id)+' | '+k.list.join(' | '))};
const out=[],log=[];
const man=async(k,x,z,h,r,col)=>{const M=new T.Matrix4().makeRotationY(-r*Math.PI/2).setPosition(x,-h*8-72,z);
 await k.raw('973c01',col.t,0,0,0,0,M);await k.raw('3815b',col.l,0,32,0,0,M);await k.raw('3816b',col.l,0,44,0,0,M);await k.raw('3817b',col.l,0,44,0,0,M);await k.raw('3626bp01',14,0,-24,0,0,M);await k.raw(col.hid||'3901',col.h,0,-24,0,0,M)};
{ // house, 16x16 base; front faces -z
 const k=mk(),{at}=k,W1=15,R=4,WIN=1,TR=43;
 await k.raw('3867',2,160,0,160);
 const X=3,Z=5; // 10 x 8 footprint
 const H=async(id,c,x,z,h,r,o)=>at(id,c,X+x,Z+z,h,r,o);
 // plinth
 for(const[z]of[[0],[7]]){await H('3710',72,0,z,0);if(z)await H('3710',72,4,z,0);else await H('3710',72,4,0,0);await H('3023',72,8,z,0)}
 for(const x of[0,9]){await H('3666',72,x,1,0,1)}
 // walls: 6 courses
 for(let c=0;c<6;c++){const h=1+c*3,o=c%2;
  // front: door x1-4, window x6-9? keep corners alternating
  if(o){await H('3004',W1,0,0,h,1)}else await H('3005',W1,0,0,h);
  const mid=c>=1&&c<=3;
  if(mid){await H('3005',W1,5,0,h);if(o){await H('3005',W1,8,0,h);await H('3004',W1,9,0,h,1)}else await H('3004',W1,8,0,h)}
  else if(o){await H('3010',W1,5,0,h);await H('3004',W1,9,0,h,1)}else{await H('3004',W1,5,0,h);await H('3622',W1,7,0,h)}
  // back
  const back=o?[['3010',1],['3010',5]]:[['3010',0],['3010',4],['3004',8]];
  if(c>=1&&c<=3){ if(o){await H('3004',W1,1,7,h);await H('3004',W1,7,7,h);await H('3004',W1,0,6,h,1);await H('3004',W1,9,6,h,1)}else{await H('3622',W1,0,7,h);await H('3622',W1,7,7,h)} }
  else for(const[id,x]of back)await H(id,W1,x,7,h);
  if(o&&!(c>=1&&c<=3)){await H('3004',W1,0,6,h,1);await H('3004',W1,9,6,h,1)}
  // sides
  for(const x of[0,9]){const a=o?2:1,n=o?4:6; if(n===6)await H('3009',W1,x,1,h,1);else await H('3010',W1,x,2,h,1)}
 }
 log.push(...k.list);k.list.length=0;
 await H('60596',R,1,0,1);
 await H('60593',R,6,0,4,0,1);
 for(const z of[7])await H('60594',R,3,z,4,0,1);
 log.push('walls '+k.list.join(' | '));k.list.length=0;
 // roof
 const h0=19;for(let i=0;i<3;i++){const h=h0+i*3;
  for(const[z,r]of[[i,0],[6-i,2]]){for(const[id,x]of i%2?[['3039',0],['3037',2],['3037',6]]:[['3037',0],['3037',4],['3039',8]])await H(id,R,x,z,h,r)}
  if(i<2)for(const x of[0,9])await H(i?'3004':'3010',W1,x,2+i,h,1)}
 for(let x=0;x<10;x+=2)await H('3043',R,x,3,h0+9,0);
 log.push('roof '+k.list.join(' | '));k.list.length=0;
 // garden
 await at('3470',2,0,0,0);
 for(const[x,z,c]of[[10,1,4],[12,2,14],[14,1,4],[13,3,5],[1,10,14],[0,13,4]]){await at('3062b',10,x,z,0);await at('33291',c,x,z,3)}
 for(const x of[4,5,6,7])for(const z of[1,2,3])if(z<4)await at(((x+z)%2)?'3070b':'3070b',(x+z)%2?71:19,x,z,0);
 await man(k,180,30,0,0,{t:1,l:72,h:6});
 log.push('garden '+k.list.join(' | '));
 k.auto();save(k,'rumah',{name:'Rumah kecil',desc:'Rumah bata dengan pintu, jendela, pohon, dan penghuninya.',level:'Mudah'});
}
{ // small car, front at -z, 4 wide x 12 long
 const k=mk(),{at}=k,C=4;
 const ax=[];for(const z of[1,8])ax.push(await at('4600',0,1,z,0));
 await at('2445',72,1,0,1,1);
 k.next();await at('3788',C,0,1,2,0,1);await at('3788',C,0,8,2,0,1);
 k.next();const hl=[await at('4070',C,0,0,2),await at('4070',C,3,0,2)];await at('3004',0,1,0,2);
 k.next();await at('3020',C,0,1,4);await at('3020',C,0,0,5);await at('2431',C,0,2,5);
 await at('3031',72,0,3,2);await at('3710',72,0,7,2);
 k.next();await at('3010',C,0,3,3,1);await at('3010',C,3,3,3,1);await at('3010',C,0,7,3);
 k.next();await at('3829c01',0,1,3,3);
 k.next();await at('3020',C,0,10,2);await at('3020',C,0,10,3);await at('3031',C,0,8,4);
 k.next();await at('87079',15,0,8,5);await at('2431',C,0,10,5);await at('3070b',36,0,11,5);await at('3070b',36,3,11,5);await at('3069b',C,1,11,5);
 log.push('car '+k.list.join(' | '));k.list.length=0;
 k.next();await at('3823',47,0,2,6,0,1);await at('3823',47,0,6,6,2,1);await at('3031',C,0,3,12);await at('87079',C,0,3,13);await at('87079',C,0,5,13);
 k.next();for(const h of hl)await k.join('98138',46,h,c=>c.prof.g==='M'&&Math.abs(c.d.y)<.1&&c.prof.kind==='C',c=>c.prof.g==='F');
 k.next();for(const x of ax)for(const s of[1,-1]){const w=await k.join('4624',15,x,c=>c.prof.g==='M'&&c.d.x*s>.9,c=>c.prof.g==='F');if(w)await k.join('3641',0,w,c=>c.prof.g==='M'&&c.prof.kind==='W',c=>c.prof.g==='F')}
 log.push('car top '+k.list.join(' | '));{const lo=Math.max(...[...W.bricks.values()].map(b=>b.box.max.y)),B=[...W.bricks.values()];for(const b of B)W.removeBrick(b);for(const b of B)W.addBrick(W.makeBrick(b.part,b.col,new T.Matrix4().makeTranslation(0,-lo,0).multiply(b.m),b.id,b.step))}
 save(k,'mobil',{name:'Mobil merah',desc:'Mobil dengan kaca depan, lampu, dan ban karet.',level:'Mudah'});
}

const M='58120',vec2=a=>new T.Vector3(...({x:[1,0,0],y:[0,1,0],z:[0,0,1],'-x':[-1,0,0],'-y':[0,-1,0],'-z':[0,0,-1]})[a]),put2=(k,p,c,m,t)=>k.put(p,c,m,t),FOOT=['x','y','z'];
{ // GEAR WALL: five gears in a row on a technic wall. gears at z=1, walls at z=2 and 4, motor behind
 const k=mk(),{at,on,next}=k,y=-62,X=h=>160+20*h;
 await k.raw('3867',72,160,0,160); next();
 for(const z of[2,4])for(const x of[0,8])await at('3008',1,x,z,0);
 next();
 for(const z of[2,4]){await at('3010',15,0,z,3);await at('3008',15,4,z,3);await at('3010',15,12,z,3)}
 next();
 for(const z of[2,4])await at('3703',71,0,z,6);
 next();
 await at('2456',72,1,6,0,1);await at('3795',72,1,6,3,1);
 next();
 await on(M,71,'z','z',X(-6),y,100);
 next();
 for(const x of[0,8,15])await at('3623',4,x,2,9,1);
 next();
 await on('32073',71,'x','z',X(-6),y,70);await on('3647',4,'z','z',X(-6),y,30);
 next();
 await on('3705',0,'x','z',X(-4),y,60);await on('3648b',14,'z','z',X(-4),y,30);
 next();
 await on('3705',0,'x','z',X(0),y,60);await on('3649',1,'z','z',X(0),y,30);
 next();
 await on('32073',71,'x','z',X(3),y,50);await on('3647',4,'z','z',X(3),y,30);await on('6041',25,'z','z',X(3),y,8);
 next();
 await on('3705',0,'x','z',X(5),y,60);await on('3648b',10,'z','z',X(5),y,30);
 log.push('GEAR '+k.run());save(k,'gir',{name:'Dinding gir',desc:'Satu motor memutar lima gir. Bandingkan gir 8, 24, dan 40 gigi: makin besar, makin lambat.',level:'Mudah'});
}
{ // WINDMILL. tower 6 wide (x5..10), z: blades 3,4 | hub gear 5 | wall 6 | gears 7 | wall 8 | motor 9..14
 const k=mk(),{at,on,next}=k,X0=5,Z=6,cx=(X0+3)*20,W1=19,R=320;
 await k.raw('3867',2,160,0,160); next();
 const ring=async(h,odd,id6,id4,id3,id1,c)=>{ if(odd){for(const z of[0,2])await at(id4,c,X0+1,Z+z,h);for(const x of[0,5])await at(id3,c,X0+x,Z,h,1)}else{for(const z of[0,2])await at(id6,c,X0,Z+z,h);for(const x of[0,5])await at(id1,c,X0+x,Z+1,h)} };
 const br=(h,odd,c=W1)=>ring(h,odd,'3009','3010','3622','3005',c), pl=(h,odd,c=72)=>ring(h,odd,'3666','3710','3623','3024',c);
 await br(0,0,72); next(); await br(3,1); next(); await br(6,0); next(); await pl(9,1);await pl(10,0); next();
 await ring(11,0,'3894','3010','3622','3005',W1); next();
 for(const h of[0,3,6])await at('2456',72,X0+2,Z+3,h,1);
 next();
 const y1=-(8*11+14),y2=y1-40;
 await on(M,71,'z','z',cx,y1,(Z+3)*20); next();
 await on('3705',0,'x','z',cx,y1,(Z+2)*20);await on('3647',4,'z','z',cx,y1,(Z+1.5)*20); next();
 await pl(14,1);await pl(15,0); next();
 await ring(16,0,'3894','3010','3622','3005',W1); next();
 await on('3706',0,'x','z',cx,y2,(Z+0)*20);await on('3648b',14,'z','z',cx,y2,(Z+1.5)*20); next();
 await br(19,1); next();
 for(const[z,r]of[[0,0],[2,2]]){await at('3037',R,X0,Z+z,22,r);await at('3039',R,X0+4,Z+z,22,r)} next();
 for(const x of[0,2,4])await at('3043',R,X0+x,Z+1,25,0); next();
 const zg=(Z-.5)*20,za=(Z-1.5)*20,zb=(Z-2.5)*20;
 await on('32498',0,'z','z',cx,y2,zg);for(const s of[-1,1])await on('2780',0,'x','z',cx+20*s,y2,(Z-1)*20); next();
 await k.raw('3895',4,cx,y2-10,za); next();
 for(const s of[-1,1])await on('4519',71,'x','z',cx,y2+20*s,(Z-1.5)*20);
 await k.basis('3895',4,'y','-x','z',cx+10,y2,zb); next();
 // sails: bricks on one flank of each arm, pinwheel style
 for(const j of[0,1]){await k.raw('3010',15,cx+80,y2-34-24*j,za)} 
 for(const j of[0,1]){await k.raw('3010',15,cx-80,y2+14+24*j,za)} next();
 for(const j of[0,1]){await k.basis('3010',15,'y','-x','z',cx+34+24*j,y2+80,zb)}
 for(const j of[0,1]){await k.basis('3010',15,'y','-x','z',cx-14-24*j,y2-80,zb)} next();
 for(const[x,z,c]of[[1,1,4],[13,2,14],[2,13,5],[14,12,4]]){await at('3062b',10,x,z,0);await at('33291',c,x,z,3)}
 log.push('MILL '+k.run());save(k,'kincir',{name:'Kincir angin',desc:'Motor di belakang menara, gir 8 ke 24 gigi memperlambat putaran baling-balingnya.',level:'Sedang'});
}
{ // BUGGY. rails x0 and x5, 14 long; motor lies along z and drives the rear axle through a bevel pair
 const k=mk(),{at,on,next}=k,h=4,y=-(8*h+14),C=2,D=72,Zf=20,Zr=220;
 for(const x of[0,5])await at('32018',D,x,0,h,1);
 await at('3701',D,1,8,h); next();
 await at('3666',D,0,8,h+3);await at('3666',D,0,0,h+3);await at('3666',D,0,13,h+3); next();
 await k.basis(M,71,'-x','y','-z',60,y,160);for(const s of[-1,1])await on('2780',0,'x','z',60+20*s,y,160); next();
 await on('4519',71,'x','z',60,y,170);await on('32270',0,'z','z',60,y,190); next();
 await on('3737',0,'x','x',60,y,Zr);await on('32269',19,'z','x',40,y,Zr);await on('3737',0,'x','x',60,y,Zf); next();
 for(const x of[0,5]){await at('3710',C,x,1,h+3,1);await at('3623',C,x,5,h+3,1);await at('3710',C,x,9,h+3,1)} next();
 const hl=[await at('4070',C,1,0,h+4),await at('4070',C,4,0,h+4)];await at('3004',0,2,0,h+4);
 for(const x of[0,5])await at('3008',C,x,0,h+4,1); next();
 await at('3036',C,0,0,h+7,1); next();
 await at('3037',C,1,0,h+8);await at('3040b',C,0,0,h+8);await at('3040b',C,5,0,h+8);await at('3823',47,1,2,h+8,0,1); next();
 await at('3829c01',0,1,4,h+8);for(const x of[1,3])await at('4079',4,x,5,h+8,0); next();
 for(const x of[0,5])await at('3005',C,x,13,h+4);for(const x of[0,5])await at('3005',C,x,13,h+7);await at('3795',C,0,12,h+10);await at('6636',15,0,12,h+11);await at('6636',15,0,13,h+11); next();
 for(const q of hl)await k.join('98138',46,q,c=>c.prof.g==='M'&&Math.abs(c.d.y)<.1&&c.prof.kind==='C',c=>c.prof.g==='F'); next();
 for(const z of[Zf,Zr]){for(const s of[-1,1]){const w=await on('55982',15,'z',s<0?'x':'-x',60+s*81,y,z);await k.join('58090',0,w,c=>c.prof.kind==='W',c=>c.prof.g==='F')} next()}
 k.floor();log.push('BUGGY '+k.run());save(k,'buggy',{name:'Buggy bermotor',desc:'Motor memutar gandar belakang lewat gir siku. Nyalakan, dan buggy ini benar-benar melaju.',level:'Sedang'});
}
{ // ROBOT: 10 wide, 6 deep. motor lies along x inside the torso; a 24-tooth gear turns both arms
 const k=mk(),{at,on,next}=k,C=14,D=72,G=71,F=11,cz=60;
 for(const x of[0,6])await at('3032',D,x,0,0,1); next();
 for(const h of[1,4,7]){for(const x of[1,7])await at('3001',h===4?C:G,x,1,h,1)} next();
 await at('3033',D,0,0,10); next();
 const wall=async(x,h)=>at('3666',C,x,0,h,1);
 for(const x of[0,2,9]){await wall(x,F);await wall(x,F+1)} next();
 for(const x of[0,2])await at('3894',C,x,0,F+2,1);await at('3009',C,9,0,F+2,1); next();
 const y1=-(8*(F+2)+14),y2=y1-40;
 await k.basis(M,G,'-z','y','x',60,y1,cz);
 next();
 await on('3705',0,'x','x',40,y1,cz);await on('3647',4,'z','x',30,y1,cz); next();
 for(const x of[0,2,9]){await wall(x,F+5);await wall(x,F+6)} next();
 for(const x of[0,2,9])await at('3894',C,x,0,F+7,1); next();
 await on('3708',0,'x','x',100,y2,cz);await on('3648b',4,'z','x',30,y2,cz); next();
 await at('3009',C,3,0,F);await at('3009',15,3,0,F+3);await at('3009',C,3,0,F+6);await at('3009',C,3,0,F+9);await at('3666',C,3,0,F+12); next();
 for(const x of[0,2,9])await at('3009',C,x,0,F+10,1); next();
 await at('3033',D,0,0,F+13); next();
 // head
 await at('4032b',D,4,2,F+14); next();
 const H=F+15;await at('3010',0,3,1,H);await at('3001',G,3,2,H);await at('3010',G,3,4,H); next();
 const e=[await at('4070',G,3,1,H+3),await at('4070',G,6,1,H+3)];await at('3004',G,4,1,H+3);await at('3010',G,3,2,H+3);await at('3001',G,3,3,H+3);
 for(const q of e)await k.join('98138',36,q,c=>c.prof.g==='M'&&Math.abs(c.d.y)<.1&&c.prof.kind==='C',c=>c.prof.g==='F'); next();
 await at('3031',C,3,1,H+6);await at('3957a',D,4,3,H+7);await at('3062b',4,5,2,H+7); next();
 for(const[x,s]of[[-10,1],[210,1]])await k.basis('32348',G,'-z','-x','y',x,y2,cz);
 log.push('ROBOT '+k.run());save(k,'robot',{name:'Robot tangan putar',desc:'Motor tersembunyi di badan memutar kedua lengannya. Girnya kelihatan dari celah depan.',level:'Menantang'});
}

{ // ROBOT SKELETON: every limb hangs on a ball joint
 const k=mk(),{basis,next}=k,G=71,C=1,D=0;
 const S=(p,g)=>p.cons.filter(c=>c.prof.kind==='S'&&c.prof.g===g);
 // hang a part by its socket on a ball at P; X,Y,Z = where the part's axes point
 const hang=async(id,c,P,X,Y,Z,g='F',n=0)=>{const p=await L.getPart(L.resolveId(id)),m=new T.Matrix4().makeBasis(vec2(X),vec2(Y),vec2(Z)),o=S(p,g)[n].p.clone().applyMatrix4(m);m.setPosition(P.x-o.x,P.y-o.y,P.z-o.z);return put2(k,p,c,m,id)};
 const balls=b=>b.cons.filter(c=>c.prof.kind==='S'&&c.prof.g==='M').map(c=>c.p);
 const body=await basis('98590',G,'x','y','z',0,0,0),B=balls(body),at=(x,y)=>B.reduce((a,p)=>Math.hypot(p.x-x,p.y-y)<Math.hypot(a.x-x,a.y-y)?p:a);next();
 const low=b=>balls(b).reduce((a,p)=>p.y>a.y?p:a);
 for(const s of[-1,1]){const up=await hang('90607',C,at(20*s,80),'z','-x','-y');const kn=await hang('90607',G,low(up),'z','-x','-y');next();out.kn=0;const f=await hang('32475',D,low(kn),...FOOT);next()}
 for(const s of[-1,1]){const up=await hang('90611',C,at(40*s,0),'z','-x','-y');const el=await hang('90611',G,low(up),'z','-x','-y');next();await hang('93575',D,low(el),'z','-x','-y');next()}
 const head=await hang('57910',C,at(0,-20),'y','z','x');next();
 const studs=head.cons.filter(c=>c.prof.stud).sort((a,b)=>a.p.y-b.p.y).slice(0,2);
 for(const q of studs){const p=await L.getPart('98138'),m=new T.Matrix4().makeBasis(vec2('y'),vec2('z'),vec2('x')),F=p.cons.find(c=>c.prof.g==='F'&&c.d.y<-.9&&c.prof.secs[0][1]===6),o=F.p.clone().applyMatrix4(m);m.setPosition(q.p.x-o.x,q.p.y-o.y,q.p.z-o.z);await put2(k,p,46,m,'eye')}
 const near=(x,y,z=0)=>W.allJoints().filter(j=>j.ball).reduce((a,j)=>j.p.distanceTo(new T.Vector3(x,y,z))<a.p.distanceTo(new T.Vector3(x,y,z))?j:a);
 const bend=(j,ax,deg)=>{const R=new T.Matrix4().makeTranslation(j.p.x,j.p.y,j.p.z).multiply(new T.Matrix4().makeRotationAxis(vec2(ax),deg*Math.PI/180)).multiply(new T.Matrix4().makeTranslation(-j.p.x,-j.p.y,-j.p.z));const l=[...j.sides[0]].map(i=>W.bricks.get(i));for(const b of l)W.removeBrick(b);for(const b of l)W.addBrick(W.makeBrick(b.part,b.col,R.clone().multiply(b.m),b.id,b.step))};
 for(const s of[-1,1]){bend(near(20*s,80),'z',-s*10);bend(near(s*(20+240*Math.sin(Math.PI/18)),80+240*Math.cos(Math.PI/18)),'z',s*10);bend(near(40*s,0),'z',-s*14);bend(near(s*(40+60*Math.sin(14*Math.PI/180)),60*Math.cos(14*Math.PI/180)),'x',28)}
 const AL=[...W.bricks.values()];for(let i=0;i<AL.length;i++)for(let j=i+1;j<AL.length;j++)if(W.clash(AL[i].part,AL[i].m,AL[i].inv,AL[i].box,AL[j]))log.push('  FINAL CLASH '+AL[i].part.id+' '+AL[j].part.id);
 k.floor();const J=W.allJoints();log.push('SKELETON joints '+J.length+' '+J.map(j=>(j.ball?'ball':'hinge')+j.sides.map(s=>s.size)).join(' '));
 save(k,'rangka',{name:'Rangka robot',desc:'Robot dengan sendi bola di pinggul, lutut, bahu, siku, dan leher. Buka jadi, lalu klik Pose.',level:'Mudah'});
}

const balls=b=>b.cons.filter(c=>c.prof.kind==='S'&&c.prof.g==='M').map(c=>c.p),pickBall=(b,x,y,z=0)=>balls(b).reduce((a,p)=>Math.hypot(p.x-x,p.y-y,p.z-z)<Math.hypot(a.x-x,a.y-y,a.z-z)?p:a),lowBall=b=>balls(b).reduce((a,p)=>p.y>a.y?p:a);
const hang=async(k,id,c,P,X,Y,Z)=>{const p=await L.getPart(L.resolveId(id)),m=new T.Matrix4().makeBasis(vec2(X),vec2(Y),vec2(Z)),o=p.cons.find(q=>q.prof.kind==='S'&&q.prof.g==='F').p.clone().applyMatrix4(m);m.setPosition(P.x-o.x,P.y-o.y,P.z-o.z);return put2(k,p,c,m,id)};
const DOWNL=['z','-x','-y'];
const bendAt=(x,y,z,ax,deg,side=0)=>{const v=new T.Vector3(x,y,z),j=W.allJoints().reduce((a,j)=>j.p.distanceTo(v)<a.p.distanceTo(v)?j:a),R=new T.Matrix4().makeTranslation(j.p.x,j.p.y,j.p.z).multiply(new T.Matrix4().makeRotationAxis(vec2(ax),deg*Math.PI/180)).multiply(new T.Matrix4().makeTranslation(-j.p.x,-j.p.y,-j.p.z)),l=[...j.sides[side]].map(i=>W.bricks.get(i));for(const b of l)W.removeBrick(b);for(const b of l)W.addBrick(W.makeBrick(b.part,b.col,R.clone().multiply(b.m),b.id,b.step))};
const recheck=k=>{k.list.length=0;const A=[...W.bricks.values()];for(let i=0;i<A.length;i++)for(let j=i+1;j<A.length;j++)if(A[i].box.intersectsBox(A[j].box)&&W.clash(A[i].part,A[i].m,A[i].inv,A[i].box,A[j]))k.list.push('FINAL '+A[i].part.id+'~'+A[i].m.elements.slice(12,15).map(Math.round)+' '+A[j].part.id+'~'+A[j].m.elements.slice(12,15).map(Math.round))};
{ // DESK FAN
 const k=mk(),{at,on,next}=k;
 await at('3958',0,0,0,0); next();
 for(const h of[1,4,7,10])await at('3003',h%2?15:1,2,2,h); next();
 await on(M,71,'z','z',60,-134,0); next();
 await on('4519',0,'x','z',60,-134,-10);await on('41530',1,'z','z',60,-134,-20); next();
 for(const[x,c]of[[1,4],[2,14],[3,2],[4,1]])await at('98138',c,x,0,1);
 log.push('FAN '+k.run());save(k,'kipas',{name:'Kipas angin',desc:'Set bermotor paling sederhana: satu motor, satu gandar, satu baling-baling.',level:'Mudah'});
}
{ // FERRIS WHEEL. z cells: posts 0, gear 1, arms 2 and 3, cabins 4-7, arms 8 and 9, posts 10
 const k=mk(),{at,on,raw,basis,next}=k,X0=12,Z0=12,zc=c=>(Z0+c)*20,cx=(X0+4)*20,y=-(8*16+14),ARM=15;
 await raw('3811',2,320,0,320); next();
 for(const z of[0,10])for(const x of[0,6])for(let i=0;i<5;i++)await at('3004',i%2?1:71,X0+x,Z0+z,i*3); next();
 for(const z of[0,10])for(const x of[0,6])await at('3023',71,X0+x,Z0+z,15); next();
 for(const z of[0,10])await at('3702',1,X0,Z0+z,16); next();
 for(const h of[0,3,6,9])await at('2456',72,X0+6,Z0-6,h,1);await at('3795',72,X0+6,Z0-6,12,1);await at('3795',72,X0+6,Z0-6,13,1); next();
 await basis(M,71,'-x','y','-z',cx+60,y,zc(0));await on('4519',71,'x','z',cx+60,y,zc(.5));await on('32270',4,'z','z',cx+60,y,zc(1.5)); next();
 await on('3708',0,'x','z',cx,y,zc(5.5));await on('32498',0,'z','z',cx,y,zc(1.5)); next();
 for(const s of[-1,1])await on('2780',0,'x','z',cx+20*s,y,zc(2)); await raw('3895',ARM,cx,y-10,zc(2.5)); next();
 for(const s of[-1,1])await on('4519',71,'x','z',cx,y+20*s,zc(2.5)); await basis('3895',ARM,'y','-x','z',cx+10,y,zc(3.5)); next();
 await basis('3895',ARM,'y','-x','z',cx+10,y,zc(8.5));await raw('3895',ARM,cx,y-10,zc(9.5)); next();
 const cab=async(px,py,c,len)=>{await on(len,0,'x','z',px,py,zc(6));for(const z of[4.5,7.5])await raw('3700',c,px,py-10,zc(z));await k.raw('3020',72,px,py+14,zc(6),1);await k.raw('3020',c,px,py-18,zc(6),1);await raw('3068b',15,px,py+6,zc(6));next()};
 await cab(cx+100,y,4,'3707');await cab(cx-100,y,14,'3707');await cab(cx,y-100,1,'3706');await cab(cx,y+100,10,'3706');
 {const R=new T.Matrix4().makeTranslation(320,0,320).multiply(new T.Matrix4().makeRotationY(Math.PI)).multiply(new T.Matrix4().makeTranslation(-320,0,-320)),B=[...W.bricks.values()];for(const b of B)W.removeBrick(b);for(const b of B)W.addBrick(W.makeBrick(b.part,b.col,R.clone().multiply(b.m),b.id,b.step))}
 log.push('FERRIS '+k.run());recheck(k);save(k,'bianglala',{name:'Bianglala',desc:'Motor memutar roda besar, dan keempat kabinnya tetap menggantung tegak.',level:'Menantang'});
}
{ // CAROUSEL. motor lies flat, bevel gears turn the motion upright
 const k=mk(),{at,on,raw,next}=k,xc=60,zc=-40,yv=(y,l,id,c)=>on(id,c,'x','y',xc,y,zc);
 await at('3033',72,0,-3,0,1); next();
 await on(M,71,'z','z',60,-38,0);await on('32062',0,'x','z',60,-38,0);await on('32270',4,'z','z',60,-38,-10); next();
 for(const x of[0,5]){for(const h of[1,4])await at('3004',14,x,-3,h,1);for(const h of[7,8])await at('3023',4,x,-3,h,1)} next();
 await on('32269',19,'z','y',xc,-58,zc);await at('32001',72,0,-3,9);await yv(-84,80,'3705',71); next();
 await raw('3941',4,xc,-112,zc);await raw('11213',15,xc,-120,zc); next();
 await raw('3941',14,xc,-144,zc);await raw('3941',4,xc,-168,zc);await raw('3941',14,xc,-192,zc); next();
 for(const[x,z,c]of[[2,0,1],[-3,0,2],[0,2,5],[0,-3,25],[2,-1,1],[-3,-1,2],[-1,2,5],[-1,-3,25]]){await at('3005',c,x+3,z-2,15);await at('3062b',15,x+3,z-2,18);await at('4589',c,x+3,z-2,21)} next();
 await raw('11213',1,xc,-200,zc);await raw('3943b',4,xc,-248,zc); next();
 log.push('CAROUSEL '+k.run());recheck(k);save(k,'komidi',{name:'Komidi putar',desc:'Gir siku membelokkan putaran motor yang rebah menjadi putaran tegak.',level:'Sedang'});
}
{ // PROPELLER PLANE. nose at -z, two studs wide
 const k=mk(),{at,on,raw,next}=k,h=7,y=-(8*(h+2)+30);
 await at('4600',72,2,3,0);for(const i of[1,4])await at('3003',72,2,3,i); next();
 await at('3029',4,-3,2,h); next();
 await at('3034',15,2,0,h+1,1); next();
 await on(M,71,'z','z',60,y,0); next();
 await at('3003',4,2,6,h+2);await at('3795',4,2,6,h+5,1); next();
 await at('3039',47,2,6,h+6);await at('3003',4,2,8,h+6); next();
 await at('3795',4,0,10,h+6);await at('3039',4,2,10,h+7); next();
 for(const x of[-3,7]){await at('3068b',15,x,3,h+1);} 
 await on('4519',0,'x','z',60,y,-10);await on('2952',0,'z','z',60,y,-25); next();
 const ax=[...W.bricks.values()].find(b=>b.part.id==='4600');for(const s of[1,-1]){const w=await k.join('4624',15,ax,c=>c.prof.g==='M'&&c.d.x*s>.9,c=>c.prof.g==='F');if(w)await k.join('3641',0,w,c=>c.prof.kind==='W',c=>c.prof.g==='F')}
 k.floor();log.push('PLANE '+k.run());save(k,'pesawat',{name:'Pesawat baling-baling',desc:'Motor jadi badan pesawat dan langsung memutar baling-baling di hidungnya.',level:'Mudah'});
}
{ // CRANE with a two-part boom that stays where you put it
 const k=mk(),{at,on,raw,next}=k,h=4,ax=1.5;
 for(const z of[1,7])await at('4600',0,2,z,0);await at('3034',72,2,1,1,1);await at('3034',72,2,1,2,1); next();
 await at('3036',14,0,1,3,1);await at('3036',14,0,1,4,1); next();
 for(const s of[-1,1])for(const zz of[2,8]){} 
 // tower: hole row along x at height h+3
 for(const x of[1,4])for(const i of[0,1])await at('3701',14,x,5,5+i*3,1); next();
 const ty=-(8*8+14),tz=140; // upper bricks, middle hole
 for(const x of[2,3])await k.basis('32278',4,'-y','-x','-z',x*20+10,ty-0,tz-120); next();
 await on('3705',0,'x','x',60,ty,tz); next();
 const ez=tz-260;for(const x of[1,4])await k.basis('40490',15,'-y','-x','-z',x*20+10,ty,ez-60); await on('3705',0,'x','x',60,ty,ez); next();
 const hz=ez-140;await on('3705',0,'x','x',60,ty,hz);for(const x of[2,3])await k.basis('3700',0,'z','y','-x',x*20+10,ty-10,hz);await raw('3022',14,60,ty+14,hz);await raw('3003',4,60,ty+22,hz); next();
 await at('3003',14,0,1,5);await at('3003',47,0,1,8);await at('3022',14,0,1,11); next();
 for(const x of[...W.bricks.values()].filter(b=>b.part.id==='4600'))for(const s of[1,-1]){const w=await k.join('4624',15,x,c=>c.prof.g==='M'&&c.d.x*s>.9,c=>c.prof.g==='F');if(w)await k.join('3641',0,w,c=>c.prof.kind==='W',c=>c.prof.g==='F')} next();
 const drafts=k.list.join(' | ');bendAt(60,ty,tz,'x',-45);bendAt(60,ty-260*Math.sin(Math.PI/4),tz-260*Math.cos(Math.PI/4),'x',70);
 {const b=[...W.bricks.values()].filter(b=>b.part.id==='3700')[0];const c=b.m.elements;const v=new T.Vector3(0,10,0).applyMatrix4(b.m);bendAt(60,v.y,v.z,'x',-25)}
 k.floor();recheck(k);log.push('CRANE draft '+drafts+' joints '+W.allJoints().map(j=>j.sides.map(s=>s.size)));
 save(k,'derek',{name:'Truk derek',desc:'Lengannya dua ruas. Buka jadi, klik Pose, lalu atur setinggi yang kamu mau.',level:'Sedang'});
}
{ // MECH: brick torso, ball-jointed limbs, arm cannons
 const k=mk(),{at,raw,basis,next}=k,C=2,G=72,W1=14;
 const hipR=await raw('57909',G,60,0,0),hipL=await basis('57909',G,'-x','y','-z',20,0,0); next();
 await raw('3020',W1,40,-8,0); next();
 for(const i of[0,1])await raw('3001',i?W1:C,40,-32-24*i,0); await raw('3020',G,40,-64,0); next();
 const shR=await raw('57909',G,60,-88,0),shL=await basis('57909',G,'-x','y','-z',20,-88,0); next();
 await raw('3020',C,40,-96,0);await raw('3010',W1,40,-120,10).catch(()=>{});
 const eyes=[];for(const x of[10,70])eyes.push(await raw('4070',C,x,-120,-10));await raw('3004',0,40,-120,-10); next();
 await raw('3020',W1,40,-128,0);for(const x of[10,70])await raw('3957a',0,x,-136,10); next();
 for(const e of eyes)await k.join('98138',36,e,c=>c.prof.g==='M'&&Math.abs(c.d.y)<.1&&c.prof.kind==='C',c=>c.prof.g==='F'); next();
 for(const[b,s]of[[hipR,1],[hipL,-1]]){const p=lowBall(b),u=await hang(k,'90611',C,p,...DOWNL),l=await hang(k,'90611',71,lowBall(u),...DOWNL);next();await hang(k,'32475',0,lowBall(l),'x','y','z');next()}
 for(const[b,s]of[[shR,1],[shL,-1]]){const p=lowBall(b),q=await hang(k,'57910',W1,p,'-y','z','-x');const st=q.cons.filter(c=>c.prof.stud).reduce((v,c)=>v.add(c.p),new T.Vector3()).divideScalar(4);
  await basis('3941',71,'x','z','-y',st.x,st.y,st.z-24);await basis('3941',G,'x','z','-y',st.x,st.y,st.z-48);await basis('3942c',36,'x','z','-y',st.x,st.y,st.z-96);next()}
 k.floor();recheck(k);log.push('MECH joints '+W.allJoints().length);save(k,'mecha',{name:'Mecha meriam',desc:'Badan dari bata, kaki dan lengan bersendi bola. Arahkan meriamnya lewat mode Pose.',level:'Sedang'});
}
{ // ROBOT DOG. head at -z
 const k=mk(),{raw,basis,next}=k,C=4,G=71;
 const F=[await raw('17114',72,40,0,0),await raw('17114',72,40,0,120)]; await raw('3034',G,40,-8,60,1); next();
 for(const z of[20,100])await raw('3001',C,40,-32,z,1); next();
 const nk=await basis('57909',72,'-z','y','x',40,-56,0),tl=await basis('57909',72,'z','y','-x',40,-56,120);await raw('3001',G,40,-56,60,1); next();
 await raw('3034',C,40,-64,60,1); next();
 const hd=await hang(k,'57910',C,balls(nk)[0],'z','y','-x'),e=hd.m.elements,hx=e[12],hy=e[13],hz=e[14]; next();
 const ey=[];for(const d of[-10,10])ey.push(await raw('4070',G,hx+d,hy-24,hz-10));await raw('3004',G,hx,hy-24,hz+10); next();
 for(const q of ey)await k.join('98138',0,q,c=>c.prof.g==='M'&&Math.abs(c.d.y)<.1&&c.prof.kind==='C',c=>c.prof.g==='F');for(const d of[-10,10]){const p=await L.getPart('54200'),f=p.cons.find(c=>c.prof.g==='F'&&c.d.y<-.9);await raw('54200',C,hx+d-f.p.x,hy-24-f.p.y,hz+10-f.p.z)}; next();
 await hang(k,'90611',G,balls(tl)[0],'z','x','y'); next();
 for(const f of F){for(const p of balls(f)){const u=await hang(k,'90611',C,p,...DOWNL);await hang(k,'90612',G,lowBall(u),...DOWNL)}next()}
 for(const x of[0,80]){bendAt(x,10,0,'x',-18);bendAt(x,10,120,'x',18)}
 for(const x of[0,80]){bendAt(x,10+60*Math.cos(Math.PI/10),0+60*Math.sin(Math.PI/10)*1,'x',30);bendAt(x,10+60*Math.cos(Math.PI/10),120-60*Math.sin(Math.PI/10),'x',-30)}
 bendAt(40,-46,160,'x',-35);
 k.floor();recheck(k);log.push('DOG joints '+W.allJoints().length);save(k,'anjing',{name:'Anjing robot',desc:'Kaki, leher, dan ekornya bersendi bola. Bisa duduk, berdiri, atau berlari lewat mode Pose.',level:'Sedang'});
}
{ // COFFEE STALL
 const k=mk(),{at,raw,next}=k,W1=19;
 await raw('3867',72,160,0,160); next();
 for(let c=0;c<6;c++){const h=c*3,o=c%2;if(o){await at('3008',W1,4,11,h);await at('3004',W1,3,10,h,1);await at('3004',W1,12,10,h,1)}else{await at('3008',W1,3,11,h);await at('3004',W1,11,11,h)}
  if(o){await at('3004',W1,3,8,h,1);await at('3004',W1,12,8,h,1)}else{await at('3622',W1,3,8,h,1);await at('3622',W1,12,8,h,1)}} next();
 for(const x of[3,12])for(let i=0;i<6;i++)await at('3005',70,x,4,i*3); next();
 for(let i=0;i<2;i++){await at('3008',i?70:6,4,5,i*3);}await at('2431',19,4,5,6);await at('3710',19,8,5,6); next();
 for(const[x,c]of[[8,15],[9,4],[11,47]])await at('3062b',c,x,5,7);await at('98138',14,10,5,7); next();
 await man(k,140,170,0,0,{t:4,l:1,h:0}); next();
 for(let i=0;i<5;i++)await at('3034',i%2?15:4,3+i*2,4,18,1); next();
 for(const x of[5,9]){await at('3062b',0,x,2,0);await at('4740',4,x,2,3)} next();
 save(k,'warung',{name:'Warung kopi',desc:'Warung dengan atap belang, meja saji, bangku, dan penjaganya.',level:'Mudah'});
}
{ // STEPPED TEMPLE
 const k=mk(),{at,raw,next}=k,X=2,n0=12,cols=[72,71,72,71,72];
 await raw('3867',2,160,0,160); next();
 const run=async(len,x,z,h,r,c)=>{let i=0;for(const s of({12:[4,4,4],10:[4,2,4],8:[4,4],6:[3,3],4:[4],2:[2]})[len]){await at({4:'3001',3:'3002',2:'3003'}[s],c,r?x:x+i,r?z+i:z,h,r);i+=s}};
 for(let t=0;t<5;t++){const n=n0-2*t,o=X+t,h=t*3,c=cols[t];await run(n,o,o,h,0,c);if(n>2)await run(n,o,o+n-2,h,0,c);if(n>4){await run(n-4,o,o+2,h,1,c);await run(n-4,o+n-2,o+2,h,1,c)}next();
  for(const x of[o,o+n-1])for(const z of[o,o+n-1])await at('4589',15,x,z,h+3);if(t%2)next()}
 await at('3941',71,7,7,15);await at('3941',72,7,7,18);await at('3942c',15,7,7,21); next();
 recheck(k);save(k,'candi',{name:'Candi berundak',desc:'Lima teras bata abu-abu dengan stupa kecil di setiap sudut.',level:'Mudah'});
}
return{out,log}}'''
with sync_playwright() as p:
    port=start();b,pg=page(p,port,url='/__lab.html');pg.wait_for_function('window.ok',timeout=60000);r=pg.evaluate(JS);b.close()
print('\n'.join(r['log']));print([(o['id'],o['n'],o['steps']) for o in r['out']])
ORDER='bianglala buggy mecha komidi anjing pesawat kincir warung derek rangka gir kipas robot rumah candi mobil'.split()
TAG=dict(rangka='pose',derek='pose',mecha='pose',anjing='pose',rumah='diam',mobil='diam',warung='diam',candi='diam')
o={x['id']:dict(x,tag=TAG.get(x['id'],'motor')) for x in r['out']};assert len(o)==len(ORDER)
json.dump([o[i] for i in ORDER],open(APP+'/data/sets.json','w'))

