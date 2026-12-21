import { initialState, applyMove, distanceLeft } from '/home/user/wallrush/public/js/engine.js';
import { ai4Move } from '/home/user/wallrush/public/js/ai4.js';
import fs from 'fs';
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const [A,B]=[+process.argv[2],+process.argv[3]]; const LV=['easy','normal','hard']; const res=[];
fs.mkdirSync('games',{recursive:true});
for (let seed=A; seed<=B; seed++){
  const rnd=mulberry(seed*7919); const levels=[0,1,2,3].map(()=>LV[Math.floor(rnd()*3)]);
  let s=initialState('quad'); const D=[[0,1,2,3].map(p=>distanceLeft(s,p))]; const moves=[]; let g=0;
  while(s.winner===null&&g++<400){const p=s.turn;const m=ai4Move(s,levels[p],{rnd});if(!m||!applyMove(s,m))break;moves.push({p,...m});D.push([0,1,2,3].map(q=>distanceLeft(s,q)));}
  if(s.winner===null) continue;
  const n=moves.length,w=s.winner; if(n<60||n>120) continue;
  // the winner was far behind mid-game, the loser was 1 step at the end
  let worstRank=0, worstAt=0; for(let i=Math.floor(n*.25);i<n-10;i++){const r=D[i].filter((x,q)=>q!==w&&x<D[i][w]).length; if(r>worstRank){worstRank=r;worstAt=i;}}
  const fin=D[n]; const runner=Math.min(...[0,1,2,3].filter(p=>p!==w).map(p=>fin[p]));
  const wallsUsedByW=moves.filter(m=>m.p===w&&m.type==='wall').length;
  // last-moment block by winner of the runner-up
  let lateBlock=0; for(let i=n-12;i<=n;i++){const m=moves[i-1]; if(m&&m.p===w&&m.type==='wall'){ for(let q=0;q<4;q++) if(q!==w&&D[i-1][q]<=2&&D[i][q]-D[i-1][q]>=2) lateBlock++; }}
  const score=(runner<=1?6:runner<=2?3:0)+worstRank*3+lateBlock*4+(wallsUsedByW<=4?3:0);
  res.push({seed,n,w,worstRank,worstAt,runner,wallsUsedByW,lateBlock,score});
  if(score>=12) fs.writeFileSync(`games/g${seed}.json`,JSON.stringify({seed,levels,winner:w,moves}));
}
res.sort((a,b)=>b.score-a.score); for(const r of res.slice(0,10)) console.log(JSON.stringify(r));
