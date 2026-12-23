"""Read exported ZIP without the patch writer, check motions and audio, all archive copies."""
from engine import *
from sound import BANK,banks,parse
from tower_audio import CONTROL,CONTROL_KEY,GUN,DOOR,DEATH,sound_anchor,lookup_events
import hashlib
def records(z):
 for file in z.namelist():
  if not file.endswith('.patch_0'):continue
  b=z.read(file);g=z.read(file+'.gpu_resources');assert not z.read(file+'.stream')
  assert u(b,0)==0xf0000011
  for j in range(u(b,8)):
   p=72+32*u(b,4)+j*80
   key,typ,o,_,a=struct.unpack_from('<5Q',b,p);n,st,size=struct.unpack_from('<3I',b,p+56)
   assert st==0 and o+n<=len(b) and (not size or a+size<=len(g))
   yield file[5:21],f'{key:016x}',typ,b[o:o+n],g[a:a+size]
def verify_unit(a,b,g,scoped=True):
 original=read(target,a)
 check_launch(a,sound_anchor(original[0]) if scoped else original[0],b,None)
 m=Model((b,b'',g));old=Model(original)
 if not scoped:assert m.tr==old.tr
 else:assert m.tr[:-1]==old.tr and m.tr[-1]['parent_bone']==5
 if scoped:assert int(m.tr[-1]['name_hash'])==0x8f5d5c91 and m.tr[-1]['matrix']==m.tr[5]['matrix']
 for i in (20,21,22):
  x=m.meshes[i];s=m.streams[x['stream_index']];z=x['sections'][0]
  assert x==dict(old.meshes[i],section_offset=old.meshes[i]['section_offset']+336)
  tri=np.frombuffer(g,'<u%d'%(2+2*s.index_buffer_type),z['num_indices'],s.index_buffer_offset+(2+2*s.index_buffer_type)*z['index_offset']).reshape(-1,3)
  assert np.all(tri==tri[:,0,None])
  p=z['vertex_offset']*s.vertex_stride;n=z['num_vertices']*s.vertex_stride
  assert g[s.vertex_buffer_offset+p:s.vertex_buffer_offset+p+n]==original[2][old.streams[2].vertex_buffer_offset+p:old.streams[2].vertex_buffer_offset+p+n]
 for mi in range(14,20):
  x=m.meshes[mi];s=m.streams[x['stream_index']]
  p=m.h.bone_info_offset;p+=u(b,p+4+4*x['lod_index']);r=p+u(b,p+12)
  for j,sec in enumerate(x['sections']):
   idx=np.frombuffer(g,'<u%d'%(2+2*s.index_buffer_type),sec['num_indices'],s.index_buffer_offset+(2+2*s.index_buffer_type)*sec['index_offset'])
   assert idx.max()<sec['num_vertices']
   assert len(idx)%3==0
   v=np.frombuffer(g,'u1',sec['num_vertices']*40,s.vertex_buffer_offset+sec['vertex_offset']*40).reshape(-1,40)
   slots=np.unique(v[idx,36]);assert len(slots)==1
   i=sec['group_index'];slot=int(slots[0]);assert slot<u(b,r+8+8*i)
   joint=u(b,r+u(b,r+4+i*8)+slot*4)
   assert u(b,p+u(b,p+8)+4*joint)==9
   bind=np.frombuffer(b,'<f',16,p+u(b,p+4)+64*joint).reshape(4,4)
   assert np.allclose(bind[3,:3],[0,0,-15.5203886])
  xyz=v[:,4:16].copy().view('<f')
  assert np.isfinite(xyz).all() and xyz[:,2].max()<42.71
 # Compare every static draw and shadow against the final assembled wreck.
 from wreck import geometry_sets,BODY,LIGHT,TONGUE
 doc=json.loads((ROOT/'projects/Arrowhead.json').read_text('utf8'))
 verts,_,batches=geometry_sets(doc['wreck'])
 for i in [0,1,2,8,9,10,11,12,13]:
  x=m.meshes[i];s=m.streams[x['stream_index']]
  assert x['lod_index']==-1 and x['transform_index']==old.meshes[i]['transform_index']
  assert (6,0) not in layout(s)
  if i>=8:assert x['material_slot_ids']==[BODY,LIGHT,TONGUE] and len(x['sections'])==3
  for j,z in enumerate(x['sections']):
   ids=np.frombuffer(g,'<u%d'%(2+2*s.index_buffer_type),z['num_indices'],s.index_buffer_offset+(2+2*s.index_buffer_type)*z['index_offset'])
   assert np.array_equal(ids,batches[j] if i>=8 else np.concatenate(batches))
   assert ids.max()<z['num_vertices'] and z['vertex_offset']+z['num_vertices']<=s.num_vertices
   pts=np.ndarray((len(verts),3),dtype='<f',buffer=g,offset=s.vertex_buffer_offset+z['vertex_offset']*s.vertex_stride+layout(s)[0,0][0],strides=(s.vertex_stride,4))
   assert np.allclose(pts,verts,atol=.0001)
 return np.ptp(xyz,axis=0).tolist()
