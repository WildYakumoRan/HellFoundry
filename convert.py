import tempfile,subprocess,sys,uuid
from pathlib import Path
root=Path(__file__).resolve().parent
if getattr(sys,'frozen',False):root=Path(sys.executable).resolve().parent
tools=root/'vendor/encoder'
def import_audio(src,n):
 if not 0<n<=1024**3:raise ValueError('文件大小限 1 GB')
 with tempfile.TemporaryDirectory() as folder:
  def run(*args):
   r=subprocess.run(args,cwd=folder,creationflags=subprocess.CREATE_NO_WINDOW,timeout=240,capture_output=True)
   if r.returncode:raise ValueError('转换失败，请确认文件含可解码的音轨')
  with open(Path(folder)/'input.bin','wb') as f:
   while n:
    chunk=src.read(min(n,1048576))
    if not chunk:raise ValueError('文件传输中断')
    f.write(chunk);n-=len(chunk)
  run(tools/'ffmpeg.exe','-v','error','-protocol_whitelist','file','-format_whitelist','mp3,wav,flac,mov,mp4,m4a,3gp,3g2,mj2,aac,ogg,asf,aiff,ape,wv,matroska,webm,ac3,caf,amr,tta,au','-i','input.bin','-map','0:a:0','-vn','-af','loudnorm=I=-13:TP=-2:LRA=11','-ar','48000','-ac','2','-c:a','pcm_s16le','track.wav')
  run(tools/'encode.exe','track.wav','track.ogg','4')
  if getattr(sys,'frozen',False):
   import wem
   wem.CODEBOOKS=tools/'packed_codebooks_aoTuV_603.bin'
   (Path(folder)/'track.wem').write_bytes(wem.ogg_to_wem((Path(folder)/'track.ogg').read_bytes()))
  else:run(sys.executable,'-B',tools/'wem.py','track.ogg','track.wem')
  key='audio-'+uuid.uuid4().hex
  data=(Path(folder)/'track.wem').read_bytes()
  (root/'projects'/(key+'.wem')).write_bytes(data)
  return dict(track=key,seconds=round(int.from_bytes(data[44:48],'little')/48000,2))
