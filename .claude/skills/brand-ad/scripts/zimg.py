import sys,time,os,gc,torch
sys.path.insert(0,'.'); from shots import SHOTS,LOOK
torch.set_num_threads(4)
from diffusers import ZImagePipeline,ZImageTransformer2DModel,AutoencoderKL,FlowMatchEulerDiscreteScheduler
from transformers import AutoTokenizer,AutoModel
D='m/zimg_d'; dt=torch.bfloat16
names=sys.argv[3].split(',') if len(sys.argv)>3 else list(SHOTS)
seed0=int(sys.argv[1]); W,H=map(int,sys.argv[2].split('x'))
need=[n for n in names if not os.path.exists(f'emb/{n}.pt')]
sched=FlowMatchEulerDiscreteScheduler.from_pretrained(D,subfolder='scheduler')
vae=AutoencoderKL.from_pretrained(D,subfolder='vae',torch_dtype=torch.float32)
if need:
    t=time.time(); tok=AutoTokenizer.from_pretrained(D,subfolder='tokenizer'); te=AutoModel.from_pretrained(D+'/text_encoder',dtype=dt)
    p=ZImagePipeline(scheduler=sched,vae=vae,text_encoder=te,tokenizer=tok,transformer=None)
    with torch.inference_mode():
        for n in need:
            e,_=p.encode_prompt(SHOTS[n]+LOOK,do_classifier_free_guidance=False,device='cpu'); torch.save(e,f'emb/{n}.pt')
    print('text',round(time.time()-t),'s',flush=True); del te,tok,p; gc.collect()
if W==0: sys.exit()
t=time.time()
tr=ZImageTransformer2DModel.from_single_file('m/zimg/split_files/diffusion_models/z_image_turbo_bf16.safetensors',config=D,subfolder='transformer',torch_dtype=dt)
print('load',round(time.time()-t),'s',flush=True)
p=ZImagePipeline(scheduler=sched,vae=vae,text_encoder=None,tokenizer=None,transformer=tr); p.set_progress_bar_config(disable=True)
for n in names:
    t=time.time(); e=torch.load(f'emb/{n}.pt')
    with torch.inference_mode():
        im=p(prompt=None,prompt_embeds=e,height=H,width=W,num_inference_steps=int(os.environ.get("NS","9")),guidance_scale=0.0,generator=torch.Generator('cpu').manual_seed(seed0)).images[0]
    f=f'img/{n}_{W}_{seed0}.png'; im.save(f); print(f,round(time.time()-t),'s',flush=True)
