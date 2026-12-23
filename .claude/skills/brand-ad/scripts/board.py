"""WallRush brand film: the 3D board (Blender as a Python module, Cycles on the CPU).
usage: bl/bin/python board.py SHOT WxH SPP first last [step]"""
import bpy,math,random,sys,json,time,os
from mathutils import Vector,Matrix,Quaternion,noise
SHOT=sys.argv[1]; W,H=map(int,sys.argv[2].split('x')); SPP=int(sys.argv[3]); F0,F1=int(sys.argv[4]),int(sys.argv[5]); STEP=int(sys.argv[6]) if len(sys.argv)>6 else 1
rnd=random.Random(5)
COL={'blue':(0.012,0.11,1.0),'red':(1.0,0.012,0.035),'yellow':(1.0,0.42,0.004),'green':(0.006,0.80,0.10),'gold':(1.0,0.56,0.10)}
PCOL=['blue','red','yellow','green']
GAME=json.load(open('game.json')); LOG=GAME['log']; FREEZE=GAME['freeze']
XY=lambda r,c:(c-5.0,5.0-r)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene; D=bpy.data
bpy.context.preferences.edit.keyframe_new_interpolation_type='LINEAR'
def link(o): sc.collection.objects.link(o); return o
def mat(name):
    m=D.materials.new(name); m.use_nodes=True; nt=m.node_tree; nt.nodes.clear(); return m,nt,nt.nodes,nt.links
def principled(name,base,rough,em=None,ems=0.0,coat=0.0,metal=0.0,attr=False,spec=0.5):
    m,nt,N,L=mat(name); o=N.new('ShaderNodeOutputMaterial'); p=N.new('ShaderNodeBsdfPrincipled'); L.new(p.outputs[0],o.inputs[0])
    p.inputs['Base Color'].default_value=(*base,1); p.inputs['Roughness'].default_value=rough; p.inputs['Metallic'].default_value=metal
    p.inputs['Coat Weight'].default_value=coat; p.inputs['Coat Roughness'].default_value=0.04; p.inputs['Specular IOR Level'].default_value=spec
    if em: p.inputs['Emission Color'].default_value=(*em,1); p.inputs['Emission Strength'].default_value=ems
    if attr:
        a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'; L.new(a.outputs['Fac'],p.inputs['Emission Strength'])
    return m,N,L,p
def box(name,sx,sy,sz,bev=0.03,seg=3,z0=True):
    import bmesh
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1.0)
    for v in bm.verts: v.co=Vector((v.co.x*sx,v.co.y*sy,(v.co.z+(0.5 if z0 else 0))*sz))
    if bev: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=bev,segments=seg,profile=0.5,affect='EDGES')
    me=D.meshes.new(name); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth=True
    return me
