"""Solid modeling in world metres. Only committed results are stored by /external."""
import base64,struct
import numpy as np
import manifold3d as md
from engine import combine

def check(ok,msg):
    if not ok:raise ValueError(msg)

def points(a,d,limit=256):
    p=np.asarray(a,float)
    check(p.ndim==2 and p.shape[1]==d and 1<len(p)<=limit and np.isfinite(p).all() and abs(p).max()<=5000,'坐标数量或范围无效')
    return p

def manifold(v,tri):
    check(len(v)<=250000,'请先减少网格顶点')
    v,ids=np.unique(np.round(v,6),axis=0,return_inverse=True)
    t=ids.reshape(-1)[np.asarray(tri).reshape(-1,3)]
    t=t[(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,2]!=t[:,0])]
    check(len(t),'没有有效三角面')
    a,b,c=v[t].transpose(1,0,2)
    if (a*np.cross(b,c)).sum()<0:t=t[:,::-1]
    m=md.Manifold(md.Mesh(np.ascontiguousarray(v,np.float32),np.ascontiguousarray(t,np.uint32)))
    check(m.status()==md.Error.NoError and m.volume()>1e-10,'需要封闭实体，请检查开口、重叠面或法线方向')
    return m

def source(obj):
    v,_,indices=combine(dict(parts=[obj]))
    return manifold(v,np.concatenate(indices))

def unit(x):
    n=np.linalg.norm(x)
    check(n>1e-7,'路径有重合点或折返')
    return x/n

def sweep(poly,path):
    path=points(path,3,128)
    edges=[unit(e) for e in np.diff(path,axis=0)]
    tangents=[edges[0]]+[unit(a+b) for a,b in zip(edges,edges[1:])]+[edges[-1]]
    # Parallel transport the profile to avoid twists on non-planar paths.
    t=tangents[0]
    x=np.array([1.,0,0]) if abs(t[0])<.9 else np.array([0.,1,0])
    x=unit(x-x.dot(t)*t)
    rings=[];n=len(poly)
    for center,z in zip(path,tangents):
        check(1+t.dot(z)>1e-6,'路径折返过急')
        x=unit(x-(x.dot(z)/(1+t.dot(z)))*(t+z))
        rings.append(center+poly@np.array([x,np.cross(z,x)]))
        t=z
    caps=md.triangulate([poly]).astype(int)
    tris=caps[:,::-1].tolist()+(caps+(len(path)-1)*n).tolist()
    for k in range(len(path)-1):
        for i in range(n):
            a=k*n+i;b=k*n+(i+1)%n
            tris.extend([(a,b,b+n),(a,b+n,a+n)])
    return manifold(np.vstack(rings),tris)

def number(d,k,low=-5000,high=5000):
    v=float(d[k]);check(low<=v<=high,'数值超出可用范围')
    return v

def run(d):
    op=d['op']
    if op in ('pull','revolve','sweep'):
        p=points(d['profile'],2)
        if np.allclose(p[0],p[-1]):p=p[:-1]
        check(len(p)>=3 and len(np.unique(p,axis=0))==len(p),'轮廓需要至少三个不同的点，请移除重复点')
        area=np.sum(p[:,0]*np.roll(p[:,1],-1)-p[:,1]*np.roll(p[:,0],-1))/2
        check(abs(area)>1e-7,'轮廓面积为零')
        if area<0:p=p[::-1].copy()
        cs=md.CrossSection([p])
        check(abs(cs.area()-abs(area))<max(1e-6,abs(area)*1e-6),'轮廓自交，请按边界顺序绘制')
        if op=='pull':
            h=number(d,'depth')
            check(abs(h)>=.001,'拉伸距离不能为零')
            obj=cs.extrude(abs(h)).translate((0,0,min(h,0)))
            obj=obj.rotate({'XY':(0,0,0),'XZ':(90,0,0),'YZ':(90,0,90)}[d['plane']])
        elif op=='revolve':
            axis=number(d,'axis')
            check(p[:,0].min()>=axis-1e-7,'旋转轴应位于轮廓左侧或贴住左边界')
            obj=cs.translate((-axis,0)).revolve(64,number(d,'angle',.1,360)).translate((axis,0,0))
        else:obj=sweep(p, d['path'])
    else:
        obj=source(d['base'])
        if op=='split':
            parts=obj.decompose()
            check(1<len(parts)<=128 and all(x.volume()>0 for x in parts),'未检测到可分离的独立实体，或存在内部空腔')
            return parts
        if op=='hole':
            i='XYZ'.index(d['axis'])
            bounds=np.asarray(obj.bounding_box()).reshape(2,3)
            pos=bounds.mean(0)
            pos[[j for j in range(3) if j!=i]]+=np.array([number(d,'u'),number(d,'v')])
            depth=number(d,'depth',0)
            h=np.ptp(bounds[:,i])+2 if not depth else depth+1
            if depth:pos[i]=bounds[1,i]+1-h/2
            tool=md.Manifold.cylinder(h,number(d,'radius',.001),circular_segments=48,center=True)
            tool=tool.rotate([(0,90,0),(90,0,0),(0,0,0)][i]).translate(pos)
        else:tool=source(d['tool'])
        if op in ('hole','subtract'):
            old=obj.volume();obj=obj-tool
            check(obj.volume()<old-1e-9,'刀具体与目标没有相交')
        elif op=='union':obj=obj+tool
        elif op=='intersect':obj=obj^tool
        else:raise ValueError('未知操作')
    return [obj]

def model(d):
    out=[]
    for obj in run(d):
        check(obj.status()==md.Error.NoError and obj.volume()>1e-9,'结果为空，请检查相交范围')
        mesh=obj.to_mesh()
        v=np.array(mesh.vert_properties[:,:3],dtype='<f4')
        t=np.array(mesh.tri_verts,dtype='<u4')
        check(len(v)<=250000 and np.isfinite(v).all() and abs(v).max()<=5000,'结果超出建模范围')
        # Split hard edges for lighting while retaining the topology on the next operation.
        if len(t)*3<=30000:
            v=v[t.ravel()];t=np.arange(len(v),dtype='<u4')
        raw=struct.pack('<II',len(v),t.size)+v.tobytes()+v[:,:2].tobytes()+t.tobytes()
        out.append(dict(data=base64.b64encode(raw).decode(),volume=obj.volume(),count=len(v),
                        pos=((v.min(0)+v.max(0))/2).tolist(),size=np.ptp(v,axis=0).tolist()))
    return out
