import * as T from 'three'
import {OrbitControls} from './three/OrbitControls.js'

export function workshop({dialog,modal,parts,index,commit,api,light}){
 const root=modal('实体建模 · 米'),base=parts[index]
 dialog.classList.add('cad')
 root.innerHTML=`
 <div class="cadGrid">
 <div>
 <select id="operation" aria-label="建模操作">
 <option value="pull">草图拉伸 · Pull</option><option value="revolve">旋转成型 · Revolve</option>
 <option value="sweep">路径扫掠 · Sweep</option><option value="union">合并实体 · Combine</option>
 <option value="subtract">减去刀具 · Cut</option><option value="intersect">保留交集</option>
 <option value="hole">钻孔 · Hole</option><option value="split">拆分独立实体 · Disassemble</option>
 <option value="restore">还原运算前零件</option></select>
 <div id="sketch">
 <div class="row"><select id="pen"><option value="poly">多边形</option><option value="rect">矩形</option><option value="circle">圆形</option></select><button id="backPt">退点</button><button id="clearPt">清空</button></div>
 <canvas id="paper" width="640" height="400"></canvas>
 <small>点击逐点绘制，自动封口。矩形和圆形请拖动。每格 1 米，吸附 0.25 米。</small>
 <details><summary>轮廓坐标 · 每行两个数</summary><textarea id="coords"></textarea></details>
 </div>
 <div id="pull"><div class="row">平面<select id="plane"><option>XY</option><option>XZ</option><option>YZ</option></select>距离<input id="height" type="number" step=".1" value="2"></div><input id="handle" aria-label="拉伸" type="range" min="-20" max="20" value="2" step=".1"></div>
 <div id="revolve"><div class="row">轴 X<input id="axisX" type="number" value="-2" step=".25">角度<input id="degrees" type="number" min=".1" max="360" value="360"></div><small>沿虚线旋转，轴平行于世界 Z，轮廓放在轴右侧。</small></div>
 <div id="sweep">路径 XYZ · 每行一个点<textarea id="path">0 0 0
0 0 5
4 0 9
9 0 9</textarea><small>截面原点沿路径移动。急弯处请缩小截面，避免自交。</small></div>
 <div id="existing"><p id="baseName"></p><div id="second">第二个零件<select id="toolPart"></select></div>
 <div id="hole"><div class="row">轴<select id="direction"><option>Z</option><option>X</option><option>Y</option></select>直径<input type="number" id="diam" value="1" step=".1"></div>
 <div class="row">深度<input type="number" id="depth" value="0" step=".1"></div><small>0 为通孔，正值从包围盒正轴侧向内切入。</small>
 <div class="row"><span id="offsets"></span><input id="u" type="number" value="0" step=".1"><input id="v" type="number" value="0" step=".1"></div></div>
 <p id="tip"></p></div></div>
 <div><canvas id="cadView"></canvas><small>实体预览 · 左键环绕 / 滚轮缩放</small>
 <p id="report"></p><button class="primary" id="commitCad">应用到场景</button></div></div>`
 const $=k=>root.querySelector('#'+k),val=k=>$(k).value,num=k=>{if(!val(k).trim()||!Number.isFinite(+val(k)))throw Error('请填写数字');return +val(k)}
 const paper=$('paper'),ctx=paper.getContext('2d'),mode=$('operation')
 $('baseName').textContent=base?'目标 · '+base.name:'请先在场景选中一个实体'
 parts.forEach((p,i)=>{if(i!==index&&!p.hidden)$('toolPart').add(new Option((i+1)+' · '+p.name,i))})
 const world=new T.Scene(),cam=new T.PerspectiveCamera(42,1,.001,20000),renderer=new T.WebGLRenderer({canvas:$('cadView'),antialias:true})
 renderer.setSize(640,640,false);renderer.setClearColor(0x0f1922);cam.up.set(0,0,1);light(world)
 const orbit=new OrbitControls(cam,renderer.domElement),group=new T.Group()
 world.add(group);orbit.addEventListener('change',render)
 function render(){renderer.render(world,cam)}
 function clear(){for(const o of group.children){o.geometry.dispose();o.material.dispose()}group.clear()}
 let poly=[[-1,-1],[1,-1],[1,1],[-1,1]],anchor,version=0,timer,result,remove,first=true,dead=false
 function draw(){
  ctx.clearRect(0,0,640,400)
  ctx.lineWidth=2
  for(let i=-8;i<=8;i++){
   ctx.strokeStyle=i?'#233849':'#617889';ctx.beginPath()
   ctx.moveTo(320+i*40,0);ctx.lineTo(320+i*40,400)
   ctx.moveTo(0,200+i*40);ctx.lineTo(640,200+i*40);ctx.stroke()
  }
  if(mode.value==='revolve'){
   const x=320+40*Number(val('axisX'));ctx.strokeStyle='#ffca54';ctx.setLineDash([8,6]);ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,400);ctx.stroke();ctx.setLineDash([])
  }
  ctx.beginPath();for(const [x,y] of poly)ctx.lineTo(320+x*40,200-y*40)
  ctx.closePath();ctx.strokeStyle='#6ce6ff';ctx.fillStyle='#49c8ff33';ctx.fill();ctx.stroke()
  ctx.fillStyle='#fff';for(const [x,y] of poly)ctx.fillRect(316+x*40,196-y*40,8,8)
 }
 function point(e){
  const r=paper.getBoundingClientRect()
  return [Math.round(((e.clientX-r.left)/r.width-.5)*64)/4,Math.round((.5-(e.clientY-r.top)/r.height)*40)/4]
 }
 function set(p){poly=p;$('coords').value=p.map(v=>v.join(' ')).join('\n');schedule()}
 paper.onpointerdown=e=>{
  if(e.button!==0)return
  const a=point(e)
  if(val('pen')==='poly'){set([...(first?[]:poly),a]);first=false;return}
  anchor=a;paper.setPointerCapture(e.pointerId)
 }
 paper.onpointermove=e=>{
  if(!anchor)return
  const [x,y]=anchor,[a,b]=point(e),r=Math.hypot(a-x,b-y)
  set(val('pen')==='rect'?[[x,y],[a,y],[a,b],[x,b]]:Array.from({length:48},(_,i)=>[x+r*Math.cos(i*Math.PI/24),y+r*Math.sin(i*Math.PI/24)].map(n=>+n.toFixed(5))))
 }
 paper.onlostpointercapture=()=>anchor=null
 $('backPt').onclick=()=>{first=false;set(poly.slice(0,-1))}
 $('clearPt').onclick=()=>{first=false;set([])}
 const parse=id=>val(id).trim().split(/\n/).filter(x=>x.trim()).map(line=>line.trim().split(/[，,\s]+/).map(Number))
 function schedule(){
  const op=mode.value,sketch=['pull','revolve','sweep'].includes(op),binary=['union','subtract','intersect'].includes(op)
  for(const key of ['pull','sweep','revolve','hole'])$(key).hidden=op!==key
  $('sketch').hidden=!sketch;$('existing').hidden=sketch;$('second').hidden=!binary
  $('offsets').textContent='偏移 '+ 'XYZ'.replace(val('direction'),'')
  $('tip').textContent=op==='restore'?'恢复操作前的零件、颜色和原始位置。':op==='split'?'按连通性拆分，保留各部分的世界坐标。':'使用世界坐标计算，结果继承目标色。可撤销或还原运算前零件。'
  draw();clearTimeout(timer);const stamp=++version
  $('commitCad').disabled=true;$('report').textContent='计算中…'
  timer=setTimeout(async()=>{
   try{
    if(!sketch&&(!base||base.hidden))throw Error('请选中可见零件后再打开建模工具')
    remove=sketch?[]:[index]
    if(op==='restore'){
     if(!base.originals)throw Error('此零件没有合并或切割记录')
     result=null;clear();render();$('report').textContent='将还原 '+base.originals.length+' 个零件'
    }else{
     const req={op}
     if(sketch)req.profile=poly
     else req.base=base
     if(binary){
      if(!val('toolPart'))throw Error('请添加第二个可见实体')
      const i=num('toolPart');req.tool=parts[i];remove.push(i)
     }
     if(op==='pull')Object.assign(req,{plane:val('plane'),depth:num('height')})
     if(op==='revolve')Object.assign(req,{axis:num('axisX'),angle:num('degrees')})
     if(op==='sweep')req.path=parse('path')
     if(op==='hole')Object.assign(req,{axis:val('direction'),radius:num('diam')/2,depth:num('depth'),u:num('u'),v:num('v')})
     const rows=await api('model',req)
     if(dead||stamp!==version)return
     result=rows;clear()
     for(const r of rows){
      const buf=Uint8Array.from(atob(r.data),c=>c.charCodeAt(0)).buffer
      r.raw=buf
      const [n,m]=new Uint32Array(buf,0,2),geo=new T.BufferGeometry()
      geo.setAttribute('position',new T.BufferAttribute(new Float32Array(buf,8,n*3),3))
      geo.setIndex(new T.BufferAttribute(new Uint32Array(buf,8+20*n,m),1));geo.computeVertexNormals()
      group.add(new T.Mesh(geo,new T.MeshStandardMaterial({color:0x69cce7,roughness:.53})))
     }
     const box=new T.Box3().setFromObject(group)
     const dir=cam.position.clone().sub(orbit.target)
     if(dir.length()<.01)dir.set(.7,-1,.85)
     box.getCenter(orbit.target);cam.position.copy(orbit.target).addScaledVector(dir.normalize(),box.getSize(new T.Vector3()).length()*1.55)
     orbit.update();render()
     $('report').textContent=rows.length+' 个实体 · '+rows.reduce((s,r)=>s+r.volume,0).toFixed(3)+' m³ · '+rows.reduce((s,r)=>s+r.count,0)+' 顶点'
    }
    $('commitCad').disabled=false
   }catch(e){if(!dead&&stamp===version){clear();render();$('report').textContent=e.message}}
  },140)
 }
 root.oninput=e=>{
  if(e.target.id==='coords'){first=false;poly=parse('coords');if(poly.some(p=>p.length!==2||!p.every(Number.isFinite)))poly=[]}
  if(e.target.id==='handle')$('height').value=val('handle')
  if(e.target.id==='height')$('handle').value=val('height')
  if(e.target.id==='pen')first=true
  schedule()
 }
 $('commitCad').onclick=async()=>{
  const op=mode.value
  const entries=[],indices=remove.slice()
  const controls=[...root.querySelectorAll('button,input,select,textarea')]
  controls.forEach(n=>n.disabled=true);paper.style.pointerEvents='none'
  try{
   if(!result)entries.push(...base.originals)
   else for(const r of result){
    const res=await fetch('/external',{method:'POST',body:new Blob([new Uint32Array([r.raw.byteLength]),r.raw])})
    const item=await res.json()
    if(!res.ok)throw Error(item.error)
    const part={key:item.key,mesh:0,name:mode.selectedOptions[0].text.split(' · ')[0]+' '+(entries.length+1),size:r.size,pos:r.pos,rot:[0,0,0]}
    if(indices.length){
     Object.assign(part,{tint:base.tint,glow:base.glow,tongue:base.tongue})
     if(op!=='split')part.originals=indices.map(i=>parts[i])
    }
    entries.push(part)
   }
   if(!dead){await commit(indices,entries);dialog.close()}
  }catch(e){$('report').textContent=e.message;controls.forEach(n=>n.disabled=false);paper.style.pointerEvents=''}
 }
 dialog.addEventListener('close',()=>{dead=true;root.oninput=null;clearTimeout(timer);dialog.classList.remove('cad');clear();orbit.dispose();renderer.dispose();renderer.forceContextLoss()},{once:true})
 set(poly)
}