def ball_mesh(r=0.34,seg=64):
    import bmesh
    bm=bmesh.new(); bmesh.ops.create_uvsphere(bm,u_segments=seg,v_segments=seg//2,radius=r); me=D.meshes.new('ball'); bm.to_mesh(me); bm.free()
    for p in me.polygons: p.use_smooth=True
    return me
def key(o,path,f,val=None,idx=-1):
    if val is not None:
        if path.startswith('["'): o[path[2:-2]]=val
        else: setattr(o,path,val)
    o.keyframe_insert(path,frame=f,index=idx)
# ---------- floor
tile=box('tile',0.955,0.955,0.10,0.022,3); tile.transform(Matrix.Translation((0,0,-0.10)))
mt,N,L,p=principled('tile',(0.010,0.012,0.018),0.17,em=COL['gold'],attr=True,spec=0.6)
nz=N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=2.3; nz.inputs['Detail'].default_value=6; rp=N.new('ShaderNodeMapRange'); rp.inputs[1].default_value=0.35; rp.inputs[2].default_value=0.7; rp.inputs[3].default_value=0.10; rp.inputs[4].default_value=0.30
tc=N.new('ShaderNodeTexCoord'); ge=N.new('ShaderNodeNewGeometry'); L.new(ge.outputs['Position'],nz.inputs['Vector']); L.new(nz.outputs[0],rp.inputs[0]); L.new(rp.outputs[0],p.inputs['Roughness'])
tile.materials.append(mt); TILES={}
for r in range(11):
    for c in range(11):
        o=link(D.objects.new(f't{r}_{c}',tile)); o.location=(*XY(r,c),0); o['em']=0.0; TILES[(r,c)]=o
def plane(name,s,z,m):
    me=D.meshes.new(name); me.from_pydata([(-s,-s,0),(s,-s,0),(s,s,0),(-s,s,0)],[],[(0,1,2,3)]); me.materials.append(m); o=link(D.objects.new(name,me)); o.location.z=z; return o
seam,_,_,_=principled('seam',(0,0,0),0.6,em=(0.05,0.16,0.60),ems=0.30); s_=plane('seam',5.52,-0.075,seam)
out,_,_,_=principled('out',(0.006,0.007,0.010),0.28,spec=0.5); plane('ground',90,-0.11,out)
edge,_,_,_=principled('edge',(0,0,0),0.4,em=(0.10,0.24,0.9),ems=0.7)
for a in range(4):
    e=link(D.objects.new('edge',box('edge',11.12,0.014,0.03,0.004,1))); e.data.materials.append(edge); e.rotation_euler.z=a*math.pi/2; e.location=(Matrix.Rotation(a*math.pi/2,3,'Z')@Vector((0,-5.58,-0.06)))
# ---------- walls: a slab of light with a brighter rim
WH=1.25
def wall_mat(n):
    m,nt,N,L=mat('wall_'+n); o=N.new('ShaderNodeOutputMaterial'); p=N.new('ShaderNodeBsdfPrincipled'); L.new(p.outputs[0],o.inputs[0]); c=COL[n]
    p.inputs['Base Color'].default_value=(c[0]*0.10,c[1]*0.10,c[2]*0.10,1); p.inputs['Roughness'].default_value=0.22; p.inputs['Coat Weight'].default_value=0.8; p.inputs['Coat Roughness'].default_value=0.05
    p.inputs['Emission Color'].default_value=(*c,1)
    a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'
    g=N.new('ShaderNodeTexCoord'); s=N.new('ShaderNodeSeparateXYZ'); L.new(g.outputs['Object'],s.inputs[0])
    mr=N.new('ShaderNodeMapRange'); mr.interpolation_type='SMOOTHSTEP'; mr.inputs[1].default_value=0; mr.inputs[2].default_value=WH; mr.inputs[3].default_value=1.05; mr.inputs[4].default_value=0.30; L.new(s.outputs[2],mr.inputs[0])
    nz=N.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=1.6; nz.inputs['Detail'].default_value=3; mp=N.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=(1.0,1.0,0.35); L.new(g.outputs['Object'],mp.inputs[0]); L.new(mp.outputs[0],nz.inputs['Vector'])
    n2=N.new('ShaderNodeMapRange'); n2.inputs[1].default_value=0.3; n2.inputs[2].default_value=0.7; n2.inputs[3].default_value=0.62; n2.inputs[4].default_value=1.35; L.new(nz.outputs[0],n2.inputs[0])
    m1=N.new('ShaderNodeMath'); m1.operation='MULTIPLY'; L.new(mr.outputs[0],m1.inputs[0]); L.new(n2.outputs[0],m1.inputs[1])
    m2=N.new('ShaderNodeMath'); m2.operation='MULTIPLY'; L.new(m1.outputs[0],m2.inputs[0]); L.new(a.outputs['Fac'],m2.inputs[1]); L.new(m2.outputs[0],p.inputs['Emission Strength'])
    return m
def rim_mat(n):
    m,nt,N,L=mat('rim_'+n); o=N.new('ShaderNodeOutputMaterial'); e=N.new('ShaderNodeEmission'); L.new(e.outputs[0],o.inputs[0]); c=COL[n]
    e.inputs[0].default_value=(min(1,c[0]+0.06),min(1,c[1]+0.06),min(1,c[2]+0.06),1); a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'
    k=N.new('ShaderNodeMath'); k.operation='MULTIPLY'; k.inputs[1].default_value=3.6; L.new(a.outputs['Fac'],k.inputs[0]); L.new(k.outputs[0],e.inputs[1]); m.cycles.emission_sampling='NONE'
    return m
WMAT={n:wall_mat(n) for n in PCOL}; RMAT={n:rim_mat(n) for n in PCOL}
def wall_mesh(n):
    import bmesh
    me=box('wall_'+n,1.92,0.15,WH,0.035,3); me.materials.append(WMAT[n]); me.materials.append(RMAT[n]); bm=bmesh.new(); bm.from_mesh(me)
    t=0.020
    def bar(x0,x1,y0,y1,z0,z1):
        vs=[bm.verts.new((x,y,z)) for x in (x0,x1) for y in (y0,y1) for z in (z0,z1)]
        for f in ((0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)): bm.faces.new([vs[i] for i in f]).material_index=1
    hx,hy=0.96,0.075
    for sy in (-1,1): bar(-hx,hx,sy*hy-t*0.6,sy*hy+t*0.6,WH-t*1.2,WH+t*0.2)
    for sx in (-1,1):
        bar(sx*hx-t*0.5,sx*hx+t*0.5,-hy,hy,WH-t*1.2,WH+t*0.2)
        for sy in (-1,1): bar(sx*hx-t*0.6,sx*hx+t*0.6,sy*hy-t*0.6,sy*hy+t*0.6,0,WH)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces[:]); bm.to_mesh(me); bm.free(); return me
