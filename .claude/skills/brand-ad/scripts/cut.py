"""the cut: what is on screen on every frame (24 fps, 120 bpm: 12 frames = one beat)"""
S=[]; T=[]
def add(src,a,n,**o): S.append(dict(src=src,a=a,n=n,at=sum(x['n'] for x in S),**o)); return S[-1]['at']
def txt(at,end,en,ru,st='slam',**o): T.append(dict(at=at,end=end,en=en,ru=ru,st=st,**o))
# ---- they block you
add('vid:walkout',0,48,fade=6,zoom=(1.00,1.05))
add('3d:goal',0,48)
add('vid:red',2,12,flash='red',zoom=(1.14,1.05))
add('vid:yellow',2,12,flash='yellow',zoom=(1.14,1.05))
add('vid:green',2,12,flash='green',zoom=(1.14,1.05))
add('vid:faceoff',0,48,zoom=(1.00,1.10),punch=1)
add('vid:blue',4,12,zoom=(1.12,1.18))
add('3d:red',0,40)                      # wall lands on 216
add('vid:wall',0,44,zoom=(1.0,1.05))
add('blk',0,6)
add('3d:yellow',0,20)                   # 288
add('blk',0,4)
add('3d:green',0,12)                    # 312
add('3d:maze',0,84)                     # storm 324..382, music stops dead on 384
add('vid:kneel',0,48,zoom=(1.0,1.04),fade=4)
rule=add('blk',0,50)
add('vid:eyes',0,32,zoom=(1.0,1.10),fade=5)
T0=add('3d:path',0,68)+44               # the golden cell flares = the drop
# ---- there is always a way
add('vid:sprint2',0,24,punch=1)
add('3d:run',0,36,punch=1)
add('vid:feet',4,12,punch=1)
add('3d:jump',0,18,punch=1)
add('vid:leap',0,20)
add('3d:jump',26,22)                    # lands on T0+144
add('vid:shock',6,12,punch=1)
add('3d:chase',0,36,punch=1)
add('vid:sprint2',28,12,zoom=(1.12,1.24),flip=1)
add('3d:finish',0,48)                   # golden cell on T0+240
add('vid:victory',0,42,flash='gold',punch=1)
LOGO=add('3d:logo',0,54)                # bricks on T0+312, +324, +336
add('hold:logo',54,72)
END=S[-1]['at']+S[-1]['n']
txt(60,96,['ONE','GOAL.'],['ОДНА','ЦЕЛЬ.'],y=0.29)
txt(96,132,['THREE','RIVALS.'],['ТРИ','СОПЕРНИКА.'],y=0.73,ms=380)
txt(216,272,['THEY WILL','BLOCK YOU.'],['ТЕБЯ БУДУТ','БЛОКИРОВАТЬ.'],y=0.24)
txt(288,302,['AGAIN.'],['СНОВА.'],y=0.25)
txt(312,336,['AND AGAIN.'],['И СНОВА.'],y=0.17)
txt(406,rule,['THEY WILL SAY',"IT'S OVER."],['ТЕБЕ СКАЖУТ:','ВСЁ КОНЧЕНО.'],'fade',y=0.335)
txt(rule+8,rule+46,['BUT THERE IS','ONE RULE.'],['НО ЕСТЬ','ОДНО ПРАВИЛО.'],'quiet')
txt(T0,T0+24,['THERE IS','ALWAYS','A WAY.'],['ПУТЬ','ЕСТЬ','ВСЕГДА.'],'hero')
txt(T0+48,T0+84,['TURN.'],['ОБХОДИ.'],y=0.22)
txt(T0+96,T0+114,['JUMP.'],['ПРЫГАЙ.'],y=0.18)
txt(T0+168,T0+204,['RUSH.'],['ЖМИ.'],y=0.21)
txt(T0+264,T0+306,['WIN.'],['ПОБЕЖДАЙ.'],y=0.665)
if __name__=='__main__':
    for x in S: print(f"{x['at']:5d} {x['at']/24:6.2f}s  {x['src']:12s} {x['a']:3d} +{x['n']:3d}  T0{x['at']-T0:+d}")
    print('T0',T0,'end',END,END/24,'s')
