import * as T from 'three'
import { GLTFLoader } from './three/jsm/loaders/GLTFLoader.js'
import { GLTFExporter } from './three/jsm/exporters/GLTFExporter.js'
import { OBJLoader } from './three/jsm/loaders/OBJLoader.js'
import { OrbitControls } from './three/OrbitControls.js'

export async function destination(name, ext) {
  const mime = ext === 'zip' ? 'application/zip' : 'model/gltf-binary'
  const suggestedName = (name || 'Foundry').replace(/[\\/:*?"<>|]/g, '_') + '.' + ext
  if (!window.showSaveFilePicker)
    return async (blob) => {
      const a = document.createElement('a')
      a.download = suggestedName
      a.href = URL.createObjectURL(blob)
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    }
  const file = await showSaveFilePicker({
    suggestedName,
    types: [{ description: ext.toUpperCase(), accept: { [mime]: ['.' + ext] } }],
  })
  return async (blob) => {
    const stream = await file.createWritable()
    try {
      await stream.write(blob)
      await stream.close()
    } catch (e) {
      await stream.abort().catch(() => {})
      throw e
    }
  }
}
async function post(path, data) {
  const r = await fetch(path, { method: 'POST', body: data })
  if (!r.ok) throw Error((await r.json()).error)
  return r
}
function parse(data) {
  const manager = new T.LoadingManager()
  manager.setURLModifier((url) => {
    if (!/^(blob:|data:)/i.test(url)) throw Error('请使用嵌入所有资源的 GLB')
    return url
  })
  return new GLTFLoader(manager).parseAsync(data, '')
}
function flatten(root) {
  const vertices = [],
    indices = [],
    tex = [],
    pt = new T.Vector3()
  root.updateMatrixWorld(true)
  root.traverseVisible((o) => {
    if (!o.isMesh) return
    if (o.isInstancedMesh) throw Error('请在 Blender 中将实例转为实体')
    if (o.isSkinnedMesh) o.skeleton.update()
    const geo = o.geometry,
      n = geo.attributes.position.count,
      start = vertices.length / 3,
      uv = geo.attributes.uv
    if (start + n > 2000000) throw Error('模型超过 200 万顶点，请先减面')
    for (let i = 0; i < n; i++) {
      o.getVertexPosition(i, pt).applyMatrix4(o.matrixWorld)
      vertices.push(pt.x, -pt.z, pt.y)
      tex.push(uv ? uv.getX(i) : pt.x, uv ? uv.getY(i) : pt.y)
    }
    const neg = o.matrixWorld.determinant() < 0
    const id = (i) => start + (geo.index ? geo.index.getX(i) : i)
    for (let i = 0; i < (geo.index?.count ?? n); i += 3)
      indices.push(id(i), id(i + (neg ? 2 : 1)), id(i + (neg ? 1 : 2)))
  })
  if (!indices.length) throw Error('文件里没有可用的三角网格')
  const pos = new Float32Array(vertices),
    box = new T.Box3().setFromArray(pos)
  const blob = new Blob([
    new Uint32Array([pos.length / 3, indices.length]),
    pos,
    new Float32Array(tex),
    new Uint32Array(indices),
  ])
  return {
    blob,
    size: box
      .getSize(pt)
      .toArray()
      .map((x) => Math.max(0.001, x)),
    count: pos.length / 3,
  }
}
export async function preview(file, { modal, dialog, el, btn, insert, status, light }) {
  if (file.size > 256 * 1024 ** 2) throw Error('文件上限为 256 MiB')
  status('正在读取 ' + file.name)
  const obj = /\.obj$/i.test(file.name)
  const data = obj
    ? null
    : /\.blend$/i.test(file.name)
      ? await (await post('/blend', file)).arrayBuffer()
      : await file.arrayBuffer()
  const { scene, animations } = obj
    ? { scene: new OBJLoader().parse(await file.text()), animations: [] }
    : await parse(data)
  const name = file.name.replace(/\.[^.]+$/, '')
  const root = modal('导入模型 · ' + name),
    canvas = el('canvas'),
    row = el('div', '', 'row')
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setSize(510, 270)
  renderer.setClearColor(0x101925)
  const world = new T.Scene(),
    cam = new T.PerspectiveCamera(42, 510 / 270, 0.0001, 100000)
  light(world)
  world.add(scene)
  const controls = new OrbitControls(cam, canvas)
  const mixer = new T.AnimationMixer(scene),
    clips = el('select'),
    time = el('input'),
    clock = el('output')
  let action,
    playing = false,
    at = 0,
    last = performance.now(),
    frame
  const toggle = btn('播放', () => {
    playing = !playing
    toggle.textContent = playing ? '暂停' : '播放'
  })
  function set(sec) {
    at = sec
    time.value = at
    clock.textContent = at.toFixed(2) + ' s'
    if (action) {
      action.time = at
      action.paused = true
      mixer.update(0)
    }
  }
  function select() {
    mixer.stopAllAction()
    const clip = animations[+clips.value]
    action = mixer.clipAction(clip)
    action.setLoop(T.LoopOnce, 1)
    action.clampWhenFinished = true
    action.play()
    time.max = clip.duration
    set(0)
  }
  time.type = 'range'
  time.min = 0
  time.step = 0.001
  time.ariaLabel = '动画时间'
  animations.forEach((a, i) =>
    clips.add(new Option((a.name || '动画 ' + (i + 1)) + ' · ' + a.duration.toFixed(2) + ' s', i)),
  )
  if (animations.length) {
    select()
    clips.onchange = select
    time.oninput = () => {
      playing = false
      toggle.textContent = '播放'
      set(+time.value)
    }
    row.append(toggle, time, clock)
  }
  const box = new T.Box3().setFromObject(scene, true)
  if (box.isEmpty()) {
    dialog.close()
    renderer.dispose()
    throw Error('空场景')
  }
  box.getCenter(controls.target)
  const dist = Math.max(0.1, box.getSize(new T.Vector3()).length() * 1.6)
  cam.position.copy(controls.target).addScaledVector(new T.Vector3(0.4, 0.25, 1), dist)
  cam.near = dist / 1000
  cam.far = dist * 1000
  cam.updateProjectionMatrix()
  controls.update()
  const note = el(
    'p',
    flatten(scene).count +
      ' 顶点 · ' +
      (animations.length
        ? '拖动时间轴选取 MOD 姿势。动画保存在工程中，可另存为动画 GLB。'
        : '静态模型 · 旋转视角检查后添加。'),
  )
  const apply = btn('添加到场景', async () => {
    playing = false
    apply.disabled = true
    try {
      const { blob, size } = flatten(scene)
      const body = new Blob([new Uint32Array([blob.size]), blob, data || new ArrayBuffer(0)])
      const { key } = await (await post('/external', body)).json()
      await insert({
        key,
        mesh: 0,
        name,
        size,
        rot: [0, 0, 0],
        sourceGLB: !!data,
        animated: animations.length > 0,
        pose: at,
        clip: +clips.value,
      })
      dialog.close()
      status('已导入 ' + name + ' · 游戏导出使用选定姿势')
    } catch (e) {
      note.textContent = e.message
      apply.disabled = false
    }
  })
  apply.className = 'primary'
  root.append(canvas)
  if (animations.length) root.append(clips, row)
  root.append(note, apply)
  function draw(t) {
    if (playing) set((at + (t - last) / 1000) % (+time.max || 1))
    last = t
    renderer.render(world, cam)
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  dialog.addEventListener(
    'close',
    () => {
      cancelAnimationFrame(frame)
      controls.dispose()
      renderer.dispose()
      scene.traverse((o) => {
        o.geometry?.dispose()
        for (const m of [o.material].flat())
          if (m) {
            m.map?.dispose()
            m.dispose()
          }
      })
    },
    { once: true },
  )
}
export async function output(assembly, parts, animated) {
  const scene = new T.Scene(),
    zup = new T.Group(),
    clips = []
  zup.rotation.x = -Math.PI / 2
  scene.add(zup)
  for (const [i, g] of assembly.children.entries()) {
    if (!g.visible) continue
    const p = parts[i],
      mesh = g.children[0],
      node = new T.Group()
    node.name = p.name
    node.position.copy(g.position)
    node.quaternion.copy(g.quaternion)
    node.scale.copy(g.scale)
    zup.add(node)
    if (animated && p.sourceGLB) {
      const r = await fetch('/source?k=' + p.key)
      if (!r.ok) throw Error('缺少源文件 ' + p.key + '.glb')
      const src = await parse(await r.arrayBuffer())
      const holder = new T.Group()
      holder.position.copy(mesh.position)
      holder.scale.copy(mesh.scale)
      holder.rotation.x = Math.PI / 2
      node.add(holder)
      holder.add(src.scene)
      const id = new Map()
      src.scene.traverse((o) => {
        const key = o.name || o.uuid
        o.name = 'part' + i + '_' + o.uuid.replaceAll('-', '')
        id.set(key, o.name)
        if (o.isMesh && p.tint) o.material = mesh.material
      })
      for (const a of src.animations) {
        a.name = p.name + '_' + a.name
        for (const t of a.tracks) {
          const j = t.name.lastIndexOf('.'),
            key = t.name.slice(0, j)
          if (id.has(key)) t.name = id.get(key) + t.name.slice(j)
        }
        clips.push(a)
      }
    } else {
      const o = new T.Mesh(mesh.geometry, mesh.material)
      o.position.copy(mesh.position)
      o.scale.copy(mesh.scale)
      node.add(o)
    }
  }
  if (!zup.children.length) throw Error('请先添加可见零件')
  const bytes = await new GLTFExporter().parseAsync(scene, {
    binary: true,
    animations: clips,
    trs: true,
  })
  if (new DataView(bytes).getUint32(8, true) !== bytes.byteLength) throw Error('GLB 长度校验失败')
  return new Blob([bytes], { type: 'model/gltf-binary' })
}
