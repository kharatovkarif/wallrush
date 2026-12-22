import fs from 'fs';
const B=484.5, BY=470;
const one=(f,l)=>[{f,label:l,d:0,w:420,rot:.05}];
const two=(f1,l1,f2,l2)=>[{f:f1,label:l1,d:0,w:350,x:310,y:BY+270,rot:-.07},{f:f2,label:l2,d:B*2,w:350,x:770,y:BY+710,rot:.07}];
const [b,r,y,g]=['#7aa6ff','#ff6b80','#ffd24a','#7dffb5'];
const K=[
[8,one('skeptic_kid','Yellow:'),[[2,'10 steps']]],
[14,one('bean_what','Blue:'),[[0,'7 steps']]],
[25,one('cj_loading','Red:'),[[1,'8 steps']]],
[32,one('cj_phone_happy','Green:'),[[3,'1 STEP']],'tense','GREEN: 1 STEP 😳',g],
[33,one('brain_left',"Blue's brain:"),[[1,'10 steps'],[3,'1 STEP']],null,'Blue blocked the WRONG guy 🤡',b],
[34,two('cj_smoke_calm','Red:','bean_what','Green:'),[[3,'3 steps']],null,'Red said NO ✋',r],
[40,one('roll_safe','Green:'),[[3,'1 STEP']],'tense','1 STEP… AGAIN 👀',g],
[43,two('hold_laugh','Yellow:','cj_scream','Green:'),[[3,'5 steps']],'big','BLOCKED TWICE 💀',y],
[46,two('old_man_laugh','Red:','kid_no_comment','Blue:'),[[0,'16 steps']],null,'Red to Blue: +10 steps 💀',r],
[47,one('bean_what','Green:'),[[3,'12 steps']]],
[49,two('watching_you','Blue:','cj_cry','Red:'),[[1,'30 steps']],'big',"Blue's revenge: +18 STEPS 😈",b],
[61,one('brain_left',"Blue's brain again:"),[[0,'24 steps'],[2,'4 steps'],[3,'17 steps']],null,'…and nobody watched YELLOW 👀',y],
[71,one('cj_phone_happy','Yellow:'),[[2,'1 STEP']],'tense','YELLOW: 1 STEP 😳',y],
];
const steps=[{ply:0,hold:B*2}];let prev=0;
for(const [p,react,tg,kind,cap,capColor] of K){
 if(p-1>prev)steps.push({plies:[prev+1,p-1],per:B});
 const big=kind==='big',t2=react.length>1;
 steps.push({ply:p,per:B,hold:B*(big?7:t2?5:3),react,cap,capColor,tags:tg.map(([pp,text])=>({p:pp,text})),
  sfx:kind==='tense'?['riser']:['impact'].concat(big?[{k:'trombone',d:B*2}]:[{k:'ooh',d:B}]),shake:kind==='tense'?0:big?18:8});prev=p;}
steps.push({plies:[72,74],per:B});
steps.push({ply:75,per:B,hold:B*7,react:two('old_man_laugh','Yellow:','cj_cry','Green:'),cap:'YELLOW WINS 🏆',capColor:y,tags:[{p:2,text:'WIN'},{p:3,text:'16 steps'}],sfx:['impact','win',{k:'crowd',d:B*3}],shake:14});
const end={dur:B*6,lines:[{t:'🟡 YELLOW WINS',px:92,c:y},{t:'Green: 1 step → 16 steps 💀',px:50},{t:'Which color are you?',px:54},{t:'🔵 🔴 🟡 🟢',px:90},{t:'WallRush · Google Play',px:60,c:'#ffd25a'},{t:'wallrush.online',px:54,c:'#ffd25a'}]};
fs.writeFileSync('c.json',JSON.stringify({beat:B,title:['He was 1 step from winning…','and ended 16 steps away 💀'],steps,end},null,1));
