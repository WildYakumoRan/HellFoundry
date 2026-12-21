"""Gunship music, build 27243501. Only resource patches, no runtime hook."""
from sound import parse
from engine import read,gd,struct,u,ANIM,FAN,UnitHeader
from srkit.util.ids import TYPE_HASH_LOOKUP

GUN=('5b8e9f92fa039467','f65a48f4b064c550')
CONTROL=('8f37322ea9eeb062','bf56135a75ac836c')
CONTROL_KEY='8e3eab93e0d0529b'
DOOR='65cb77987cdf950d'
DEATH=3566831934
LEAF_STOP=0x316dbf3a
LEAF_MUTE=0x316dbf3b
LEAF=849660890
STOP=0x316dbf36
MUTE=0x316dbf37
SONG=183748701
NODE=0x8f5d5c91
OPEN_CUE=0x744b22e4
CLOSE_CUE=0x379abd3f

def require(ok):
 if not ok:raise ValueError('炮艇塔事件、挂点或音库布局与支持版本不符，已中止导出')

def lookup_events():
 raw=read('b9ee36888ef19818','9ba626afa44a3aa3',TYPE_HASH_LOOKUP)[0]
 require(len(raw)==8+16*u(raw,0))
 mid=len(raw)//2
 require(u(raw,mid)==u(raw,0))
 pairs={k:v for k,v in struct.iter_unpack('<II',raw[4:mid]) if k}
 reverse={k:v for k,v in struct.iter_unpack('<II',raw[mid+4:]) if k}
 require(reverse.get(DEATH)==0xf643eeee)
 for word,event in [('open',1293805868),('close',3117429448)]:
  require(pairs[gd.murmur64(('objectives_destroy_gunship_spawner_door_'+word).encode())>>32]==event)
 require(pairs.get(0xf643eeee)==DEATH)
 return pairs

def sound_anchor(b):
 # Append a child at the existing emitter. Keep all original transform indices.
 h=UnitHeader.parse(b); p=h.transform_info_offset;n=u(b,p)
 q=p+16;r=q+64*n;s=r+64*n;t=s+4*n;end=t+4*n
 require(n==168 and end==h.customization_offset and u(b,t+20)==0x11fbc895)
 require(NODE not in struct.unpack_from('<168I',b,t))
 identity=struct.pack('<16f',1,0,0,0,1,0,0,0,1,0,0,0,1,1,1,0)
 extra=b[q:r]+identity+b[r:s]+b[r+320:r+384]+b[s:t]+struct.pack('<HH',1,5)+b[t:end]+struct.pack('<I',NODE)+bytes(8)
 out=bytearray(b[:q]+extra+b[end:])
 struct.pack_into('<I',out,p,n+1)
 for at in (76,80,88,92,96,100,112):
  require(u(b,at)>=end)
  struct.pack_into('<I',out,at,u(b,at)+144)
 return bytes(out)

def schedule(period,duration):
 # Hold the requested spin speed. Find the shortest repeating timeline with
 # room for full one-shots and a small guard against frame quantization.
 if not 0<duration<1048:raise ValueError('音乐应短于 1048 秒')
 choices=[]
 for turns in range(1, min(160,int(1048/period))+1):
  length=period*turns
  count=int(length/max(2,duration+.075))
  if not count:continue
  gap=length/count-duration
  choices.append((gap,turns,count))
  if gap<.15:break
 if not choices:raise ValueError('音乐超出当前自转周期可容纳的动画时长')
 _,turns,count=min(choices)
 return turns,count

def timed_clip(clip,interval):
 # Insert cues at fixed real-time intervals, independent of the spin period.
 # Keep the native channel lookahead: the first position key is at the end
 # of the clip, and is followed by interleaved rotation keys.
 duration=struct.unpack_from('<f',clip,8)[0]
 turns,count=schedule(duration,interval)
 period=duration
 duration*=turns
 out=bytearray(clip[:188]);index=0
 struct.pack_into('<f',out,8,duration)
 # The clock is 20 bits (upper four bits in the low nibble of the key).
 # Keep the channel order, including the two lookahead keys per rotation.
 previous={}
 for turn in range(turns):
  p=188
  while p<len(clip)-6:
   flag,ms=struct.unpack_from('<HH',clip,p)
   require(flag>>14 in (1,3) and flag&15==0)
   ready=previous.get(flag,0)
   while index<count and (index==0 or index*duration/count*1000<ready):
    out.extend(struct.pack('<HIf',2,OPEN_CUE,index*duration/count))
    index+=1
   time=round(turn*period*1000)+ms
   require(time<1<<20)
   previous[flag]=time
   size=8 if flag>>14==3 else 10
   out.extend(struct.pack('<HH',flag|(time>>16),time&65535))
   out.extend(clip[p+4:p+size]);p+=size
  require(p==len(clip)-6)
 for i in range(index,count):out.extend(struct.pack('<HIf',2,OPEN_CUE,i*duration/count))
 return out+struct.pack('<HI',3,len(out)+2)

