SETUP={}
def shot(f): SETUP[f.__name__]=f; return f
def apply_log(n,skip=()):
    """state after n moves of the real game"""
    pos=[(10,5),(5,0),(0,5),(5,10)]
    for i,m in enumerate(LOG[:n]):
        if m['type']=='pawn': pos[m['p']]=(m['r'],m['c'])
        elif i not in skip: add_wall(m['p'],m['o'],m['r'],m['c'])
    for i,(r,c) in enumerate(pos): put(i,r,c)
    return pos
def light(i,f,em,en): key(BALL[i],'["em"]',f,em); BLIGHT[i].energy=en; BLIGHT[i].keyframe_insert('energy',frame=f)

@shot
def goal():                      # 2 s: the ball wakes up, far away the golden cell
    apply_log(0); n=48; dust(260,(-3,-9,0.05),(3,-1,3.2)); drift(0,n)
    for f,e,l in ((0,0.015,0),(9,0.015,0),(10,1.6,46),(12,0.25,6),(14,1.3,34),(17,1.0,24),(24,1.35,34),(27,1.0,22),(36,1.35,34),(39,1.0,22),(48,1.1,26)): light(0,f,e,l)
    for i in (1,2,3): light(i,0,0.9,20)
    for f in range(n+1):
        t=f/n; cam(f,(0.0,lerp(-9.3,-8.3,ease(t)),lerp(2.35,1.95,ease(t))),(0,-0.6,lerp(0.75,0.62,t)),lens=30,fstop=1.6,focus=(vl((0,-5,0.4),(0,-0.4,0.4),ease((t-0.62)/0.3))))
    return n
@shot
def red():                       # two steps, then the red wall closes the view of the goal
    apply_log(4); put(0,10,5); n=40; dust(200,(-3,-8,0.05),(3,-1,2.6)); drift(0,n)
    hop(0,[(10,5),(9,5)],2,5); hop(0,[(9,5),(8,5)],12,5)
    w=add_wall(1,'h',7,4); slam(w,24,sp=110,flash=6.5,f1=n)
    x,y=XY(8,5); key(BALL[0],'location',24,(x,y,0.34)); key(BALL[0],'location',26,(x,y-0.16,0.46)); key(BALL[0],'location',29,(x,y-0.20,0.34)); key(BALL[0],'location',36,(x,y,0.34)); light(0,0,1.0,26); light(0,24,1.0,26); light(0,28,0.55,12); light(0,40,0.8,18)
    for f in range(n+1):
        t=f/n; by=lerp(-5,-3,ease(f/17)); sh=0 if f<24 else 0.20*math.exp(-(f-24)/4.5)
        cam(f,(0.42,by-2.35-0.25*t,0.60),(0.02,by+1.2,0.78),lens=25,fstop=1.8,focus=(0,by,0.4),shake=sh+0.006,seed=1)
    return n
@shot
def yellow():
    apply_log(6); put(0,8,5); n=20; dust(160,(-2.5,-5.5,0.05),(1.5,-2,2)); drift(0,n)
    w=add_wall(2,'v',8,5); slam(w,6,sp=110,flash=6.5,f1=n); light(0,0,0.85,20)
    for f in range(n+1):
        t=f/n; sh=0.008 if f<6 else 0.20*math.exp(-(f-6)/4.5); cam(f,(-2.05+0.2*t,-4.75+0.1*t,0.50),(0.22,-3.25,0.62),lens=24,fstop=1.8,focus=(0,-3,0.4),shake=sh,seed=2)
    return n
@shot
def green():
    apply_log(7); put(0,8,5); n=20; dust(160,(-1.5,-6,0.05),(1.5,-2,2.6)); drift(0,n)
    w=add_wall(3,'v',8,4); slam(w,6,sp=110,flash=6.5,f1=n); light(0,0,0.75,17)
    for f in range(n+1):
        t=f/n; sh=0.008 if f<6 else 0.22*math.exp(-(f-6)/4.5); cam(f,(0.22,-6.35+0.15*t,2.35+0.25*t),(-0.02,-3.1,0.28),lens=27,fstop=2.0,focus=(0,-3,0.4),shake=sh,seed=3)
    return n
