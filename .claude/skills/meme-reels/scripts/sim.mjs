import { initialState, applyMove, distanceLeft } from '/home/user/wallrush/public/js/engine.js';
import { ai4Move } from '/home/user/wallrush/public/js/ai4.js';
import fs from 'fs';
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const [A,B]=[+process.argv[2],+process.argv[3]], LV=['easy','normal','hard'];
for(let seed=A;seed<=B;seed++){
 const rnd=mulberry(seed*7919),levels=[0,1,2,3].map(()=>LV[Math.floor(rnd()*3)]);
 let s=initialState('quad');const D=[[0,1,2,3].map(p=>distanceLeft(s,p))],moves=[];let g=0;
 while(s.winner===null&&g++<130){const p=s.turn,m=ai4Move(s,levels[p],{rnd});if(!m||!applyMove(s,m))break;moves.push({p,...m});D.push([0,1,2,3].map(q=>distanceLeft(s,q)));}
 if(s.winner===null)continue;const n=moves.length,w=s.winner;if(n<50||n>100)continue;
 let near=0,ones=0,trip=0;const oneBy=new Set();
 for(let i=1;i<=n;i++){const m=moves[i-1],a=D[i-1],b=D[i];
  if(m.type==='wall'){const h=[0,1,2,3].filter(p=>p!==m.p&&b[p]-a[p]>=2);if(h.some(p=>a[p]<=2))near++;if(h.some(p=>a[p]===1))near++;if(h.length>=3&&h.every(p=>b[p]-a[p]>=4))trip++;}
  else if(b[m.p]===1&&a[m.p]>1&&i<n){ones++;oneBy.add(m.p);}}
 const runner=Math.min(...[0,1,2,3].filter(p=>p!==w).map(p=>D[n][p]));
 let worst=0;for(let i=20;i<n-6;i++)worst=Math.max(worst,D[i].filter((x,q)=>q!==w&&x<D[i][w]).length);
 const score=near*4+oneBy.size*3+trip*2+(runner<=1?6:runner<=2?3:0)+worst*2;
 if(score>=17){fs.writeFileSync(`games/g${seed}.json`,JSON.stringify({seed,levels,winner:w,moves}));console.log(JSON.stringify({score,seed,n,w,near,oneBy:[...oneBy],trip,runner,worst}));}
}