WMESH={n:wall_mesh(n) for n in PCOL}; WALLS=[]
def add_wall(p,o,r,c,em=1.0):
    x,y=c-4.5,4.5-r; w=link(D.objects.new(f'w{len(WALLS)}',WMESH[PCOL[p]])); w.location=(x,y,0); w.rotation_euler.z=0 if o=='h' else math.pi/2; w['em']=em; w['own']=p; WALLS.append(w); return w
# ---------- balls
BM=ball_mesh(); BALL=[]; BLIGHT=[]
for i,n in enumerate(PCOL):
    c=COL[n]; m,N,L,p=principled('ball_'+n,(c[0]*0.85,c[1]*0.85,c[2]*0.85),0.16,em=c,coat=1.0,attr=True); m.cycles.emission_sampling='NONE'
    lw=N.new('ShaderNodeLayerWeight'); lw.inputs[0].default_value=0.35; a=[x for x in N if x.type=='ATTRIBUTE'][0]; mm=N.new('ShaderNodeMath'); mm.operation='MULTIPLY_ADD'; mm.inputs[1].default_value=0.95; mm.inputs[2].default_value=0.10; L.new(lw.outputs['Facing'],mm.inputs[0]); mu=N.new('ShaderNodeMath'); mu.operation='MULTIPLY'; L.new(mm.outputs[0],mu.inputs[0]); L.new(a.outputs['Fac'],mu.inputs[1]); L.new(mu.outputs[0],p.inputs['Emission Strength'])
    me=BM.copy(); me.materials.append(m); o=link(D.objects.new('ball_'+n,me)); o['em']=1.0; o.visible_shadow=False
    l=D.lights.new('bl_'+n,'POINT'); l.color=tuple(min(1,x+0.02) for x in c); l.energy=26; l.shadow_soft_size=0.3; lo=link(D.objects.new('bl_'+n,l)); lo.parent=o; lo.visible_glossy=False; lo.visible_camera=False
    BALL.append(o); BLIGHT.append(l)