TOPCAM=lambda t:((0,lerp(-6.2,-5.3,t),lerp(5.2,12.6,t)),(0,lerp(-3.0,-1.05,t),0))
MAZE_F=[6+3*i for i in range(12)]+[42+2*i for i in range(12)]          # frame of every move in the storm
@shot
def maze():                      # all remaining moves of the round: 24 moves, 20 of them walls
    pos=apply_log(8); n=84; dust(140,(-4,-6,0.4),(4,4,6)); drift(0,n); BEAM['em']=0.35; TOP.data.energy=70
    for i,m in enumerate(LOG[8:32]):
        f=MAZE_F[i]
        if m['type']=='wall': slam(add_wall(m['p'],m['o'],m['r'],m['c']),f,fall=4,h0=7,sp=16,flash=4.2,shock=False,f1=n,spk=2.0)
        else:
            a=XY(*pos[m['p']]); b=XY(m['r'],m['c']); pos[m['p']]=(m['r'],m['c'])
            for k in range(4): t=k/3; key(BALL[m['p']],'location',f+k,(lerp(a[0],b[0],t),lerp(a[1],b[1],t),0.34+0.12*math.sin(math.pi*t)))
    light(0,0,0.8,18); light(0,66,0.8,18); light(0,78,0.16,3)
    for i in (1,2,3): light(i,0,1.0,24)
    for f in range(n+1):
        t=out3(f/66); p,g=TOPCAM(t); near=0.10*math.exp(-min(abs(f-x) for x in MAZE_F)/2.0) if f<70 else 0.10*math.exp(-(f-65)/4); cam(f,p,g,lens=30,fstop=5.6,focus=(0,-2,0.3),shake=near*lerp(0.5,1,t),seed=4,roll=lerp(-0.10,0,t))
    return n
