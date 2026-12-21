from engine import *
banks=[('3720992d6cf8e50c','5b8e9f92fa039467'),('b1c3d96343cce498','2c96582e71c7756d')]
BANK=gd.murmur64(b'wwise_bank')
def parse(k,a):
 b=read(k,a,BANK)[0]; d={};p=16
 while p+8<=len(b):
  n=u(b,p+4);d[b[p:p+4]]=b[p+8:p+8+n];p+=8+n
 media={i:d[b'DATA'][o:o+n] for i,o,n in struct.iter_unpack('<III',d[b'DIDX'])}
 h=d[b'HIRC'];p=4;items={}
 for j in range(u(h,0)):
  n=u(h,p+1);items[u(h,p+5)]=(h[p],h[p+9:p+5+n],p+9);p+=5+n
 return b[:16],d,media,items
CURVE=0x716dbf35
def track_path(doc):
 track=doc.get('track','song-v2')
 if not re.fullmatch('song-v2|audio-[0-9a-f]{32}',track):raise ValueError('音轨无效')
 return ROOT/'projects'/(track+'.wem')

def track_duration(doc):
 with track_path(doc).open('rb') as f:
  header=f.read(48)
 if len(header)!=48 or u(header,24)!=48000:raise ValueError('音轨格式异常')
 return u(header,44)/48000

def music(a,doc):
 radius=float(doc.get('radius',50))
 gain=float(doc.get('gain',-3))
 if not 1<=radius<=500 or not -60<=gain<=12:raise ValueError('距离或增益超出范围')
 header,d,media,items=parse(banks[0][0],a)
 wem=bytearray(track_path(doc).read_bytes())
 if wem[20:28]!=media[357101952][20:28] or not u(wem,44):raise ValueError('歌曲应为 48 kHz 双声道 Vorbis')
 # Match the game bank's stereo Wwise channel configuration.
 wem[40:44]=media[357101952][40:44]
 media[357101952]=wem
 scoped=doc.get('audioBinding','intact')=='intact'
 if scoped:
  from tower_audio import add_local_death
  add_local_death(items,media)
 index=bytearray();data=bytearray()
 for key,v in media.items():
  data.extend(bytes(-len(data)%16));index.extend(struct.pack('<III',key,len(data),len(v)));data.extend(v)
 d[b'DIDX']=index;d[b'DATA']=data
 # Use the original Wwise Vorbis decoder, original event and action IDs.
 # In scoped mode the start cue lives on the independent fan track.
 def change(key,new):
  t,b,p=items[key];items[key]=(t,bytes(new),p)
 b=bytearray(items[849660890][1])
 if len(b)!=49 or u(b,5)!=357101952 or u(b,0)!=0x40001 or b[31] or b[43]!=3:raise ValueError('音库结构已变化')
 struct.pack_into('<I',b,13,len(wem))
 b[39]=9;struct.pack_into('<H',b,41,1)
 b[31:32]=struct.pack('<BBBfI',2,5,0x4a,gain,1 if scoped else 0)
 change(849660890,b)
 ev=items[3117429448][1]
 if ev!=struct.pack('<BI',1,878042777):raise ValueError('炮艇塔事件结构已变化')
 if scoped:
  if items[1293805868][1]!=struct.pack('<BII',2,564054230,548851223):raise ValueError('播放事件已变化')
  change(1293805868,struct.pack('<BI',1,564054230))
 else:
  change(3117429448,bytes([2])+ev[1:]+struct.pack('<I',564054230))
 # Reuse a native 240 m attenuation preset solely on the song's container.
 # Keep other tower sounds and the shared 80 m preset intact.
 curve=parse(*banks[1])[3][107331623]
 data=bytearray(curve[1])
 for off in (37,49,61,88,100):
  struct.pack_into('<f',data,off,struct.unpack_from('<f',data,off)[0]*radius/240)
 items={CURVE:(14,data,0),**items}
 parent=items[183748701][1]
 if parent[13:15]!=bytes([1,5]) or parent[19:21]!=bytes(2):raise ValueError('音源定位结构已变化')
 change(183748701,parent[:13]+struct.pack('<BBBfI',2,5,0x4b,6,CURVE)+bytes([0,3,9])+parent[21:])
 d[b'HIRC']=struct.pack('<I',len(items))+b''.join(struct.pack('<BII',t,len(b)+4,i)+b for i,(t,b,p) in items.items())
 out=b''.join(k+struct.pack('<I',len(v))+v for k,v in d.items())
 return header[:4]+struct.pack('<I',len(out))+header[8:]+out

