import torch,sys,time,soundfile as sf
torch.set_num_threads(4)
from diffusers import AceStepPipeline
p=AceStepPipeline.from_pretrained('m/ace',torch_dtype=torch.bfloat16); p.vae.to(torch.float32); p.set_progress_bar_config(disable=True)
JOBS={
 'arena':dict(prompt="Massive arena sports anthem instrumental, war drums and taiko, stomp and clap groove, heavy distorted bass guitar riff, cinematic brass stabs, hard hitting hip hop drums, unstoppable energy, championship fight commercial, instrumental, no vocals, loud punchy modern mix",bpm=120,keyscale='D minor',audio_duration=40.0),
 'drop':dict(prompt="Epic aggressive sports commercial trailer music, hybrid trap and cinematic rock, huge distorted 808 bass, hard punchy half-time drums, big stomps and claps, dark brass braams, gritty electric guitar riff, stadium energy, fight night walkout, powerful, instrumental, no vocals, clean loud modern mix",bpm=120,keyscale='D minor',audio_duration=40.0),
 'intro':dict(prompt="Dark tense cinematic trailer intro, minimal, deep sub drone, slow heartbeat kick, ticking clock, low metallic hits with long reverb, distant brass swell, suspense building slowly with rising strings, fight night atmosphere, instrumental, no vocals",bpm=120,keyscale='D minor',audio_duration=40.0),
}
for name in sys.argv[2].split(','):
    j=JOBS[name]
    for seed in map(int,sys.argv[1].split(',')):
        t=time.time()
        with torch.inference_mode():
            z=p(lyrics='[Instrumental]',timesignature='4',num_inference_steps=8,shift=3.0,generator=torch.Generator('cpu').manual_seed(seed),output_type='latent',**j).audios
            t1=time.time(); a=p.vae.decode(z.transpose(1,2).float()).sample[0]
        a=a/a.abs().max()*0.89
        sf.write(f'mus/{name}_{seed}.wav',a.T.cpu().float().numpy(),48000); print(name,seed,'compose',round(t1-t),'render',round(time.time()-t1),'s',flush=True)