# ---------- goal: golden cell, ring, beam
gm,N,L,p=principled('goal',(0.8,0.42,0.06),0.25,em=COL['gold'],attr=True); g=link(D.objects.new('goal',box('goal',0.90,0.90,0.03,0.012,2))); g.data.materials.append(gm); g['em']=5.0; g.location=(0,0,0.002); GOAL=g
bm_,nt,N,L=mat('beam'); o=N.new('ShaderNodeOutputMaterial'); ad=N.new('ShaderNodeAddShader'); e=N.new('ShaderNodeEmission'); t=N.new('ShaderNodeBsdfTransparent'); L.new(e.outputs[0],ad.inputs[0]); L.new(t.outputs[0],ad.inputs[1]); L.new(ad.outputs[0],o.inputs[0]); e.inputs[0].default_value=(1.0,0.60,0.16,1)
tc=N.new('ShaderNodeTexCoord'); sp=N.new('ShaderNodeSeparateXYZ'); L.new(tc.outputs['Object'],sp.inputs[0]); mr=N.new('ShaderNodeMapRange'); mr.interpolation_type='SMOOTHERSTEP'; mr.inputs[1].default_value=-1.5; mr.inputs[2].default_value=7.5; mr.inputs[3].default_value=1.0; mr.inputs[4].default_value=0; L.new(sp.outputs[2],mr.inputs[0])
sn=N.new('ShaderNodeTexNoise'); sn.inputs['Scale'].default_value=5.0; sn.inputs['Detail'].default_value=2; mpp=N.new('ShaderNodeMapping'); mpp.inputs['Scale'].default_value=(1,1,0.035); L.new(tc.outputs['Object'],mpp.inputs[0]); L.new(mpp.outputs[0],sn.inputs['Vector']); snr=N.new('ShaderNodeMapRange'); snr.inputs[1].default_value=0.35; snr.inputs[2].default_value=0.68; snr.inputs[3].default_value=0.25; snr.inputs[4].default_value=1.5; L.new(sn.outputs[0],snr.inputs[0])
lw=N.new('ShaderNodeLayerWeight'); lw.inputs[0].default_value=0.5; iv=N.new('ShaderNodeMath'); iv.operation='SUBTRACT'; iv.inputs[0].default_value=1; L.new(lw.outputs['Facing'],iv.inputs[1]); pw=N.new('ShaderNodeMath'); pw.operation='POWER'; pw.inputs[1].default_value=4.5; L.new(iv.outputs[0],pw.inputs[0])
a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'; m1=N.new('ShaderNodeMath'); m1.operation='MULTIPLY'; m0=N.new('ShaderNodeMath'); m0.operation='MULTIPLY'; L.new(mr.outputs[0],m0.inputs[0]); L.new(snr.outputs[0],m0.inputs[1]); L.new(m0.outputs[0],m1.inputs[0]); L.new(pw.outputs[0],m1.inputs[1]); m2=N.new('ShaderNodeMath'); m2.operation='MULTIPLY'; L.new(m1.outputs[0],m2.inputs[0]); L.new(a.outputs['Fac'],m2.inputs[1]); L.new(m2.outputs[0],e.inputs[1]); bm_.cycles.emission_sampling='NONE'
import bmesh
bm=bmesh.new(); bmesh.ops.create_cone(bm,cap_ends=False,segments=48,radius1=0.62,radius2=0.95,depth=9.0); bmesh.ops.translate(bm,verts=bm.verts[:],vec=(0,0,4.5)); me=D.meshes.new('beam'); bm.to_mesh(me); bm.free()
for q in me.polygons: q.use_smooth=True
me.materials.append(bm_); BEAM=link(D.objects.new('beam',me)); BEAM['em']=0.75; BEAM.visible_shadow=False; BEAM.visible_diffuse=False
gl=D.lights.new('goal','POINT'); gl.color=(1.0,0.60,0.20); gl.energy=160; gl.shadow_soft_size=0.35; GL=link(D.objects.new('goall',gl)); GL.location=(0,0,1.0); GL.visible_camera=False; GL.visible_glossy=False
# ---------- soft studio light, dust
def area(loc,rot,sx,sy,e,col): 
    l=D.lights.new('a','AREA'); l.shape='RECTANGLE'; l.size=sx; l.size_y=sy; l.energy=e; l.color=col; o=link(D.objects.new('a',l)); o.location=loc; o.rotation_euler=rot; return o
TOP=area((0,0,11),(0,0,0),14,1.2,120,(0.62,0.74,1.0))
for sx in (-1,1): area((sx*9,-3,5),(0,sx*math.radians(62),0),1.0,10,150,(0.60,0.74,1.0))
fm,nt,N,L=mat('far'); o=N.new('ShaderNodeOutputMaterial'); e=N.new('ShaderNodeEmission'); L.new(e.outputs[0],o.inputs[0]); a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'; L.new(a.outputs['Fac'],e.inputs[1]); e.inputs[0].default_value=(0.42,0.60,1.0,1); fm.cycles.emission_sampling='NONE'
fme=ball_mesh(1.0,12); fme.materials.append(fm); FAR=[]
for row in range(4):
    for k in range(64):
        an=2*math.pi*(k+rnd.uniform(-.35,.35))/64; R=30+row*4; o=link(D.objects.new('far',fme)); s0=rnd.uniform(0.05,0.13); o.scale=(s0,s0,s0); o.location=(math.cos(an)*R,math.sin(an)*R,2.0+row*3.1+rnd.uniform(-.7,.7)); o['em']=rnd.choice([1.2,2.5,5.0,9.0]); o.visible_diffuse=False; o.visible_shadow=False; FAR.append(o)
