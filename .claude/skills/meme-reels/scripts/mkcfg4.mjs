import fs from 'fs';
const B=484.5;
const one=(f,l)=>[{f,label:l,d:0,w:420,rot:.05}];
const two=(f1,l1,f2,l2)=>[{f:f1,label:l1,d:0,w:350,rot:-.07},{f:f2,label:l2,d:B*2,w:350,rot:.07}];
const [b,r,y,g]=['#7aa6ff','#ff6b80','#ffd24a','#7dffb5'];
const K=[
[22,one('bean_what','Green:'),[[3,'7 steps']]],
[26,one('skeptic_kid','Yellow:'),[[2,'8 steps']]],
[30,two('old_man_laugh','Red:','cj_loading','Green:'),[[3,'15 steps']],'big','Red to Green: +10 STEPS 💀',r],
[34,two('cj_smoke_calm','Red:','cj_cry','Yellow:'),[[2,'18 steps']],null,'Red to Yellow: +12 STEPS 💀',r],
[37,one('cj_phone_happy','Blue:'),[[0,'1 STEP']],'tense','BLUE: 1 STEP 😳',b],
[38,two('jim_laugh','Red:','cj_scream','Green:'),[[3,'28 steps']],'big','GREEN AGAIN?! +14 STEPS 😭',g],
[40,two('handshake','Yellow & Green:','bean_what','Blue:'),[[0,'5 steps']],null,'Everyone blocks BLUE 🤝',y],
[44,one('hold_laugh','Green:'),[[0,'8 steps']]],
[60,two('roll_safe','Green:','cj_cry','Blue:'),[[0,'10 steps'],[1,'5 steps']],null,'Blue AGAIN… who is watching RED? 👀',b],
[71,one('brain_left',"Yellow's brain:"),[[1,'2 STEPS'],[0,'11 steps']],'dumb','Red: 2 steps. Yellow blocks BLUE 🤡',y],
[74,one('watching_you','Red:'),[[1,'1 STEP']],'tense','RED: 1 STEP 😳',r],
];
K.find(k=>k[0]===38)[1][0].w=280;
const fixed={60:[[780,690],[780,1190]]};
const steps=[{ply:0,hold:B*2}];let prev=0;
for(const [p,react,tg,kind,cap,capColor] of K){
 if(p-1>prev)steps.push({plies:[prev+1,p-1],per:B});
 const big=kind==='big',tense=kind==='tense',t2=react.length>1;
 steps.push({ply:p,per:B,hold:B*(big?7:t2?5:kind==='dumb'?5:tense?4:3),react,cap,capColor,tags:tg.map(([pp,text])=>({p:pp,text})),
  sfx:tense?['riser']:['impact'].concat(big||kind==='dumb'?[{k:'trombone',d:B*2}]:[{k:'ooh',d:B}]),shake:tense?0:big?18:8});if(fixed[p]){const st=steps.at(-1);st.fixed=true;st.react.forEach((q,i)=>[q.x,q.y]=fixed[p][i]);}prev=p;}
steps.push({plies:[75,77],per:B});
steps.push({ply:78,per:B,hold:B*7,react:two('old_man_laugh','Red:','kid_no_comment','Everyone else:'),cap:'RED WINS 🏆',capColor:r,tags:[{p:1,text:'WIN'},{p:3,text:'21 steps'}],sfx:['impact','win',{k:'crowd',d:B*3}],shake:14});
const end={dur:B*6,lines:[{t:'🔴 RED WINS',px:96,c:r},{t:'5 walls in a row… all on Blue 🤡',px:50},{t:'Who would YOU block?',px:56},{t:'🔵 🔴 🟡 🟢',px:90},{t:'WallRush · Google Play',px:60,c:'#ffd25a'},{t:'wallrush.online',px:54,c:'#ffd25a'}]};
fs.writeFileSync('c.json',JSON.stringify({beat:B,title:['Red sent everyone back 💀','so why did they all block BLUE? 🤡'],steps,end},null,1));
