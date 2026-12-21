from engine import *
parts=[]
def add(name,key,mesh,size,x,z,y=0,rot=(0,0,0),glow=False):
 parts.append(dict(name=name,key=key,mesh=mesh,size=size,pos=[x,y,z],rot=list(rot),glow=glow))
crate='410642dc8640bd28'
barrel='be018c9bab248d20'
ring='dedfc9d33f30a03f'
gear='70c4bc03e447bd62'
box='a847d8372962ce35'
def rod(name,x,z,X,Z,w,d,glow=False,y=0):
 add(name,crate,5,[math.hypot(X-x,Z-z),d,w],(x+X)/2,(z+Z)/2,y,[0,math.degrees(math.atan2(z-Z,X-x)),0],glow)
add('无脸面甲',barrel,7,[15.4,21.3,12],0,27,rot=[90,0,0])
add('颈部转轴',barrel,6,[7,7,6.3],0,15.2)
add('胸甲',crate,7,[20,11,8.6],0,8.2)
add('胸甲底梁',crate,6,[24,12,3],0,4.3)
add('基座',barrel,6,[19,15,5.7],0,1.5)
for side in [-1,1]:
 label='左' if side<0 else '右'
 rod(label+'肩装甲',side*2.8,12.2,side*11.4,8.45,5.1,10)
 rod(label+'肩灯带',side*3.3,14.7,side*11.8,11,.52,10.1,True)
 add(label+'肩轴',gear,4,[3.15,8.4,7.2],side*10.6,7.2)
 add(label+'耳轴',gear,4,[2.3,6,6],side*7.2,29.65-side*2.65)
for j in (-1,1):
 add('徽章底托',barrel,6,[9.5,9.5,1.85],0,8.9,j*5.35,[90,0,0])
 add('面甲轮缘',ring,6,[15.8,.5,21.45],0,27,j*4.7,glow=True)
 add(('前' if j<0 else '后')+'胸 · 光能者徽记',EMBLEM,-1,[7.8,.52,8],0,8.9,j*6.31,glow=True)
for n,z,r in [('领环',15,9),('底座光带',2.3,19.4)]:
 add(n,ring,6,[r,.68,r*.84],0,z,rot=[90,0,0],glow=True)
def arrow(x):return 30-.43*x
rod('贯穿箭杆',-19,arrow(-19),19,arrow(19),1.42,1.8,True)
for s in (-1,1):
 x=-13.7+s*1.1;z=arrow(x)+s*2.1
 rod('箭羽 '+str(s),x,z,x-5.8,z+2.5,1.48,2,True)
 rod('羽根 '+str(s),x,z,-12.2,arrow(-12.2),1.4,1.9,True)
 x=12.9+s*1.55;z=arrow(12.9)+s*3.7
 rod('箭镞 '+str(s),x,z,19.5,arrow(19.5),1.6,2.15,True)
rod('箭镞底边',11.35,arrow(12.9)-3.7,14.45,arrow(12.9)+3.7,1.24,2,True)
doc=dict(name='箭头重工 · 剑马西行',parts=parts,target=target,group=1,color=True,audio=True,audioBinding="intact",radius=80,seconds=24)
if __name__=='__main__':
 from wreck import pose
 doc['wreck']=pose(parts)
 (ROOT/'projects/Arrowhead.json').write_text(json.dumps(doc,ensure_ascii=False,indent=2),encoding='utf8')
 v,uv,idx=combine(doc);print(len(v),v.min(0),v.max(0),[len(i)//3 for i in idx])
 blob,count=build(doc);(ROOT/'exports/Arrowhead-v7-80m.zip').write_bytes(blob);print(len(blob),count)