def check_door(a,b):
 orig=read(DOOR,a,ANIM)[0]
 assert b==orig.replace(bytes.fromhex('e4224b74'),bytes.fromhex('3fbd9a37'))
 assert b.count(bytes.fromhex('3fbd9a37'))==4 and bytes.fromhex('e4224b74') not in b

def verify_anim(a,b,scoped=True):
 half=len(b)//2
 assert u(b,12)==len(b) and b[16:half]==b[half+16:]
 assert b[-6:]==struct.pack('<HI',3,half-4)
 stripped=bytearray(b[:188]);pos=188;times=[]
 while pos<half-6:
  flag=struct.unpack_from('<H',b,pos)[0]
  if flag==2:
   cue,t=struct.unpack_from('<If',b,pos+2)
   assert cue==0x744b22e4
   times.append(t);pos+=10
  else:
   size=8 if flag>>14==3 else 10
   stripped+=b[pos:pos+size];pos+=size
 turns=9 if scoped else 1
 assert pos==half-6
 if scoped:
  assert len(times)==7 and times[0]==0 and min(np.diff(times+[216]))>30.77225+.075
 else:assert times==[]
 stripped+=struct.pack('<HI',3,4104)
 b=stripped
 orig=read(FAN,a,ANIM)[0]
 assert len(b)==194+3914*turns
 assert struct.unpack_from('<f',b,8)[0]==24*turns and b[16:166]==orig[16:166]
 assert b[174:188]==orig[174:188] and b[166:174]==bytes(8)
 p=188;errors=[];last=0
 while p<len(b)-6:
  h,t=struct.unpack_from('<HH',b,p);bone=h>>4&1023;t+=(h&15)<<16
  if bone==7:
   assert t>last;last=t
   q=u(b,p+4);s=(q&3);assert s in (2,3)
   f=(((q>>2)&1023)-512)*.75/512;g=(((q>>22)&1023)-512)*.75/512
   theta=2*(math.acos(f) if s==2 else math.asin(g))
   errors.append(abs(math.remainder(theta-2*math.pi*t/24000,2*math.pi)))
  p+=8 if h>>14==3 else 10
 assert last==24000*turns and len(errors)==255*turns and max(errors)<.004
 return len(errors),round(math.degrees(max(errors)),4)
def check_scope(events):
 # Evaluate the exported instructions with distinct mock AkGameObjectIDs.
 live=set();muted=set()
 def post(event,who):
  ev=events[event]
  for action, in struct.iter_unpack('<I',ev[1:]):
   command,container=struct.unpack_from('<HI',events[action])
   if container!=183748701:continue
   if command==0x0403:
    if who not in muted:live.add(who)
   elif command==0x0103:live.discard(who)
   elif command==0x0603:muted.add(who)
   else:raise AssertionError(command)
 for who in ('A','B'):post(1293805868,who)
 post(3117429448,'A');post(DEATH,'airport')
 assert live=={'A','B'}
 post(DEATH,'A')
 assert live=={'B'} and 'A' in muted
 post(1293805868,'A');post(1293805868,'B')
 assert live=={'B'}
 post(DEATH,'B')
 assert not live
 # Different runtime IDs are still possible. A missed stop can leave
 # one pass playing, but the sound itself must never be infinite.
 post(1293805868,'fan1');post(DEATH,'debris1')
 assert 'fan1' in live
 assert u(events[849660890],38)==1