sc.world=D.worlds.new('w'); sc.world.use_nodes=True; sc.world.node_tree.nodes['Background'].inputs[0].default_value=(0.004,0.006,0.012,1); sc.world.node_tree.nodes['Background'].inputs[1].default_value=1.0
dm,nt,N,L=mat('dust'); o=N.new('ShaderNodeOutputMaterial'); e=N.new('ShaderNodeEmission'); L.new(e.outputs[0],o.inputs[0]); e.inputs[0].default_value=(1.0,0.80,0.52,1); e.inputs[1].default_value=1.3; dm.cycles.emission_sampling='NONE'
dme=ball_mesh(1.0,8); dme.materials.append(dm); DUST=[]
def dust(n,lo,hi,s0=0.0015,s1=0.0055):
    for i in range(n):
        o=link(D.objects.new('d',dme)); s=rnd.uniform(s0,s1); o.scale=(s,s,s); o.location=[rnd.uniform(lo[k],hi[k]) for k in range(3)]; o.visible_diffuse=False; o.visible_shadow=False; DUST.append((o,Vector(o.location),Vector((rnd.uniform(-1,1),rnd.uniform(-1,1),rnd.uniform(-.3,1)))*0.012))
def drift(f0,f1):
    for o,p0,v in DUST:
        key(o,'location',f0,p0+v*f0); key(o,'location',f1,p0+v*f1)
spm,nt,N,L=mat('spark'); o=N.new('ShaderNodeOutputMaterial'); e=N.new('ShaderNodeEmission'); L.new(e.outputs[0],o.inputs[0]); a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='col'; L.new(a.outputs['Color'],e.inputs[0]); b=N.new('ShaderNodeAttribute'); b.attribute_type='OBJECT'; b.attribute_name='em'; L.new(b.outputs['Fac'],e.inputs[1]); spm.cycles.emission_sampling='NONE'
sme=ball_mesh(1.0,8); sme.materials.append(spm)
def sparks(n,at,col,f,life=16,speed=0.16,up=0.13,spread=(1,1),line=None,size=0.011,em=22,grav=0.0095,f1=999):
    c=[min(1,x+0.18) for x in COL.get(col,col)] if isinstance(col,str) else col
    for i in range(n):
        o=link(D.objects.new('s',sme)); o['col']=[*c]; s=size*rnd.uniform(0.5,1.5); p=Vector(at)
        if line: p=p+Vector(line)*rnd.uniform(-1,1)
        an=rnd.uniform(0,2*math.pi); sp=speed*rnd.uniform(0.25,1.0); v=Vector((math.cos(an)*sp*spread[0],math.sin(an)*sp*spread[1],up*rnd.uniform(0.2,1.0))); lf=int(life*rnd.uniform(0.6,1.25))
        o.visible_diffuse=False; o.visible_shadow=False
        key(o,'scale',f-1,(0,0,0)); key(o,'location',f-1,p); z=p.z; q=p.copy(); vz=v.z
        for k in range(lf+1):
            if f+k>f1+1: break
            key(o,'location',f+k,q.copy()); t=1-k/lf; key(o,'scale',f+k,(s*t,s*t,s*t)); key(o,'["em"]',f+k,em*t*t)
            q=q+Vector((v.x,v.y,vz)); vz-=grav; v.x*=0.95; v.y*=0.95
            if q.z<0.012: q.z=0.012; vz=abs(vz)*0.45