def motion(a,fan,interval):
 # Cue 0x744b22e4 is routed by the native animation trigger table to
 # spawn_gunship. Move it off the hatch, retaining both mechanical cues.
 door=bytearray(read(DOOR,a,ANIM)[0])
 cue=struct.pack('<HIf',2,OPEN_CUE,0)
 require(len(door)==1868 and door.count(cue)==2)
 for base in (0,934):
  require(door[base+188:base+198]==cue and u(door,base+640)==CLOSE_CUE)
  struct.pack_into('<I',door,base+190,CLOSE_CUE)
 require(len(fan)==8216 and u(fan,12)==8216 and fan[16:4108]==fan[4124:])
 parts=[]
 for base in (0,4108):
  clip=fan[base:base+4108]
  require(clip[-6:]==struct.pack('<HI',3,4104))
  parts.append(timed_clip(clip,interval))
 result=bytearray(b''.join(parts))
 struct.pack_into('<I',result,12,len(result))
 return [(FAN,ANIM,(bytes(result),b'',b'')),(DOOR,ANIM,(bytes(door),b'',b''))]

def finish(header,chunks,items):
 chunks[b'HIRC']=struct.pack('<I',len(items))+b''.join(struct.pack('<BII',t,len(b)+4,i)+b for i,(t,b,_) in items.items())
 body=b''.join(k+struct.pack('<I',len(v))+v for k,v in chunks.items())
 return header[:4]+struct.pack('<I',len(body))+header[8:]+body

def bind_death(items):
 # Stop_E_O, no fade. Mute_O prevents later fan iterations rearming a wreck.
 # Cover both the song container and the actual sound on this object.
 require(STOP not in items and MUTE not in items)
 require(items[DEATH][1]==struct.pack('<BIII',3,390939177,753110529,790173260))
 native=items[390939177][1]
 require(native.hex()=='0301509a261400013bc800000000040600')
 stop=native[:2]+struct.pack('<I',SONG)+native[6:9]+bytes(4)+native[13:]
 mute=struct.pack('<HI',0x0603,SONG)+bytes.fromhex('0000000400')
 _,event,_=items.pop(DEATH)
 items[STOP]=(3,stop,0)
 items[MUTE]=(3,mute,0)
 require(LEAF_STOP not in items and LEAF_MUTE not in items)
 items[LEAF_STOP]=(3,stop[:2]+struct.pack('<I',LEAF)+stop[6:],0)
 items[LEAF_MUTE]=(3,mute[:2]+struct.pack('<I',LEAF)+mute[6:],0)
 items[DEATH]=(4,struct.pack('<B4I',7,LEAF_STOP,LEAF_MUTE,STOP,MUTE)+event[1:],0)

def control_bank(a):
 head,d,_,items=parse(CONTROL_KEY,a)
 bind_death(items)
 return finish(head,d,items)

def add_local_death(items,media):
 # Missions without an airfield do not necessarily load the control bank.
 # Carry its explosion sound and event into the gunship bank as well.
 _,_,samples,src=parse(CONTROL_KEY,CONTROL[0])
 explosion=0x09e2e4cf;bus=0x15b724b7;parent=0x357f6be2
 require(u(src[explosion][1],26)==bus and u(src[bus][1],8)==parent)
 sample=u(src[explosion][1],5)
 require(sample==0x097da555 and sample not in media and src[explosion][1][4]==0)
 media[sample]=samples[sample]
 t,b,p=items[parent]
 require(b[-8:]==struct.pack('<II',1,0x55f1d26))
 items[parent]=(t,b[:-8]+struct.pack('<III',2,0x55f1d26,bus),p)
 for i in (0x7f252ff,0x152d3955,explosion,bus,390939177,753110529,790173260,DEATH):
  require(i not in items)
  items[i]=src[i]
 t,b,p=items[bus]
 require(u(b,len(b)-28)==6 and u(b,len(b)-20)==0x849c624)
 items[bus]=(t,b[:-28]+struct.pack('<II',1,explosion),p)
 t,b,p=items[790173260]
 require(u(b,2)==explosion and len(b)==18)
 items[790173260]=(t,b[:10]+items[564054230][1][10:],p)
 bind_death(items)