def verify_sound(a,bank_key,b):
 assert len(b)==u(b,4)+16
 p=16;chunks={}
 while p<len(b):
  n=u(b,p+4);chunks[b[p:p+4]]=b[p+8:p+n+8];p+=8+n
 assert p==len(b)
 for k,o,n in struct.iter_unpack('<III',chunks[b'DIDX']):
  data=chunks[b'DATA'][o:o+n];assert len(data)==n and o%16==0
  if k==357101952:
   wem=bytearray((ROOT/'projects/song-v2.wem').read_bytes())
   struct.pack_into('<I',wem,40,0x3102)
   assert data==wem and u(data,44)==1477068 and u(data,4)+8==len(data)
   (ROOT/'tests/roundtrip.wem').write_bytes(data)
 h=chunks[b'HIRC'];p=4;found=False;objects={}
 for j in range(u(h,0)):
  n=u(h,p+1);k=u(h,p+5)
  objects[k]=h[p+9:p+5+n]
  if k==849660890:
   found=True;s=h[p+9:p+5+n]
   assert u(s,0)==0x40001 and u(s,5)==357101952 and u(s,13)==len(wem)
   assert struct.unpack_from('<BBBfI',s,31)==(2,5,74,-3,1)
   assert s[49:53]==bytes([9,1,1,0])
  p+=5+n
 assert p==len(h) and len(objects)==u(h,0)
 original=parse(CONTROL_KEY,a if a in CONTROL else CONTROL[0])
 assert objects[DEATH]==struct.pack('<B7I',7,0x316dbf3a,0x316dbf3b,0x316dbf36,0x316dbf37,390939177,753110529,790173260)
 assert objects[0x316dbf36]==bytes.fromhex('03015dc8f30a00013b0000000000040600')
 assert objects[0x316dbf37]==bytes.fromhex('03065dc8f30a0000000400')
 assert objects[0x316dbf3a]==bytes.fromhex('0301dacba43200013b0000000000040600')
 assert objects[0x316dbf3b]==bytes.fromhex('0306dacba4320000000400')
 for action in (390939177,753110529):
  assert objects[action]==original[3][action][1]
 assert u(objects[790173260],2)==0x9e2e4cf
 assert objects[0x9e2e4cf]==original[3][0x9e2e4cf][1]
 samples={i:chunks[b'DATA'][o:o+n] for i,o,n in struct.iter_unpack('<III',chunks[b'DIDX'])}
 assert samples[0x97da555]==original[2][0x97da555]
 if a in CONTROL:
  assert bank_key==CONTROL_KEY and samples==original[2]
  assert len(objects)==len(original[3])+4
  for key,(_,body,_) in original[3].items():
   if key!=DEATH:assert objects[key]==body
  return objects
 assert bank_key==banks[0][0] and a in GUN and found and len(objects)==30
 assert objects[790173260][10:]==objects[564054230][10:]
 assert objects[0x15b724b7][-8:]==struct.pack('<II',1,0x9e2e4cf)
 assert objects[0x357f6be2][-12:]==struct.pack('<III',2,0x55f1d26,0x15b724b7)
 assert struct.unpack('<BI',objects[1293805868])==(1,564054230)
 assert not {0x316dbf38,0x316dbf39}.intersection(objects)
 assert struct.unpack('<BI',objects[3117429448])==(1,878042777)
 assert u(objects[564054230],2)==183748701
 assert u(objects[183748701],20)==0x716dbf35
 assert struct.unpack_from('<f',objects[0x716dbf35],61)[0]==80
 assert u(objects[849660890],26)==183748701
 check_scope(objects)
 return objects
def verify():
 lookup_events()
 sounds={}
 file=ROOT/'exports/Arrowhead-v7-80m.zip'
 with zipfile.ZipFile(file) as z:
  assert z.testzip() is None and len(z.namelist())==43
  rows=list(records(z));assert len(rows)==64
  for a,k,typ,b,g in rows:
   assert (int(k,16),typ) in table(a)
   if typ==UNIT:extent=verify_unit(a,b,g)
   elif typ==ANIM and k==FAN:frames,err=verify_anim(a,b)
   elif typ==ANIM and k==DOOR:check_door(a,b)
   elif typ==BANK:sounds[a]=verify_sound(a,k,b)
   elif typ==TEX:assert k in ('30c40f5f444b69f0','690770b9647a943e') and len(g)==1928
   elif typ==MAT:assert k=='6476dab5fbed129d' and len(b)==576
   else:raise AssertionError('Unexpected record')
  assert {a for a,k,t,b,g in rows if t==UNIT}==set(units[target][1])
  assert set(sounds)==set(GUN+CONTROL)
  for a in GUN:
   for c in CONTROL:check_scope({**sounds[a],**sounds[c]})
  for key in (DOOR,FAN):assert {a for a,k,t,b,g in rows if k==key}==set(units[target][1])
  print(json.dumps(dict(records=len(rows),static_wreck_lods=6,shadow_lods=3,audio_events=3,bank_copies=4,scope_simulation=True,bounds=extent,rotation_keys=frames,max_angle_error_deg=err,sha256=hashlib.sha256(file.read_bytes()).hexdigest()),indent=2))
def verify_baseline():
 with zipfile.ZipFile(ROOT/'exports/Arrowhead-v7-model-only.zip') as z:
  assert z.testzip() is None
  count=0
  for a,k,t,b,g in records(z):
   assert t in (UNIT,TEX,MAT,ANIM) and a in units[target][1]
   if t==UNIT:verify_unit(a,b,g,False)
   if t==ANIM:
    assert k==FAN
    verify_anim(a,b,False)
   count+=1
  assert count==50
  print('Model-only variant: 50 records, no custom audio or door cues')
if __name__=='__main__':verify();verify_baseline()