def ring(at,col,f,r1=2.6,life=12,em=9):
    import bmesh
    m,nt,N,L=mat('ring'); o=N.new('ShaderNodeOutputMaterial'); ad=N.new('ShaderNodeAddShader'); e=N.new('ShaderNodeEmission'); t=N.new('ShaderNodeBsdfTransparent'); L.new(e.outputs[0],ad.inputs[0]); L.new(t.outputs[0],ad.inputs[1]); L.new(ad.outputs[0],o.inputs[0]); e.inputs[0].default_value=(*[min(1,x+0.12) for x in COL[col]],1); a=N.new('ShaderNodeAttribute'); a.attribute_type='OBJECT'; a.attribute_name='em'; L.new(a.outputs['Fac'],e.inputs[1]); m.cycles.emission_sampling='NONE'
    n=96; vs=[];fs=[]
    for i in range(n):
        q=2*math.pi*i/n; vs+=[(math.cos(q)*0.982,math.sin(q)*0.982,0),(math.cos(q),math.sin(q),0)]
    for i in range(n): j=(i+1)%n; fs.append((2*i,2*i+1,2*j+1,2*j))
    me=D.meshes.new('ring'); me.from_pydata(vs,[],fs); me.materials.append(m); o=link(D.objects.new('ring',me)); o.location=(at[0],at[1],0.012); o.visible_shadow=False; o.visible_diffuse=False
    key(o,'scale',f-1,(0,0,0)); key(o,'["em"]',f-1,0.0)
    for k in range(life+1):
        t=k/life; s=0.25+(r1-0.25)*(1-(1-t)**2.6); key(o,'scale',f+k,(s,s,1)); key(o,'["em"]',f+k,em*(1-t)**1.8)
    key(o,'scale',f+life+1,(0,0,0))
# ---------- camera
cd=D.cameras.new('cam'); CAM=link(D.objects.new('cam',cd)); sc.camera=CAM; cd.sensor_fit='VERTICAL'; cd.sensor_height=36; cd.dof.use_dof=True; cd.dof.aperture_blades=0; CAM.rotation_mode='QUATERNION'; cd.clip_start=0.01
_pq=[None]
def cam(f,pos,tgt,lens=28,fstop=2.0,focus=None,roll=0.0,shake=0.0,seed=0):
    pos=Vector(pos); tgt=Vector(tgt)
    if shake:
        n=lambda k:noise.noise(Vector((f*0.93+seed*7.1,k*13.7,seed*3.3)))
        pos=pos+Vector((n(1),n(2),n(3)))*shake; tgt=tgt+Vector((n(4),n(5),n(6)))*shake*1.6; roll+=n(7)*shake*0.35
    d=(tgt-pos); q=d.to_track_quat('-Z','Y')@Quaternion((0,0,1),roll)
    if _pq[0] is not None and _pq[0].dot(q)<0: q=-q
    _pq[0]=q.copy(); key(CAM,'location',f,pos); key(CAM,'rotation_quaternion',f,q); cd.lens=lens; cd.keyframe_insert('lens',frame=f); cd.dof.aperture_fstop=fstop*0.16; cd.dof.keyframe_insert('aperture_fstop',frame=f)
    cd.dof.focus_distance=max(0.05,(Vector(focus)-pos).length if focus is not None else d.length); cd.dof.keyframe_insert('focus_distance',frame=f)
lerp=lambda a,b,t:a+(b-a)*t
def ease(t): t=max(0,min(1,t)); return t*t*(3-2*t)
def out3(t): t=max(0,min(1,t)); return 1-(1-t)**3
def in3(t): t=max(0,min(1,t)); return t**3
def vl(a,b,t): return tuple(lerp(x,y,t) for x,y in zip(a,b))
def put(i,r,c,z=0.34): BALL[i].location=(*XY(r,c),z)
def hop(i,seq,f,dur=5,hz=0.10,z=0.34,roll=False):
    """walk ball i along cells, one step = dur frames; returns the landing frames"""
    lands=[]; 
    for a,b in zip(seq,seq[1:]):
        x0,y0=XY(*a); x1,y1=XY(*b); two=abs(a[0]-b[0])+abs(a[1]-b[1])
        for k in range(dur+1):
            t=k/dur; e=1-(1-t)**2.4; key(BALL[i],'location',f+k,(lerp(x0,x1,e),lerp(y0,y1,e),z+hz*math.sin(math.pi*min(1,t*1.15)) if t<0.87 else z))
        f+=dur; lands.append(f)
    return lands
