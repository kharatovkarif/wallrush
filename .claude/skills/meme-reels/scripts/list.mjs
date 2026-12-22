import { initialState, applyMove, distanceLeft } from '/home/user/wallrush/public/js/engine.js';import fs from 'fs';
for(const id of process.argv.slice(2)){const g=JSON.parse(fs.readFileSync(`games/g${id}.json`));let s=initialState('quad'),D=[0,1,2,3].map(p=>distanceLeft(s,p));console.log('==',id,'winner','BRYG'[g.winner],'n',g.moves.length);
g.moves.forEach((m,i)=>{applyMove(s,m);const d=[0,1,2,3].map(p=>distanceLeft(s,p)),h=d.map((x,p)=>x-D[p]);
if(m.type==='wall'?h.some(x=>x>=2):d[m.p]<=2)console.log(i+1,'BRYG'[m.p],m.type,'BRYG change',h.join(),'| left',d.join());D=d;});}