@shot
def path():                      # the rule: a golden way lights up cell by cell
    apply_log(32); n=72; dust(140,(-4,-6,0.4),(4,4,6)); drift(0,n); TOP.data.energy=50
    run=[(8,5)]+[(m['r'],m['c']) for m in LOG[32:] if m['p']==0]; cells=[run[0]]
    for a,b in zip(run,run[1:]):
        if abs(a[0]-b[0])+abs(a[1]-b[1])==2: cells.append(((a[0]+b[0])//2,(a[1]+b[1])//2))
        cells.append(b)
    for w in WALLS: key(w,'["em"]',0,0.26); key(w,'["em"]',12,0.30); key(w,'["em"]',44,0.62)
    for f,e in ((0,0.06),(42,0.10),(45,1.6),(50,0.7),(72,0.8)): key(BEAM,'["em"]',f,e)
    for f,e in ((0,1.6),(42,2.2),(45,16),(52,8),(72,8)): key(GOAL,'["em"]',f,e)
    for f,e in ((0,40),(42,60),(45,520),(52,260),(72,260)): gl.energy=e; gl.keyframe_insert('energy',frame=f)
    for f,e,l in ((0,0.14,2),(8,0.14,2),(10,1.8,46),(14,1.1,28),(72,1.2,30)): light(0,f,e,l)
    for i in (1,2,3): light(i,0,0.5,8)
    sm,N,L,p=principled('strip',(0,0,0),0.4,em=(1.0,0.62,0.18),attr=True); 
    for i,(a,b) in enumerate(zip(cells,cells[1:])):
        f=12+2*i; x0,y0=XY(*a); x1,y1=XY(*b); s=link(D.objects.new('strip',box('strip',1,1,0.02,0,1))); s.data.materials.append(sm); hz=a[0]==b[0]
        for k in range(3):
            t=k/2; mx,my=lerp(x0,x1,t/2),lerp(y0,y1,t/2); key(s,'location',f+k,(mx,my,0.004)); key(s,'scale',f+k,((max(0.001,t)+0.11 if hz else 0.11),(0.11 if hz else max(0.001,t)+0.11),1 if t>0 else 0.0001))
        key(s,'["em"]',f,12.0); key(s,'["em"]',f+8,3.4); o=TILES[b]; key(o,'["em"]',f,0.0); key(o,'["em"]',f+2,0.8); key(o,'["em"]',f+12,0.13)
        if i%2==0: sparks(5,(x1,y1,0.05),'gold',f+2,f1=n,size=0.02,life=14)
    sparks(120,(0,0,0.1),'gold',44,life=20,speed=0.20,up=0.20,f1=n,size=0.02); ring((0,0),'gold',44,r1=3.4,life=16,em=6)
    for f in range(n+1):
        p,g_=TOPCAM(1); t=ease(f/n); cam(f,vl(p,(0,-4.6,10.4),t),vl(g_,(0,-1.0,0),t),lens=30,fstop=5.6,focus=(0,-1.5,0.3),shake=0.012+(0.06*math.exp(-(f-44)/5) if f>=44 else 0),seed=5)
    return n
def all_walls(em=1.0):
    apply_log(32)
    for w in WALLS: w['em']=em
def hide(o,r,c):
    for w,m in zip(WALLS,[m for m in LOG[:32] if m['type']=='wall']):
        if (m['o'],m['r'],m['c'])==(o,r,c): w.visible_camera=False
@shot
def run():                       # out of the dead end, around the green wall
    all_walls(); n=36; dust(200,(-3.5,-7.5,0.05),(1.5,-2,2)); drift(0,n); light(0,0,1.5,44)
    seq=[(8,5),(9,5),(10,5),(10,4),(10,3),(9,3)]; L=hop(0,seq,3,6,hz=0.05); hop(1,[(5,1),(6,1),(7,1),(8,1),(8,2)],6,6,hz=0.05); light(1,0,1.2,30)
    for a,f in zip(seq[1:],L): x,y=XY(*a); key(TILES[a],'["em"]',f-4,0.0); key(TILES[a],'["em"]',f-2,0.9); key(TILES[a],'["em"]',f+10,0.12); sparks(16,(x,y,0.05),'blue',f-2,f1=n,life=12,speed=0.13,up=0.10)
    P_=[Vector((0,-3,0.34))]
    for f in range(n+1):
        sc.frame_set(f); b=BALL[0].matrix_world.translation.copy(); P_.append(P_[-1].lerp(b,0.42)); t=f/n
        cam(f,(lerp(0.15,-1.15,ease(t*1.15)),lerp(-7.0,-7.35,t),lerp(0.50,0.72,t)),P_[-1]+Vector((0,0.35,0.22)),lens=lerp(22,27,t),fstop=2.0,focus=b,shake=0.05,seed=6,roll=lerp(0.06,-0.10,ease(t)))
    return n
@shot
def jump():                      # slow motion: over the red rival
    all_walls(); n=48; dust(260,(-5,-6,0.05),(0,0,2.6)); drift(0,n); BEAM['em']=2.6
    put(0,9,3); put(1,8,2); light(0,0,1.6,50); light(1,0,1.3,40); hop(1,[(8,2),(8,3)],1,5)
    x,y0=XY(9,3); _,y1=XY(7,3)
    for f in range(n+1):
        t=max(0,min(1,(f-9)/27)); z=0.34+1.42*4*t*(1-t) if 0<t<1 else 0.34
        if 5<=f<9: z=0.34-0.05*math.sin((f-5)/4*math.pi)
        key(BALL[0],'location',f,(x,lerp(y0,y1,t),z))
        if f%2==0 and 10<=f<=36: sparks(7,(x,lerp(y0,y1,t),z),(0.35,0.55,1.0),f,f1=n,life=18,speed=0.035,up=0.02,grav=0.0025,size=0.013,em=26)
    sparks(110,(x,y1,0.04),'gold',36,f1=n,life=18,speed=0.17,up=0.15); ring((x,y1),'gold',36,r1=2.6,life=12,em=8)
    for f in range(n+1):
        t=f/n; b=(x,lerp(y0,y1,max(0,min(1,(f-9)/27))),0.34+1.1*4*max(0,min(1,(f-9)/27))*(1-max(0,min(1,(f-9)/27))))
        if f<23: cam(f,(lerp(-4.35,-3.95,t),lerp(-5.75,-5.35,t),0.24),(lerp(-1.95,-1.75,t),lerp(-3.55,-2.75,ease(t)),lerp(0.62,1.12,ease(t*1.6))),lens=27,fstop=1.6,focus=b,shake=0.01,seed=7,roll=-0.05)
        else:                     # the landing, seen from the corridor: he comes down right in front of the lens
            u=(f-23)/(n-23); cam(f,(lerp(-2.18,-2.12,u),lerp(-0.12,0.10,ease(u)),lerp(0.20,0.24,u)),(-2.0,-2.6,lerp(1.18,0.62,ease(u*1.7))),lens=23,fstop=2.2,focus=b,shake=0.012 if f<36 else 0.15*math.exp(-(f-36)/4),seed=9,roll=0.045)
    return n
@shot
def chase():                     # the corridor behind the red wall, the rival right behind
    all_walls(); n=38; hide('v',6,6); hide('v',7,7); dust(220,(-3,-3,0.05),(2.5,0,1.8)); drift(0,n); put(0,7,3); put(1,6,3); light(0,0,1.6,46); light(1,0,1.4,40)
    b=[(7,3),(7,4),(7,5),(7,6),(6,6)]; L=hop(0,b,2,7,hz=0.05); hop(1,[(6,3),(7,3),(7,4),(7,5),(7,6)],6,7,hz=0.05)
    for a,f in zip(b[1:],L): x,y=XY(*a); key(TILES[a],'["em"]',f-4,0.0); key(TILES[a],'["em"]',f-2,0.9); key(TILES[a],'["em"]',f+10,0.12); sparks(16,(x,y,0.05),'blue',f-2,f1=n,life=12,speed=0.12,up=0.10)
    P_=[Vector((-2,-2,0.34))]
    for f in range(n+1):
        sc.frame_set(f); q=BALL[0].matrix_world.translation.copy(); P_.append(P_[-1].lerp(q,0.5)); t=f/n; c=P_[-1]
        cam(f,(c.x+2.35,lerp(-2.04,-2.16,t),lerp(0.42,0.95,ease(t))),(c.x-0.5,-2.0+(c.y+2.0)*0.6,0.46),lens=25,fstop=2.0,focus=q,shake=0.045,seed=8,roll=0.05*math.sin(f*0.2))
    return n
@shot
def finish():                    # last corner and the golden cell
    all_walls(); n=52; IM=24; hide('v',5,3); hide('v',6,2); hide('v',4,2); dust(170,(-1.6,-2.2,0.05),(2.5,3.0,2.8)); drift(0,n); put(0,6,5); put(1,7,6); light(0,0,1.6,46); light(1,0,1.1,30); light(1,IM,1.1,30); light(1,IM+6,0.35,10); light(0,IM-1,1.8,50); light(0,IM+4,3.4,150); light(0,n,3.8,170)
    hop(0,[(6,5),(6,4),(5,4)],0,7,hz=0.05); hop(1,[(7,6),(6,6),(6,5),(6,4)],1,6,hz=0.05); IM=24
    for k in range(9): t=k/8; e=in3(t)*0.6+t*0.4; key(BALL[0],'location',IM-8+k,(lerp(-1,0,e),0,0.34+0.34*math.sin(math.pi*t)))
    for f,e in ((0,4),(IM-1,5),(IM,14),(IM+3,5),(n,3.6)): key(GOAL,'["em"]',f,e)
    for f,e in ((0,0.75),(IM-1,0.85),(IM,2.4),(IM+4,0.62),(n,0.55)): key(BEAM,'["em"]',f,e)
    for f,e in ((0,110),(IM-1,130),(IM,800),(IM+4,170),(n,150)): gl.energy=e; gl.keyframe_insert('energy',frame=f)
    for w in WALLS: key(w,'["em"]',IM-1,1.0); key(w,'["em"]',IM+2,1.3); key(w,'["em"]',n,0.45)
    sparks(260,(0,0,0.2),'gold',IM,f1=n,life=30,speed=0.30,up=0.34,size=0.016,em=30); sparks(80,(0,0,0.2),(1,0.95,0.8),IM,f1=n,life=22,speed=0.40,up=0.20,size=0.012,em=40)
    for f,z in ((IM-2,0),(IM+3,0.78)): BEAM.location.z=z; BEAM.keyframe_insert('location',frame=f)
    ring((0,0),'gold',IM,r1=5.5,life=18,em=14); ring((0,0),'gold',IM+4,r1=4.0,life=18,em=7)
    for f in range(n+1):         # swing round behind him, then straight into the golden cell: he is dead centre
        u=ease(f/IM); v=out3((f-IM)/(n-IM)) if f>=IM else 0
        cam(f,(lerp(-3.35,-2.75,u)+0.42*v,lerp(-2.05,-0.42,u)+0.34*v,lerp(1.75,0.86,u)-0.16*v),(lerp(-0.95,0.0,u),lerp(-0.75,-0.02,u),lerp(0.35,0.62,u)-0.02*v),lens=25,fstop=2.0,focus=(lerp(-1,0,u),lerp(-0.6,0,u),0.4),shake=0.02 if f<IM else 0.26*math.exp(-(f-IM)/6),seed=9)
    return n
@shot
def logo():                      # the walls become the logo
    for o in list(TILES.values())+BALL+[GOAL,BEAM]: o.location=(0,0,-50); o.hide_render=True
    for o in list(D.objects):
        if o.name.startswith(('edge','seam','goall')): o.hide_render=True
    n=54; TOP.data.energy=0; dust(140,(-3,-7,0.1),(3,1.5,5)); drift(0,n)
    me=D.meshes.new('gm'); s=0.0; cz=2.72
    m,nt,N,L=mat('grad'); o=N.new('ShaderNodeOutputMaterial'); e=N.new('ShaderNodeEmission'); L.new(e.outputs[0],o.inputs[0]); tc=N.new('ShaderNodeTexCoord'); sp=N.new('ShaderNodeSeparateXYZ'); L.new(tc.outputs['Object'],sp.inputs[0])
    ad=N.new('ShaderNodeMath'); ad.operation='SUBTRACT'; L.new(sp.outputs[0],ad.inputs[0]); L.new(sp.outputs[2],ad.inputs[1]); mr=N.new('ShaderNodeMapRange'); mr.inputs[1].default_value=-5.0; mr.inputs[2].default_value=5.0; L.new(ad.outputs[0],mr.inputs[0])
    mx=N.new('ShaderNodeMix'); mx.data_type='RGBA'; L.new(mr.outputs[0],mx.inputs[0]); mx.inputs[6].default_value=(0.026,0.147,0.93,1); mx.inputs[7].default_value=(0.216,0.091,1.0,1); L.new(mx.outputs[2],e.inputs[0]); a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'; L.new(a.outputs['Fac'],e.inputs[1])
    import bmesh
    def rr(w,h,r,d,name,mt_):
        bm=bmesh.new(); pts=[]
        for sx,sy,a0 in ((1,1,0),(-1,1,90),(-1,-1,180),(1,-1,270)):
            for k in range(13): an=math.radians(a0+90*k/12); pts.append((sx*(w/2-r)+r*math.cos(an),sy*(h/2-r)+r*math.sin(an)))
        vs=[bm.verts.new((x,-d/2,z)) for x,z in pts]; f_=bm.faces.new(vs); g_=bmesh.ops.extrude_face_region(bm,geom=[f_]); bmesh.ops.translate(bm,verts=[v for v in g_['geom'] if isinstance(v,bmesh.types.BMVert)],vec=(0,d,0)); bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:])
        me=D.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(mt_); ob=link(D.objects.new(name,me)); return ob
    bg=rr(5.12,5.12,1.15,0.10,'panel',m); bg.location=(0,0.62,cz)
    for f,v in ((0,0.0),(29,0.0),(30,3.2),(32,0.35),(34,2.0),(38,1.15),(48,1.2)): key(bg,'["em"]',f,v)
    wm,N,L,p=principled('brick',(0.9,0.92,1.0),0.25,em=(0.92,0.95,1.0),attr=True,coat=0.6)
    for (w,h,x,z),f,em in (((1.36,1.02,-0.75,-0.71),6,1.45),((1.22,1.02,0.815,-0.71),18,0.95),((2.86,1.02,0.0,0.72),30,1.7)):
        b=rr(w,h,0.30,0.5,'brick',wm); X,Z=x,cz+z
        key(b,'location',0,(X,0,30)); key(b,'location',f-5,(X,0,Z+6))
        for k in range(1,6): t=k/5; key(b,'location',f-5+k,(X,0,Z+6*(1-t**1.8)))
        for k,dz in ((1,-0.05),(2,0.03),(4,-0.01),(6,0)): key(b,'location',f+k,(X,0,Z+dz))
        for k,v in ((-1,em*0.7),(0,em*4),(2,em*2),(8,em)): key(b,'["em"]',f+k,v)
        sparks(70,(X,-0.1,Z-h/2),(0.75,0.85,1.0),f,f1=n,line=(w/2,0,0),spread=(0.6,1.0),life=16,speed=0.12,up=0.10)
    for f in range(n+1):
        t=f/n; sh=0.006+sum(0.16*math.exp(-(f-x)/3.5) for x in (6,18,30) if f>=x); cam(f,(0,lerp(-14.2,-13.2,out3(t)),2.3),(0,0,cz-0.35),lens=30,fstop=4.0,focus=(0,-0.2,cz),shake=sh,seed=10)
    return n