def slam(w,f,fall=4,h0=5.5,sp=60,em0=1.0,flash=5.0,shock=True,f1=999,spk=1.0):
    x,y,_=w.location; own=PCOL[w['own']]
    key(w,'location',f-fall-1,(x,y,60)); key(w,'location',f-fall,(x,y,h0))
    for k in range(1,fall+1): t=k/fall; key(w,'location',f-fall+k,(x,y,h0*(1-t**1.7)))
    for k,z in ((1,0.045),(2,0.0),(3,0.015),(4,0.0)): key(w,'location',f+k,(x,y,z))
    key(w,'["em"]',f-1,em0*0.8); key(w,'["em"]',f,em0*flash); key(w,'["em"]',f+1,em0*flash*0.7); key(w,'["em"]',f+3,em0*flash*0.42); key(w,'["em"]',f+9,em0)
    v=w.rotation_euler.z>0.1; line=(0,0.95,0) if v else (0.95,0,0)
    if sp: sparks(sp,(x,y,0.03),own,f,line=line,spread=(1.0,0.35) if v else (0.35,1.0),f1=f1,size=0.012*spk)
    if shock: ring((x,y),own,f,em=5)
    for (r,c),o in TILES.items():
        tx,ty=XY(r,c); d=math.hypot(tx-x,ty-y)
        if d<2.4 and shock:
            a=0.075*(1-d/2.4); dl=int(d*1.2)
            for k,z in ((0,0),(1,-a*0.6),(3,a),(5,-a*0.3),(7,a*0.15),(9,0)): key(o,'location',f+dl+k,(tx,ty,z))
exec(open('shots3d.py').read())
END=SETUP[SHOT]()
# ---------- render settings
rd=sc.render; rd.engine='CYCLES'; cy=sc.cycles; cy.device='CPU'; cy.samples=SPP; cy.use_adaptive_sampling=True; cy.adaptive_threshold=0.03; cy.adaptive_min_samples=max(6,SPP//3); cy.use_denoising=True; cy.denoiser='OPENIMAGEDENOISE'; cy.denoising_input_passes='RGB_ALBEDO_NORMAL'
cy.max_bounces=4; cy.diffuse_bounces=2; cy.glossy_bounces=3; cy.transmission_bounces=2; cy.transparent_max_bounces=8; cy.volume_bounces=0; cy.caustics_reflective=False; cy.caustics_refractive=False; cy.sample_clamp_indirect=6; cy.sample_clamp_direct=0; cy.blur_glossy=0.5; cy.use_light_tree=True
for kv in filter(None,os.environ.get('TUNE','').split(',')): k_,v_=kv.split('='); o_=rd if k_=='use_motion_blur' else cy; setattr(o_,k_,type(getattr(o_,k_))(float(v_)))
rd.resolution_x=W; rd.resolution_y=H; rd.resolution_percentage=100; rd.fps=24; rd.use_motion_blur=True; rd.motion_blur_shutter=0.5; rd.use_persistent_data=True; rd.film_transparent=False; rd.threads_mode='FIXED'; rd.threads=4
try: rd.image_settings.media_type='IMAGE'
except Exception: pass
rd.image_settings.file_format='OPEN_EXR'; rd.image_settings.color_depth='16'; rd.image_settings.exr_codec='ZIP'; rd.image_settings.color_mode='RGB'
sc.frame_start,sc.frame_end=0,END
OUT=os.environ.get('OUT','r'); os.makedirs(f'{OUT}/{SHOT}',exist_ok=True)
for f in range(F0,min(F1,END)+1,STEP):
    fn=f'{OUT}/{SHOT}/{f:04d}.exr'
    if os.path.exists(fn) and STEP==1: continue
    if os.environ.get('LIST') and f not in map(int,os.environ['LIST'].split(',')): continue
    t=time.time(); sc.frame_set(f); rd.filepath=fn; bpy.ops.render.render(write_still=True); print(f'FRAME {SHOT} {f} {time.time()-t:.1f}s',flush=True)
