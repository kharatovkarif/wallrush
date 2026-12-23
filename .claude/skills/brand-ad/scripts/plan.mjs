// The whole game shown in the ad, checked move by move against the real game engine.
import * as E from '/home/user/wallrush/public/js/engine.js';
import fs from 'fs';
let s=E.initialState('quad');
const P=(r,c)=>({type:'pawn',r,c}), H=(r,c)=>({type:'wall',o:'h',r,c}), V=(r,c)=>({type:'wall',o:'v',r,c});
const R=[H(7,4), H(7,6),V(5,3),H(3,4),V(3,7),H(2,7),V(4,5)];
const Y=[V(8,5), V(7,7),H(6,4),H(2,5),V(3,3),V(4,2),H(5,5)];
const G=[V(8,4), V(5,7),V(6,6),H(3,6),V(2,2),V(4,6),H(4,4)];
const B=[P(9,5),P(8,5),V(6,2),H(2,3),P(9,5),P(8,5),P(9,5),P(8,5)];
const log=[]; const names=['blue','red','yellow','green'];
const go=(m,why='')=>{const p=s.turn; const before=E.distanceLeft(s,p); if(!E.applyMove(s,m)){console.log('ILLEGAL',names[p],JSON.stringify(m),why,JSON.stringify(E.pawnMoves(s,p)));process.exit(1);} log.push({p,...m});};
go(B[0]);go(P(5,1));go(P(1,5));go(P(5,9));
for(let i=0;i<7;i++){go(B[i+1]);go(R[i]);go(Y[i]);go(G[i]);}
const freeze=log.length;
console.log('freeze: turn',names[s.turn],'left',s.left.join(),'pawns',JSON.stringify(s.pawns),'dist',[0,1,2,3].map(p=>E.distanceLeft(s,p)).join());
const run=[P(9,5),P(10,5),P(10,4),P(10,3),P(9,3),P(7,3),P(7,4),P(7,5),P(7,6),P(6,6),P(6,5),P(6,4),P(5,4),P(5,5)];
const red=[P(6,1),P(7,1),P(8,1),P(8,2),P(8,3),P(6,3),P(7,3),P(7,4),P(7,5),P(7,6),P(6,6),P(6,5),P(6,4)];
const best=(p)=>{let b=null,bd=1e9;for(const m of E.pawnMoves(s,p)){const t=E.cloneState(s);t.pawns[p]={r:m.r,c:m.c};const d=E.distanceLeft(t,p);if(d<bd){bd=d;b=m;}}return P(b.r,b.c);};
for(let i=0;i<run.length;i++){go(run[i],'run'+i); if(s.winner!==null)break; go(red[i],'red'+i); go(best(2)); go(best(3)); if(s.winner!==null)break;}
console.log('winner',names[s.winner],'moves',log.length,'freeze at',freeze,'pawns',JSON.stringify(s.pawns),'dist',[0,1,2,3].map(p=>E.distanceLeft(s,p)).join());
fs.writeFileSync('game.json',JSON.stringify({log,freeze}));
