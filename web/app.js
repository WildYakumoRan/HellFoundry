import { Part, AssemblyModel, AssemblyScene, PartSelection } from './assembly.js'
import { destination, preview as previewFile, output } from './exchange.js'
import * as T from 'three'
import { OrbitControls } from './three/OrbitControls.js'
import { TransformControls } from './three/TransformControls.js'
const $ = (id) => document.getElementById(id),
  all = (s) => [...document.querySelectorAll(s)],
  status = (t) => ($('status').textContent = t)
const tower = 'a8ae6952b375ef6c',
  badge = '39b278e635929e71',
  rad = Math.PI / 180
const api = async (path, data) => {
  let r = await fetch(
    '/' + path,
    data
      ? {
          method: 'POST',
          body: JSON.stringify(data),
          headers: { 'Content-Type': 'application/json' },
        }
      : {},
  )
  if (!r.ok) throw Error((await r.json()).error)
  return path.startsWith('mesh?') ? r.arrayBuffer() : r.json()
}
window.onunhandledrejection = (e) => status('提示　' + e.reason.message)
window.onerror = (msg) => status(String(msg))
const el = (t, txt = '', cls = '') => {
  let a = document.createElement(t)
  a.className = cls
  a.textContent = txt
  return a
}
const btn = (t, fn) => {
  let b = el('button', t)
  b.onclick = fn
  return b
}
const catalog = await api('catalog'),
  lib = new Map(
    catalog.map(([id, name, path]) => [id, { name: name || path.split('/').pop() || id, path }]),
  )
const scene = new T.Scene(),
  cam = new T.PerspectiveCamera(38, 1, 0.05, 15000),
  view = $('stage')
cam.up.set(0, 0, 1)
const renderer = new T.WebGLRenderer({ canvas: view, antialias: true, alpha: true })
renderer.setPixelRatio(Math.min(2, devicePixelRatio))
const orbit = new OrbitControls(cam, view),
  gizmo = new TransformControls(cam, view),
  assembly = new T.Group()
scene.add(assembly, gizmo.getHelper())
gizmo.setSize(0.74)
function light(scene) {
  scene.add(new T.HemisphereLight(0xe8f3ff, 0x8492b0, 1.65))
  for (let [x, y, z, c, i] of [
    [4, -7, 9, 0xffffff, 2.4],
    [-6, 2, 5, 0x9adfff, 3.5],
    [5, 4, 3, 0xb195ff, 2.4],
  ]) {
    let l = new T.DirectionalLight(c, i)
    l.position.set(x, y, z)
    scene.add(l)
  }
}
light(scene)
const grid = new T.GridHelper(240, 120, 0x83a5be, 0x536d85)
grid.rotation.x = Math.PI / 2
grid.material.transparent = true
grid.material.opacity = 0.33
scene.add(grid)
const thumb = new T.WebGLRenderer({ canvas: $('thumb'), alpha: true, antialias: true }),
  mini = new T.Scene(),
  tc = new T.PerspectiveCamera(35, 110 / 86, 0.001, 6000)
tc.up.set(0, 0, 1)
light(mini)
let hatch,
  sample,
  doc,
  selected = -1,
  active,
  meta,
  filter = '收藏',
  playing = false,
  angle = 0,
  ghost,
  epoch = 0,
  history = [],
  redo = [],
  drag,
  tool = 'translate',
  targetInfo,
  cache = new Map(),
  busy = false
const spec = () => doc.target === tower && doc.group === 1
// Free preview buffers after they leave both scenes. Shared meshes stay live.
function trimMeshes() {
  const used = new Set()
  for (const s of [scene, mini])
    s.traverse((o) => {
      if (o.geometry) used.add(o.geometry)
    })
  let bytes = 0
  for (const [key, entry] of [...cache].reverse()) {
    let g = entry.mesh
    if (!g || used.has(g)) continue
    bytes +=
      g.attributes.position.array.byteLength +
      g.attributes.normal.array.byteLength +
      g.index.array.byteLength
    if (bytes > 24 * 1024 * 1024 || cache.size > 32) {
      g.dispose()
      cache.delete(key)
    }
  }
}
let trimTimer
function trimSoon() {
  clearTimeout(trimTimer)
  trimTimer = setTimeout(trimMeshes, 500)
}
async function geo(k, m = -1) {
  let key = k + '@' + m
  if (!cache.has(key))
    cache.set(
      key,
      api('mesh?k=' + k + '&m=' + m)
        .then((buf) => {
          let [n, s] = new Uint32Array(buf, 0, 2),
            g = new T.BufferGeometry()
          g.setAttribute('position', new T.BufferAttribute(new Float32Array(buf, 8, n * 3), 3))
          g.setIndex(new T.BufferAttribute(new Uint32Array(buf, 8 + n * 12, s), 1))
          g.computeVertexNormals()
          g.computeBoundingBox()
          g.computeBoundingSphere()
          cache.get(key).mesh = g
          trimSoon()
          return g
        })
        .catch((e) => {
          cache.delete(key)
          throw e
        }),
    )
  const entry = cache.get(key)
  cache.delete(key)
  cache.set(key, entry)
  return entry
}
const center = (g) => g.boundingBox.getCenter(new T.Vector3()),
  dims = (g) => g.boundingBox.getSize(new T.Vector3())
const steel = new T.MeshStandardMaterial({
  color: 0x899aaa,
  metalness: 0.48,
  roughness: 0.58,
  side: T.DoubleSide,
})
const blue = new T.MeshStandardMaterial({
  color: 0x6255bb,
  metalness: 0.5,
  roughness: 0.42,
  side: T.DoubleSide,
})
const cyan = new T.MeshStandardMaterial({
  color: 0x55ddff,
  emissive: 0x149bdb,
  metalness: 0.22,
  roughness: 0.31,
  side: T.DoubleSide,
})
const red = new T.MeshStandardMaterial({ color: 0x992728, emissive: 0xaa1605, side: T.DoubleSide })
const wire = new T.MeshBasicMaterial({
  color: 0xffdb83,
  wireframe: true,
  transparent: true,
  opacity: 0.14,
  depthWrite: false,
})
const outline = new T.BoxHelper(new T.Mesh(), 0xffdb54)
scene.add(outline)
outline.visible = false
const pink = new T.MeshStandardMaterial({
  color: 0xff3769,
  emissive: 0x760619,
  roughness: 0.52,
  side: T.DoubleSide,
})
// Model selection uses an independent pivot. The mesh array stays flat so
// GLB and game exports always see the same world transforms as the viewport.
const checkedParts = new Set(),
  pivot = new T.Group()
scene.add(pivot)
let layout, activeModel, previousPivot
function moveModel() {
  const factor = pivot.scale.toArray().find((v) => v !== previousPivot.scale.x) ?? pivot.scale.x
  pivot.scale.setScalar(Math.max(0.001, factor))
  activeModel.transform(pieces(), previousPivot, pivot)
  previousPivot = pivot.clone()
  pieces().forEach((p, i) => {
    if (activeModel.contains(p)) paint(i)
  })
  sync()
  stats()
}
function broken(d = doc) {
  return d._showWreck && d.wreck && d.target === tower && d.group === 1
}
function pieces(d = doc) {
  return broken(d) ? d.wreck : d.parts
}
function paint(i) {
  let p = pieces()[i],
    g = assembly.children[i],
    o = g.children[0]
  o.material =
    broken() && p.tongue
      ? pink
      : spec() && p.glow
        ? doc.color
          ? cyan
          : red
        : spec() && doc.color
          ? blue
          : steel
  if (p.paintRGB && o.userData.rgb !== p.paintRGB) {
    if (!o.userData.original) {
      o.userData.original = o.geometry
      o.geometry = o.geometry.clone()
    }
    coat(o.geometry, p.paintRGB)
    o.userData.rgb = p.paintRGB
  } else if (!p.paintRGB && o.userData.original) {
    o.geometry.dispose()
    o.geometry = o.userData.original
    delete o.userData.original
    delete o.userData.rgb
  }
  if (p.tint || p.paintRGB) {
    if (!o.userData.coat)
      o.userData.coat = new T.MeshStandardMaterial({
        side: T.DoubleSide,
        metalness: 0.2,
        roughness: 0.48,
      })
    o.material = o.userData.coat
    o.material.vertexColors = !!p.paintRGB
    o.material.needsUpdate = true
    o.material.color.set(p.paintRGB ? 0xffffff : p.tint)
    o.material.emissive.set(spec() && p.glow && !p.paintRGB ? p.tint : 0).multiplyScalar(0.5)
  }
  g.position.fromArray(p.pos)
  g.rotation.fromArray(p.rot.map((v) => v * rad))
  g.scale.fromArray(p.size)
  g.visible = !p.hidden
}
async function make(p) {
  let geo0 = await geo(p.key, p.mesh),
    o = new T.Mesh(geo0, steel),
    g = new T.Group(),
    d = dims(geo0)
  o.scale.set(...d.toArray().map((v) => 1 / Math.max(0.000001, v)))
  if (p.mirrorX) o.scale.x *= -1
  o.position.copy(center(geo0)).negate().multiply(o.scale)
  g.add(o)
  return g
}
function bounds() {
  let box = new T.Box3()
  for (let g of assembly.children) if (g.visible) box.expandByObject(g, true)
  if (box.isEmpty()) box.set(new T.Vector3(-2, -2, 0), new T.Vector3(2, 2, 4))
  return box
}
function fit(axis = '透视') {
  let b = bounds(),
    c = b.getCenter(new T.Vector3()),
    s = b.getSize(new T.Vector3()),
    dir = { 正: [0, -1, 0], 侧: [1, 0, 0], 顶: [0, -0.0001, 1] }[axis] || [0.29, -1, 0.13]
  let dist =
    Math.max(s.z, Math.hypot(s.x, s.y) / cam.aspect, axis === '顶' ? s.y : 0) * 1.84 +
    Math.min(s.y, s.x) * 0.32
  cam.position.copy(c).addScaledVector(new T.Vector3(...dir).normalize(), Math.max(dist, 0.2))
  orbit.target.copy(c)
  orbit.update()
  $('viewName').textContent = axis
}
function resize() {
  let w = view.clientWidth,
    h = view.clientHeight
  renderer.setSize(w, h, false)
  cam.aspect = w / h
  cam.updateProjectionMatrix()
}
new ResizeObserver(resize).observe($('view'))
resize()
let prev = performance.now()
// Material substitutions live for one render pass only. Picking, painting and
// GLB export keep using the editable mesh, even in grey or native preview.
import { original } from './original.js'
const references = new Map()
let shade = 0
function clearReferences() {
  for (const entry of references.values()) entry.handle.dispose()
  references.clear()
}
function reference(p, o) {
  const key = p.key + '@' + p.mesh
  if (!references.has(key)) {
    const entry = {}
    references.set(key, entry)
    entry.handle = original({
      part: p,
      mesh: new T.Mesh(o.geometry, steel),
      scene: new T.Group(),
      api,
      render: () => {},
      bar: document.createElement('div'),
      initial: true,
      ready: (mesh) => (entry.mesh = mesh),
    })
  }
  return references.get(key).mesh
}
$('viewColors').onclick = () => {
  shade = (shade + 1) % 3
  $('viewColors').textContent = ['颜色 · 涂装', '颜色 · 原色', '颜色 · 关闭'][shade]
  if (shade !== 1) clearReferences()
  status(
    [
      '显示工程涂装',
      '显示游戏底色 · 材质色表取首色近似，缺失时保留预览色',
      '灰模检查 · 保留工程颜色',
    ][shade],
  )
}
function drawAssembly() {
  if (!shade) {
    renderer.render(scene, cam)
    return
  }
  const saved = []
  try {
    assembly.children.forEach((g, i) => {
      if (!g.visible) return
      const p = pieces()[i],
        o = g.children[0]
      saved.push([o, o.geometry, o.material])
      if (shade === 2) o.material = steel
      else if (lib.has(p.key) && p.key !== badge) {
        const src = reference(p, o)
        if (src) {
          o.geometry = src.geometry
          o.material = src.material
        }
      }
    })
    renderer.render(scene, cam)
  } finally {
    for (const [o, geo, mat] of saved) {
      o.geometry = geo
      o.material = mat
    }
  }
}
function frame(t) {
  if (playing) turn(angle + (Math.min(0.1, (t - prev) / 1000) * 360) / (doc.seconds || 24))
  prev = t
  if (outline.visible) outline.update()
  drawAssembly()
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
function turn(n) {
  angle = n % 360
  assembly.rotation.z = angle * rad
  $('time').value = angle
  $('angle').value = Math.round(angle) + '°'
}
function stop() {
  playing = false
  turn(0)
  $('play').textContent = '▶　预览自转'
}
$('time').oninput = () => {
  playing = false
  gizmo.detach()
  outline.visible = false
  turn(+$('time').value)
  $('play').textContent = '↺　复位'
}
$('play').onclick = () => {
  if (playing || angle) {
    stop()
    select(selected)
  } else {
    playing = true
    gizmo.detach()
    outline.visible = false
    $('play').textContent = '■　停止预览'
  }
}
$('grid').onchange = (e) => (grid.visible = e.target.checked)
$('ghost').onchange = () => {
  if (ghost) ghost.visible = $('ghost').checked
}
for (let [id, dir] of Object.entries({
  front: '正',
  side: '侧',
  above: '顶',
  persp: '透视',
  fit: '透视',
}))
  $(id).onclick = () => fit(dir)
function assetButton(k, fn) {
  let { name, path } = lib.get(k),
    b = btn('', fn)
  b.className = 'item'
  b.title = path + ' · ' + k
  let t = el('span', '', 'flex')
  t.append(
    el('b', name),
    el(
      'small',
      name === path.split('/').pop()
        ? path.split('/').slice(-3, -1).join('/')
        : path.split('/').pop(),
    ),
  )
  b.append(el('span', k === badge ? '◉' : '⬡', 'cube'), t)
  return b
}
function results(q, type, root, onClick) {
  root.replaceChildren()
  let words = q.trim().toLowerCase().split(/\s+/)
  let hits = catalog.filter(
    ([k, name, path]) =>
      words.every((w) => (k + ' ' + name + ' ' + path).toLowerCase().includes(w)) &&
      (type === '全部' ||
        (type === '收藏'
          ? name
          : type === '机器人'
            ? /cyborg|\/cy_/.test(path)
            : /illuminate|\/il_/.test(path))),
  )
  let off = 0
  function more() {
    for (let [k] of hits.slice(off, off + 90)) {
      let b = assetButton(k, () => onClick(k, b))
      b.dataset.k = k
      b.classList.toggle('active', root === $('assets') && k === active)
      root.append(b)
    }
    off += 90
    if (off < hits.length) {
      let next = btn('继续显示 · ' + (hits.length - off), () => {
        next.remove()
        more()
      })
      root.append(next)
    }
  }
  more()
  if (!hits.length) root.append(el('p', '没有匹配的资产'))
  return hits.length
}
function library() {
  let q = $('search').value
  $('total').textContent =
    results(q, q && filter === '收藏' ? '全部' : filter, $('assets'), choose) + ' 项'
}
$('search').oninput = library
for (let b of all('[data-type]'))
  b.onclick = () => {
    filter = b.dataset.type
    all('[data-type]').forEach((t) => t.classList.toggle('on', t === b))
    library()
  }
async function choose(k) {
  active = k
  meta = null
  all('#assets .item').forEach((b) => b.classList.toggle('active', b.dataset.k === k))
  $('assetName').textContent = lib.get(k).name
  $('assetId').textContent = k
  $('meshes').replaceChildren()
  $('nativeAsset').disabled = $('add').disabled = $('asTarget').disabled = true
  if (sample) mini.remove(sample)
  thumb.clear()
  try {
    let a = await api('info?k=' + k)
    if (k !== active) return
    meta = a
    for (let x of a.meshes)
      $('meshes').add(
        new Option(
          '网格 ' + x.id + '　·　' + x.faces.toLocaleString() + ' 面　/ 组 ' + x.group,
          x.id,
        ),
      )
    if (k === badge) $('meshes').add(new Option('徽记浮雕', -1))
    $('meshes').value = a.default
    $('asTarget').disabled = !a.groups.length
    await preview()
  } catch (e) {
    if (active === k) {
      $('meshes').add(new Option('该项不支持独立网格'))
      status('无法载入　' + e.message)
    }
  }
}
async function preview() {
  let k = active,
    m = +$('meshes').value
  $('nativeAsset').disabled = $('add').disabled = true
  let g = await geo(k, m)
  if (k !== active || m !== +$('meshes').value) return
  if (sample) mini.remove(sample)
  sample = new T.Mesh(g, steel)
  mini.add(sample)
  sample.position.copy(center(g)).negate()
  tc.position
    .set(0.8, -1.2, 0.65)
    .normalize()
    .multiplyScalar(g.boundingSphere.radius * 3.55)
  tc.lookAt(0, 0, 0)
  thumb.render(mini, tc)
  $('nativeAsset').disabled = $('add').disabled = false
}
$('meshes').onchange = preview
function snapshot() {
  return JSON.stringify(doc)
}
function checkpoint(s = snapshot()) {
  history.push(s)
  if (history.length > 60) history.shift()
  redo = []
}
function stats() {
  let v = 0,
    f = 0
  for (let g of assembly.children)
    if (g.visible) {
      let a = g.children[0].geometry
      v += a.attributes.position.count
      f += a.index.count / 3
    }
  $('stats').textContent = v.toLocaleString() + ' 顶点 · ' + f.toLocaleString() + ' 面'
  $('extent').textContent =
    bounds()
      .getSize(new T.Vector3())
      .toArray()
      .map((v) => v.toFixed(1))
      .join(' × ') + ' m'
  if (spec() && bounds().max.z > 42.71) $('extent').textContent += '　⚠ 高于出机点'
  $('undo').disabled = !history.length
  $('redo').disabled = !redo.length
}
async function setTarget(k, group, a) {
  if (!a.groups.length) throw Error('目标需要独立的单网格 LOD 组')
  let g = a.groups.find((g) => g.id === group) || a.groups[0]
  if (broken() && (k !== tower || g.id !== 1)) {
    doc._showWreck = false
    await load(doc, false)
  }
  let geo0 = await geo(k, g.mesh)
  if (ghost) scene.remove(ghost)
  ghost = new T.Mesh(geo0, wire)
  ghost.visible = $('ghost').checked
  scene.add(ghost)
  if (hatch) scene.remove(hatch)
  if (k === tower && g.id === 1) {
    hatch = new T.Mesh(await geo(tower, 22), steel)
    hatch.position.set(6.00654, -0.25013, 32.1511)
    scene.add(hatch)
    hatch.visible = !!doc.doors && !broken()
  }
  targetInfo = a
  doc.target = k
  doc.group = g.id
  $('targetName').textContent = lib.get(k).name + '  ·  ' + k
  $('targetName').title = lib.get(k).path
  $('groups').replaceChildren()
  for (let v of a.groups)
    $('groups').add(
      new Option(
        (k === tower ? ['残骸', '完整塔身', '舱门'][v.id] : '组 ' + v.id) +
          '　/　网格 ' +
          v.mesh +
          '　·　' +
          v.lod +
          ' 级 LOD',
        v.id,
      ),
    )
  $('audio').disabled = !!broken() && doc.audioBinding !== 'both'
  $('audio').checked = !!doc.audio && !$('audio').disabled
  $('audio').parentNode.lastChild.textContent =
    doc.audioBinding === 'both' ? ' 持续音乐' : broken() ? ' 残骸静音' : ' 塔身音乐'
  $('wreck').hidden = !spec() || !doc.wreck
  $('wreck').textContent = broken() ? '返回塔身' : '查看残骸'
  $('wreck').classList.toggle('on', !!broken())
  $('pinkWrap').hidden = !broken()
  for (let id of ['play', 'time', 'seconds', 'doors']) $(id).disabled = !!broken()
  $('groups').value = g.id
  $('special').hidden = !spec()
  $('glow').disabled = !spec()
  $('play').title = spec() ? '使用导出的自转周期' : '仅预览，其他目标导出静态网格'
  $('ghost').parentNode.lastChild.textContent = spec() ? ' 原塔叠影' : ' 目标叠影'
  assembly.children.forEach((_, i) => paint(i))
}
async function changeTarget(k, group) {
  let a = await api('info?k=' + k)
  if (!a.groups.length) throw Error('未找到可替换的单网格 LOD 组')
  let old = snapshot()
  await setTarget(k, group ?? (k === tower ? 1 : a.groups.find((g) => g.mesh === a.default)?.id), a)
  checkpoint(old)
  stats()
  status('替换目标已更改 · 勾选叠影可对照原模型')
}
$('groups').onchange = () => changeTarget(doc.target, +$('groups').value)
$('asTarget').onclick = () =>
  changeTarget(active, meta.groups.find((g) => g.mesh === +$('meshes').value)?.id)
async function load(data, reset = true) {
  let id = ++epoch
  let [a, objects] = await Promise.all([
    api('info?k=' + data.target),
    Promise.all(pieces(data).map(make)),
  ])
  if (id !== epoch) return
  stop()
  doc = data
  checkedParts.clear()
  layout = new AssemblyScene(doc, broken())
  assembly.children.forEach((g) => {
    const o = g.children[0]
    o.userData.coat?.dispose()
    if (o.userData.original) o.geometry.dispose()
  })
  clearReferences()
  assembly.clear()
  trimSoon()
  for (let g of objects) assembly.add(g)
  $('name').value = doc.name
  $('seconds').value = doc.seconds
  for (let key of ['color', 'audio', 'doors']) $(key).checked = !!doc[key]
  await setTarget(doc.target, doc.group, a)
  if (reset) {
    history = []
    redo = []
    fit()
  }
  select(-1)
  status('已载入　' + doc.name + '　·　预览使用简化材质')
}
$('name').onchange = (e) => {
  checkpoint()
  doc.name = e.target.value
  stats()
}
for (let key of ['color', 'audio', 'doors', 'seconds'])
  $(key).onchange = (e) => {
    checkpoint()
    doc[key] = key === 'seconds' ? +e.target.value : e.target.checked
    if (hatch) hatch.visible = !!doc.doors && !broken()
    assembly.children.forEach((_, i) => paint(i))
    stats()
  }
$('undo').onclick = () => {
  if (history.length) {
    redo.push(snapshot())
    load(JSON.parse(history.pop()), false)
  }
}
$('redo').onclick = () => {
  if (redo.length) {
    history.push(snapshot())
    load(JSON.parse(redo.pop()), false)
  }
}
let fields = []
$('fields').append(el('span'), ...['X', 'Y', 'Z'].map((t) => el('b', t, t.toLowerCase())))
for (let [key, title] of Object.entries({ pos: '位置', rot: '角度', size: '尺寸' })) {
  $('fields').append(el('span', title))
  for (let i = 0; i < 3; i++) {
    let input = el('input')
    input.type = 'number'
    input.step = key === 'rot' ? 1 : 0.1
    input.setAttribute('aria-label', title + 'XYZ'[i])
    input.onchange = () => {
      if (activeModel) {
        const v = +input.value
        if (!input.value || !Number.isFinite(v) || (key === 'size' && v <= 0)) return sync()
        checkpoint()
        if (key === 'rot')
          pivot.rotation.setFromVector3(
            new T.Vector3(...pivot.rotation.toArray().slice(0, 3)).setComponent(i, v * rad),
          )
        else if (key === 'pos') pivot.position.setComponent(i, v)
        else pivot.scale.setScalar(v)
        moveModel()
        return
      }
      let p = pieces()[selected],
        v = +input.value
      if (!p || !input.value || !isFinite(v) || (key === 'size' && v <= 0)) return sync()
      checkpoint()
      if (key === 'size' && $('link').checked) p.size = p.size.map((t) => (t * v) / p.size[i])
      else p[key][i] = v
      paint(selected)
      sync()
      stats()
    }
    fields.push([input, key, i])
    $('fields').append(input)
  }
}
function sync() {
  let p = pieces()[selected]
  const values = activeModel
    ? {
        pos: pivot.position.toArray(),
        rot: pivot.rotation
          .toArray()
          .slice(0, 3)
          .map((n) => n / rad),
        size: pivot.scale.toArray(),
      }
    : p
  $('fields').children[12].textContent = activeModel ? '倍率' : '尺寸'
  for (let [field, k, i] of fields) {
    field.disabled = !values
    field.value = values ? +values[k][i].toFixed(4) : ''
  }
  $('tint').value = p?.tint || '#ffffff'
  $('tint').disabled = !p
  $('untint').disabled = !(p?.tint || p?.paintRGB)
  $('studio').disabled = !p
  $('nativePart').disabled = !p || !lib.has(p.key) || p.key === badge
  $('pink').checked = !!p?.tongue
  $('pink').disabled = !p
  $('label').value = activeModel?.name || p?.name || ''
  $('glow').checked = !!p?.glow
  $('glow').disabled = !p || !spec()
  for (let id of ['label', 'dup', 'remove'])
    $(id).disabled =
      !p && !(id === 'label' && activeModel && !(activeModel instanceof PartSelection))
}
function gVisible(i) {
  return !!pieces()[i] && !pieces()[i].hidden
}
// Shift selections follow the visible tree, whose order can differ from
// the flat exports array. The anchor survives list rebuilds by stable id.
let anchorId = null
function refreshSelection() {
  const scroll = $('layers').scrollTop
  if (checkedParts.size > 1) select(-1, new PartSelection(checkedParts), true)
  else
    select(
      pieces().findIndex((p) => checkedParts.has(p.id)),
      null,
      true,
    )
  $('layers').scrollTop = scroll
}
function markParts(ids, enabled) {
  for (const id of ids)
    if (enabled) checkedParts.add(id)
    else checkedParts.delete(id)
}
function choosePart(i, e, checkbox = false) {
  const part = pieces()[i]
  if (!part || !(checkbox || e.shiftKey || e.ctrlKey || e.metaKey)) {
    select(i)
    return
  }
  if (!checkbox && !checkedParts.size) {
    if (pieces()[selected]) checkedParts.add(pieces()[selected].id)
    else if (activeModel)
      markParts(
        activeModel.members(pieces()).map((p) => p.id),
        true,
      )
  }
  const ids = all('#layers .member').map((row) => row.dataset.id)
  const a = ids.indexOf(anchorId),
    b = ids.indexOf(part.id)
  if (e.shiftKey && a >= 0) {
    if (!checkbox && !e.ctrlKey && !e.metaKey) checkedParts.clear()
    markParts(ids.slice(Math.min(a, b), Math.max(a, b) + 1), checkbox ? e.target.checked : true)
  } else {
    markParts([part.id], !checkedParts.has(part.id))
    anchorId = part.id
  }
  refreshSelection()
}
function batch(mode) {
  for (const p of pieces())
    markParts(
      [p.id],
      mode === 'all' ||
        (mode === 'visible' && !p.hidden) ||
        (mode === 'invert' && !checkedParts.has(p.id)),
    )
  anchorId = null
  refreshSelection()
}
$('allParts').onclick = () => batch('all')
$('visibleParts').onclick = () => batch('visible')
$('invertParts').onclick = () => batch('invert')
$('clearParts').onclick = () => select(-1)

function select(i, model = null, keep = false) {
  if (!keep) {
    checkedParts.clear()
    anchorId = pieces()[i]?.id ?? null
  }

  activeModel = model
  layout.prune()
  const owner =
    model instanceof PartSelection
      ? null
      : model || layout.models.find((m) => m.id === pieces()[i]?.modelId)
  $('ungroupParts').disabled = !owner
  $('partPattern').disabled = model ? !model.members(pieces()).some((p) => !p.hidden) : !gVisible(i)
  $('editPart').disabled = !Part.canModel(pieces()[i])
  $('restoreParts').hidden = !pieces()[i]?.originals

  stop()
  selected = i
  gizmo.detach()
  outline.visible = false
  let g = assembly.children[i]
  if (g?.visible) {
    gizmo.attach(g)
    outline.setFromObject(g)
    outline.visible = true
  }
  if (model) {
    const box = new T.Box3()
    pieces().forEach((p, j) => {
      if (model.contains(p)) box.expandByObject(assembly.children[j], true)
    })
    box.getCenter(pivot.position)
    pivot.quaternion.identity()
    pivot.scale.setScalar(1)
    previousPivot = pivot.clone()
    gizmo.attach(pivot)
  }
  const root = $('layers')
  root.replaceChildren()
  function row(p, j) {
    const line = el('div', '', 'member')
    const checkbox = el('input')
    line.dataset.id = p.id
    checkbox.type = 'checkbox'
    checkbox.checked = checkedParts.has(p.id)
    checkbox.setAttribute('aria-label', '组合 ' + p.name)
    checkbox.onclick = (e) => choosePart(j, e, true)
    const b = btn('', (e) => choosePart(j, e))
    b.className = 'item' + (i === j || (model && model.contains(p)) ? ' active' : '')
    b.title = lib.get(p.key)?.path || p.name
    const eye = el('strong', p.hidden ? '○' : '◉')
    eye.title = '显示 / 隐藏，隐藏项不导出'
    eye.onclick = (e) => {
      e.stopPropagation()
      checkpoint()
      p.hidden = !p.hidden
      paint(j)
      select(i, model, true)
    }
    b.append(
      el('em', String(j + 1).padStart(2, '0')),
      el('b', p.name, 'flex'),
      el('span', p.glow && spec() ? '✦' : '', 'z'),
      eye,
    )
    if (p.modelId) line.classList.add('nested')
    line.append(checkbox, b)
    root.append(line)
  }
  for (const m of layout.models) {
    const header = btn('▾　' + m.name + '　· ' + m.members(pieces()).length, () => select(-1, m))
    header.className = 'modelRow' + (m === model ? ' on' : '')
    const groupLine = el('div', '', 'groupLine')
    const mark = el('input')
    mark.type = 'checkbox'
    const ids = m.members(pieces()).map((p) => p.id)
    mark.checked = ids.every((id) => checkedParts.has(id))
    mark.indeterminate = !mark.checked && ids.some((id) => checkedParts.has(id))
    mark.setAttribute('aria-label', '全选 ' + m.name)
    mark.onchange = () => {
      markParts(ids, mark.checked)
      anchorId = ids[0]
      refreshSelection()
    }
    groupLine.append(mark, header)
    root.append(groupLine)
    pieces().forEach((p, j) => {
      if (p.modelId === m.id) row(p, j)
    })
  }
  pieces().forEach((p, j) => {
    if (!p.modelId) row(p, j)
  })
  $('count').textContent = pieces().length
  updateGroupButton()
  sync()
  if (model instanceof PartSelection) $('label').disabled = true
  stats()
  root.querySelector('.on,.active')?.scrollIntoView({ block: 'nearest' })
}
function updateGroupButton() {
  const count = checkedParts.size
  $('selectionCount').textContent = count + ' / ' + pieces().length
  $('groupParts').disabled = count < 2
  $('groupParts').textContent = count ? '组合 (' + count + ')' : '组合'
}
$('groupParts').onclick = () => {
  checkpoint()
  const model = layout.group(checkedParts)
  checkedParts.clear()
  select(-1, model)
  status('已组合 · 选模型整体变换，选子零件单独编辑')
}
$('ungroupParts').onclick = () => {
  const model = activeModel || layout.models.find((m) => m.id === pieces()[selected]?.modelId)
  if (!model) return
  checkpoint()
  layout.ungroup(model)
  checkedParts.clear()
  select(-1)
  status('已解组 · 保留世界位置')
}
// Old projects can still recover the two scene parts from a legacy Boolean.
$('restoreParts').onclick = async () => {
  const next = structuredClone(doc),
    items = pieces(next),
    p = items[selected]
  const sceneState = new AssemblyScene(next, broken(next))
  for (const model of p.originalModels || []) {
    if (!sceneState.models.some((m) => m.id === model.id)) sceneState.models.push(model)
  }
  items.splice(
    selected,
    1,
    ...p.originals.map((o) =>
      Part.normalize({
        ...o,
        modelId: p.originalModels ? o.modelId : p.modelId,
        id: crypto.randomUUID(),
      }),
    ),
  )
  checkpoint()
  await load(next, false)
}
$('wreck').onclick = async () => {
  stop()
  doc._showWreck = !broken()
  await load(doc, false)
  fit()
  status(broken() ? '残骸 · 静止　/　与完整塔身一起导出' : '完整塔身 · 可预览自转')
}
$('pink').onchange = (e) => {
  checkpoint()
  pieces()[selected].tongue = e.target.checked
  if (e.target.checked) pieces()[selected].glow = false
  paint(selected)
  select(selected)
}
$('glow').onchange = (e) => {
  checkpoint()
  if (e.target.checked) pieces()[selected].tongue = false
  pieces()[selected].glow = e.target.checked
  paint(selected)
  select(selected)
}
$('label').onchange = (e) => {
  checkpoint()
  const target = activeModel || pieces()[selected]
  target.name = e.target.value || target.name
  select(selected, activeModel)
}
async function add(p) {
  let g = await make(p)
  checkpoint()
  pieces().push(Part.normalize(p))
  assembly.add(g)
  paint(pieces().length - 1)
  select(pieces().length - 1)
  if (pieces().length === 1) fit()
}
$('add').onclick = async () => {
  let key = active,
    mesh = +$('meshes').value,
    g = await geo(key, mesh),
    size = dims(g)
      .toArray()
      .map((n) => Math.max(0.001, n))
  await add({
    key,
    mesh,
    name: lib.get(key).name,
    pos: pieces().length ? orbit.target.toArray() : [0, 0, size[2] / 2],
    size,
    rot: [0, 0, 0],
    glow: key === badge,
  })
}
$('dup').onclick = () => {
  let p = structuredClone(pieces()[selected])
  p.id = crypto.randomUUID()
  p.name += ' 副本'
  p.pos[0] += p.size[0] * 1.12
  add(p)
}
$('remove').onclick = () => {
  checkpoint()
  checkedParts.delete(pieces()[selected].id)
  pieces().splice(selected, 1)
  assembly.children[selected].children[0].userData.coat?.dispose()
  assembly.remove(assembly.children[selected])
  trimSoon()
  select(-1)
}
function setTool(t) {
  tool = t
  gizmo.setMode(t)
  all('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t))
}
all('[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)))
$('snap').onclick = (e) => {
  let on = e.target.classList.toggle('on')
  gizmo.setTranslationSnap(on ? 0.25 : null)
  gizmo.setRotationSnap(on ? 15 * rad : null)
  gizmo.setScaleSnap(on ? 0.1 : null)
}
gizmo.addEventListener('dragging-changed', (e) => {
  orbit.enabled = !e.value
  if (e.value) drag = snapshot()
  else if (drag && drag !== snapshot()) {
    checkpoint(drag)
    stats()
  }
})
gizmo.addEventListener('objectChange', () => {
  if (activeModel && gizmo.object === pivot) {
    moveModel()
    return
  }
  let g = gizmo.object,
    p = pieces()[selected]
  if (!g || !p) return
  p.pos = g.position.toArray()
  p.rot = g.rotation
    .toArray()
    .slice(0, 3)
    .map((n) => n / rad)
  if (tool === 'scale' && $('link').checked && drag) {
    let old = pieces(JSON.parse(drag))[selected].size,
      r = g.scale.toArray().map((n, i) => n / old[i]),
      j = 'XYZ'.indexOf(gizmo.axis)
    if (j >= 0) g.scale.fromArray(old.map((x) => x * Math.max(0.001, r[j])))
  }
  g.scale.clampScalar(0.001, 5000)
  p.size = g.scale.toArray()
  sync()
  stats()
})
let down
view.addEventListener('pointerdown', (e) => {
  down = e.button === 0 && !gizmo.axis ? [e.clientX, e.clientY] : null
})
view.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || playing) return
  let r = view.getBoundingClientRect(),
    ray = new T.Raycaster()
  ray.setFromCamera(
    { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: 1 - ((e.clientY - r.top) / r.height) * 2 },
    cam,
  )
  let hit = ray.intersectObjects(
    assembly.children.filter((g) => g.visible),
    true,
  )[0]
  choosePart(assembly.children.indexOf(hit?.object.parent), e)
})
const dialog = document.querySelector('dialog')
function modal(title) {
  $('title').textContent = title
  $('body').replaceChildren()
  if (!dialog.open) dialog.showModal()
  return $('body')
}
$('close').onclick = () => dialog.close()
$('pick').onclick = () => {
  let root = modal('选择要替换的游戏资产'),
    q = el('input'),
    r = el('div')
  q.placeholder = '搜索名字、路径或 ID'
  r.id = 'results'
  root.append(q, r)
  q.oninput = () =>
    results(q.value, '全部', r, async (k) => {
      try {
        await changeTarget(k)
        dialog.close()
      } catch (e) {
        $('title').textContent = e.message
      }
    })
  q.oninput()
  q.focus()
}
$('new').onclick = () => {
  let r = modal('新建空白工程')
  r.append(
    el('p', '将保留当前替换目标。请先保存要保留的修改。'),
    btn('新建', () => {
      dialog.close()
      load({
        ...doc,
        name: '新拼装模型',
        scene: undefined,
        parts: [],
        wreck: null,
        _showWreck: false,
        audio: false,
        seconds: 0,
        color: false,
      })
    }),
  )
}
$('open').onclick = async () => {
  let r = modal('打开工程')
  for (let name of await api('projects')) {
    let b = btn(name, async () => {
      let d = await api('projects/' + encodeURIComponent(name))
      dialog.close()
      load(d)
    })
    b.className = 'item'
    r.append(b)
  }
}
$('save').onclick = async () => {
  let res = await api('save', doc)
  status('工程已保存　projects / ' + res.file)
}
$('export').onclick = async () => {
  if (!['18811', '18812'].includes(location.port)) {
    modal('请重新打开 Launch.cmd').append(el('p', '请先保存工程，再使用新版编辑器。'))
    return
  }
  if (busy) return
  busy = true
  $('export').disabled = true
  status('正在拼合网格、写入补丁并校验…')
  try {
    if (
      doc.parts.some((p) => !p.hidden && p.paintRGB) &&
      !compatible() &&
      !confirm('当前目标缺少兼容顶点色通道。MOD 将丢失分区涂装，仍要继续吗？')
    )
      return
    const write = await destination(doc.name, 'zip')
    status('正在拼合网格、写入补丁并校验…')
    let res = await api('build', doc),
      root = modal('MOD 已导出')
    root.append(
      el(
        'p',
        '已写入 exports 文件夹，' +
          res.count +
          ' 条资源记录通过回读。将 ZIP 导入 Arsenal 即可部署。',
      ),
    )
    let a = el('a', res.file)
    a.href = '/exports/' + encodeURIComponent(res.file)
    a.download = res.file
    root.append(a)
    const zip = await fetch(a.href)
    if (!zip.ok) throw Error('ZIP 读取失败，请从 exports 取用已生成的文件')
    await write(await zip.blob())
    status('导出完成　' + res.file)
  } catch (e) {
    if (e.name === 'AbortError') {
      status('已取消保存')
      return
    }
    modal('导出失败').append(el('p', e.message))
    status('导出失败　' + e.message)
  } finally {
    busy = false
    $('export').disabled = false
  }
}
window.onkeydown = (e) => {
  if (
    document.querySelector('dialog[open]') ||
    document.querySelector('.livePicker:popover-open') ||
    e.target.matches('input:not([type=checkbox]),select,textarea')
  )
    return
  let k = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (k === 'a') {
      e.preventDefault()
      batch('all')
      return
    }
    let id = { d: 'dup', s: 'save', z: e.shiftKey ? 'redo' : 'undo', y: 'redo' }[k]
    if (id) {
      e.preventDefault()
      $(id).click()
    }
    return
  }
  if (k === 'delete') $('remove').click()
  if (k === 'escape') select(-1)
  if (k === 'f') fit()
  if (['w', 'e', 'r'].includes(k)) setTool({ w: 'translate', e: 'rotate', r: 'scale' }[k])
}
library()
await Promise.all([choose(tower), api('projects/Arrowhead.json').then((d) => load(d))])

$('soundSettings').onclick = () => {
  let root = modal('炮艇塔音乐'),
    pick = el('input'),
    label = el('p', doc.trackName || '剑马西行'),
    range = el('input'),
    gain = el('input'),
    track = doc.track || 'song-v2',
    name = label.textContent
  for (let [field, value, min, max] of [
    [range, doc.radius ?? 50, 1, 500],
    [gain, doc.gain ?? -3, -60, 12],
  ]) {
    field.type = 'number'
    field.min = min
    field.max = max
    field.value = value
    field.required = true
    field.step = 'any'
  }
  pick.type = 'file'
  pick.accept = 'audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.opus,.wma,.aiff,.aif,.mp4,video/mp4'
  let apply = btn('应用并启用音乐', () => {
    if (!range.reportValidity() || !gain.reportValidity()) return
    checkpoint()
    Object.assign(doc, {
      radius: +range.value,
      gain: +gain.value,
      track,
      trackName: name,
      audio: true,
      audioBinding: binding.value,
    })
    $('audio').disabled = !!broken() && binding.value === 'intact'
    $('audio').checked = !$('audio').disabled
    $('audio').parentNode.lastChild.textContent =
      binding.value === 'both' ? ' 持续音乐' : broken() ? ' 残骸静音' : ' 塔身音乐'
    dialog.close()
    stats()
    status(name + ' · ' + doc.radius + ' 米 · ' + doc.gain + ' dB　请保存工程并重新导出')
  })
  let reset = btn('恢复剑马西行', () => {
    player.stop()
    track = 'song-v2'
    name = label.textContent = '剑马西行'
    pick.value = ''
  })
  pick.onchange = async () => {
    let f = pick.files[0]
    if (!f) return
    player.stop()
    pick.disabled = apply.disabled = reset.disabled = true
    label.textContent = '正在本机提取音轨并转换…'
    try {
      let r = await fetch('/audio', { method: 'POST', body: f }),
        data = await r.json()
      if (!r.ok) throw Error(data.error)
      track = data.track
      name = f.name
      label.textContent = name + ' · ' + data.seconds + ' 秒'
    } catch (e) {
      label.textContent = e.message + '，保留 ' + name
    } finally {
      pick.disabled = apply.disabled = reset.disabled = false
    }
  }
  const binding = el('select')
  binding.ariaLabel = '音乐绑定'
  binding.add(new Option('完整塔身 · 按曲长播放（v7）', 'intact'))
  binding.add(new Option('持续循环 · 包括残骸（旧版）', 'both'))
  binding.value = doc.audioBinding || 'intact'
  const note = el(
    'small',
    '每次触发只播一遍，按曲长安排下一次。试听模拟摧毁即停。游戏中若停止动作未命中，当前曲目会播完，残骸动画仍在运行时可能再次触发。',
  )
  root.append(el('b', '音乐绑定 · 炮艇塔'), binding, note)
  const player = listen(root, range, gain, () => track, pick, binding)
  binding.onchange = () => {
    note.hidden = binding.value === 'both'
    player.stop()
  }
  binding.onchange()
  root.append(
    el('p', '最大可听距离（米） · 1 至 500'),
    range,
    el('p', '音源增益（dB） · −60 至 +12'),
    gain,
    el('p', '替换音乐 · 音频文件或 MP4，自动匹配响度'),
    pick,
    label,
    reset,
    apply,
  )
}

function listen(root, radius, gain, track, pick, binding) {
  const panel = el('div'),
    title = el('b', '距离试听 · ' + lib.get(doc.target).name + ' / 模型原点'),
    chart = el('canvas'),
    readout = el('output'),
    slider = el('input'),
    row = el('div', '', 'row'),
    speed = el('select')
  panel.style = 'background:#0d1722;padding:12px;border-radius:6px;display:grid;gap:9px'
  chart.width = 960
  chart.height = 184
  chart.style = 'width:100%;height:92px'
  slider.type = 'range'
  slider.min = 0
  slider.step = '.01'
  slider.ariaLabel = '潜兵距离'
  speed.ariaLabel = '移动速度'
  speed.style.width = '92px'
  for (let n of [1, 3, 5, 8, 15, 30]) speed.add(new Option(n + ' m/s', n, false, n === 5))
  let request,
    ctx,
    source,
    volume,
    meter,
    frame,
    dir = 0,
    last = 0,
    seq = 0,
    dist = Math.min(5, +radius.value * 0.1),
    loading = false
  const play = btn('▶ 试听', () => (source || loading ? stop() : start(0))),
    near = btn('走近', () => start(-1)),
    far = btn('远离', () => start(1)),
    hold = btn('停步', () => {
      dir = 0
      draw()
    })
  let dead = !!broken()
  const muted = () => dead && binding.value === 'intact'
  const toggle = btn('', () => {
    dead = !dead
    if (muted()) stop()
    else draw()
  })
  row.append(play, near, far, hold, speed, toggle)
  panel.append(
    title,
    chart,
    slider,
    readout,
    row,
    el(
      'small',
      '到达端点自动折返。曲线为近似值，电平为试听信号 RMS，未计入游戏混音、遮挡和设备音量。',
    ),
  )
  root.append(panel)
  const R = () => Math.max(1, Math.min(500, +radius.value || 1))
  // Interpolate the native half-sine and logarithmic segments in amplitude.
  function amp(x) {
    if (x <= 0.05) return 1
    if (x >= 1) return 0
    if (x < 0.2) return 1 - 0.498812765 * Math.sin((((x - 0.05) / 0.15) * Math.PI) / 2)
    return 0.501187235 * (1 - (x - 0.2) / 0.8) ** 3
  }
  let samples = new Float32Array(2048)
  function draw() {
    toggle.textContent = dead ? '模拟重建' : '模拟摧毁'
    title.textContent = '距离试听 · 炮艇塔 / ' + (dead ? '残骸' : '完整塔身')
    play.disabled = near.disabled = far.disabled = hold.disabled = muted()
    const r = R(),
      max = r * 1.2
    dist = Math.min(max, Math.max(0, dist))
    slider.max = max
    slider.value = dist
    let a = muted() ? 0 : amp(dist / r),
      db = a ? 20 * Math.log10(a) : -Infinity,
      rms = 0
    if (volume) {
      volume.gain.setTargetAtTime(
        a * 10 ** (Math.min(12, Math.max(-60, +gain.value)) / 20),
        ctx.currentTime,
        0.012,
      )
      meter.getFloatTimeDomainData(samples)
      for (let x of samples) rms += x * x
      rms = Math.sqrt(rms / samples.length)
    }
    readout.textContent =
      dist.toFixed(1) +
      ' m　' +
      (a ? '衰减 ' + db.toFixed(1) + ' dB' : muted() ? '残骸 · 静音' : '范围外 · 静音') +
      '　电平 ' +
      (rms > 0.00001 ? (20 * Math.log10(rms)).toFixed(1) : '−∞') +
      ' dBFS'
    near.classList.toggle('on', dir < 0)
    far.classList.toggle('on', dir > 0)
    let c = chart.getContext('2d')
    c.save()
    c.clearRect(0, 0, 960, 184)
    c.scale(2, 2)
    c.fillStyle = '#1d3044'
    c.fillRect(12, 9, 380, 60)
    c.fillStyle = '#94a6b9'
    c.font = '12px sans-serif'
    c.fillText('0 m', 12, 87)
    c.fillText(r + ' m', 377, 87)
    c.fillText('范围外', 422, 38)
    c.strokeStyle = '#71daff'
    c.lineWidth = 2
    c.beginPath()
    for (let i = 0; i <= 456; i++) c.lineTo(i + 12, 69 - 58 * amp(i / 380))
    c.stroke()
    let x = 12 + (456 * dist) / max
    c.strokeStyle = c.fillStyle = '#ffda54'
    c.beginPath()
    c.moveTo(x, 6)
    c.lineTo(x, 72)
    c.stroke()
    c.beginPath()
    c.arc(x, 69 - 58 * a, 5, 0, 7)
    c.fill()
    c.restore()
  }
  function tick(now) {
    dist += dir * +speed.value * Math.min(0.1, (now - last) / 1000)
    last = now
    if ((dist <= 0 && dir < 0) || (dist >= R() * 1.2 && dir > 0)) dir = -dir
    draw()
    frame = requestAnimationFrame(tick)
  }
  function stop() {
    seq++
    loading = false
    request?.abort()
    request = null
    cancelAnimationFrame(frame)
    if (source) {
      source.onended = null
      source.stop()
      source.disconnect()
    }
    ctx?.close()
    ctx = source = volume = meter = null
    dir = 0
    play.textContent = '▶ 试听'
    draw()
  }
  async function start(direction) {
    if (pick.disabled || muted()) return
    dir = direction
    if (source || loading) return
    if (dir < 0 && dist < 1) dist = R() * 1.1
    loading = true
    let token = ++seq
    play.textContent = '加载中…'
    try {
      let ac = (ctx = new AudioContext())
      await ac.resume()
      if (seq !== token) return
      request = new AbortController()
      let res = await fetch('/listen?k=' + encodeURIComponent(track()), { signal: request.signal })
      if (!res.ok) throw Error('音轨读取失败')
      let bytes = await res.arrayBuffer()
      if (seq !== token) return
      let buffer = await ac.decodeAudioData(bytes)
      if (seq !== token) return
      source = ac.createBufferSource()
      source.buffer = buffer
      source.loop = true
      source.onended = () => {
        if (seq === token) stop()
      }
      volume = ac.createGain()
      volume.gain.value = 0
      meter = ac.createAnalyser()
      source.connect(volume).connect(meter).connect(ac.destination)
      play.textContent = '■ 停止'
      loading = false
      source.start()
      last = performance.now()
      tick(last)
    } catch (e) {
      if (seq === token) {
        stop()
        readout.textContent = e.message
      }
    }
  }
  dialog.addEventListener('close', stop, { once: true })
  slider.oninput = () => {
    dir = 0
    dist = +slider.value
    draw()
  }
  radius.oninput = gain.oninput = draw
  draw()
  return { stop }
}

const solids = [
  ['box', '长方体', '▰', [3, 2, 2]],
  ['cylinder', '圆柱', '◉', [2, 2, 3]],
  ['sphere', '球体', '●', [2, 2, 2]],
  ['ring', '圆环', '◎', [3, 3, 0.45]],
  ['cone', '圆锥', '▲', [2, 2, 3]],
  ['pyramid', '四棱锥', '◭', [3, 3, 3]],
  ['tip', '箭镞', '▶', [3, 0.6, 3]],
  ['arrow', '箭头', '➜', [6, 0.6, 3]],
]
let tintDrag = null
function tintPart(color, live = false) {
  const p = pieces()[selected]
  if (!p) return
  if (p.paintRGB || (p.tint || null) !== color) {
    if (!live || tintDrag !== p) checkpoint()
    delete p.paintRGB
    if (color) p.tint = color
    else delete p.tint
    paint(selected)
    $('untint').disabled = !color
    $('undo').disabled = !history.length
    $('redo').disabled = !redo.length
  }
  tintDrag = live ? p : null
  if (!live) sync()
}
$('tint').oninput = (e) => tintPart(e.target.value, true)
$('tint').onchange = (e) => tintPart(e.target.value)
$('untint').onclick = () => tintPart(null)

// Use pointer capture so the material and hex field keep tracking outside the pad.
function livePicker(input) {
  input.onclick = (e) => {
    e.preventDefault()
    const panel = el('div', '', 'livePicker'),
      pad = el('div', '', 'svPad'),
      dot = el('i'),
      hue = el('input'),
      hex = el('input'),
      line = el('div', '', 'row')
    hue.type = 'range'
    hue.min = 0
    hue.max = 360
    hue.ariaLabel = '色相'
    hex.maxLength = 7
    hex.ariaLabel = '颜色 HEX'
    pad.append(dot)
    line.append(
      hex,
      btn('完成', () => panel.hidePopover()),
    )
    panel.popover = 'auto'
    panel.append(pad, hue, line)
    ;(dialog.open ? dialog : document.body).append(panel)
    panel.showPopover()
    const r = input.getBoundingClientRect()
    panel.style.left =
      Math.max(4, Math.min(innerWidth - panel.offsetWidth - 6, r.right - panel.offsetWidth)) + 'px'
    panel.style.top =
      Math.max(4, Math.min(innerHeight - panel.offsetHeight - 6, r.top - panel.offsetHeight - 6)) +
      'px'
    let s, v
    function draw() {
      pad.style.backgroundColor = 'hsl(' + hue.value + ' 100% 50%)'
      dot.style.left = s * 100 + '%'
      dot.style.top = (1 - v) * 100 + '%'
      hex.value = input.value
      hex.style.borderLeft = '16px solid ' + input.value
    }
    function read() {
      let [r, g, b] = input.value
        .slice(1)
        .match(/../g)
        .map((x) => parseInt(x, 16) / 255)
      v = Math.max(r, g, b)
      let d = v - Math.min(r, g, b)
      s = v ? d / v : 0
      hue.value = d
        ? ((v === r ? (g - b) / d : v === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360
        : 0
      draw()
    }
    function update() {
      const channel = (n) => {
        const k = (n + hue.value / 60) % 6
        return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))))
          .toString(16)
          .padStart(2, '0')
      }
      input.value = '#' + [5, 3, 1].map(channel).join('')
      input.dispatchEvent(new Event('input'))
      draw()
    }
    const clamp = (x) => Math.max(0, Math.min(1, x))
    function move(e) {
      const b = pad.getBoundingClientRect()
      s = clamp((e.clientX - b.left) / b.width)
      v = 1 - clamp((e.clientY - b.top) / b.height)
      update()
    }
    pad.onpointerdown = (e) => {
      pad.setPointerCapture(e.pointerId)
      move(e)
    }
    pad.onpointermove = (e) => {
      if (pad.hasPointerCapture(e.pointerId)) move(e)
    }
    pad.onlostpointercapture = () => {
      tintDrag = null
    }
    hue.oninput = () => {
      if (s === 0) s = 1
      if (v === 0) v = 1
      update()
    }
    hue.onchange = () => {
      tintDrag = null
    }
    hex.oninput = () => {
      if (/^#?[a-f0-9]{6}$/i.test(hex.value)) {
        input.value = '#' + hex.value.slice(-6)
        input.dispatchEvent(new Event('input'))
        read()
      }
    }
    panel.ontoggle = (ev) => {
      if (ev.newState === 'closed') {
        tintDrag = null
        panel.remove()
      }
    }
    read()
  }
}
livePicker($('tint'))

$('solid').onclick = () => {
  const root = modal('添加几何体'),
    grid = el('div', '', 'shapeGrid'),
    row = el('div', '', 'row')
  const color = el('input')
  color.type = 'color'
  color.value = '#67d9ed'
  color.ariaLabel = '几何体颜色'
  livePicker(color)
  const sizes = ['X', 'Y', 'Z'].map((axis) => {
    const field = el('input')
    field.type = 'number'
    field.step = 'any'
    field.min = 0.001
    field.max = 5000
    field.required = true
    field.ariaLabel = '尺寸 ' + axis
    row.append(el('b', axis), field)
    return field
  })
  let shape
  const pick = (i) => {
    shape = solids[i]
    Array.from(grid.children).forEach((node, j) => node.classList.toggle('on', i === j))
    sizes.forEach((f, j) => (f.value = shape[3][j]))
  }
  solids.forEach(([key, name, icon], i) => {
    const b = btn('', () => pick(i))
    b.append(el('strong', icon), el('span', name))
    grid.append(b)
  })
  const swatches = el('div', '', 'row')
  swatches.append(el('b', '颜色'), color)
  for (const hex of [
    '#e7edf2',
    '#364155',
    '#f55352',
    '#ffa833',
    '#ffdf54',
    '#5ada9d',
    '#67d9ed',
    '#8961ee',
  ]) {
    const b = btn('', () => (color.value = hex))
    b.style.background = hex
    b.title = hex
    b.className = 'swatch'
    swatches.append(b)
  }
  const confirm = btn('添加到场景', async () => {
    if (!sizes.every((f) => f.reportValidity())) return
    const size = sizes.map((f) => Number(f.value))
    const box = bounds(),
      pos = box.getCenter(new T.Vector3()).toArray()
    if (pieces().some((p) => !p.hidden))
      pos[0] = box.max.x + size[0] / 2 + Math.max(0.15, size[0] * 0.05)
    else pos.splice(0, 3, 0, 0, size[2] / 2)
    confirm.disabled = true
    try {
      await add({
        key: 'shape-' + shape[0],
        mesh: 0,
        name: shape[1],
        tint: color.value,
        size,
        pos,
        rot: [0, 0, 0],
      })
      dialog.close()
      fit()
      status('已添加 ' + shape[1] + ' · W 移动，E 旋转，R 拉伸')
    } catch (e) {
      const note = el(
        'p',
        '添加失败 · ' + e.message + '。请保存工程并关闭旧服务，重新运行 Launch.cmd。',
      )
      root.append(note)
      note.scrollIntoView()
    } finally {
      confirm.disabled = false
    }
  })
  confirm.className = 'primary'
  root.append(
    grid,
    el('b', '局部尺寸（米）'),
    row,
    swatches,
    el('small', '箭头朝 +X，厚度沿 Y。导出颜色需要目标网格支持 RGBA 顶点色，显色取决于游戏材质。'),
    confirm,
  )
  pick(0)
}

$('exchange').onclick = () => {
  const root = modal('模型文件'),
    input = el('input')
  input.type = 'file'
  input.accept = '.glb,.obj,.blend'
  input.hidden = true
  const insert = async (p) => {
    const box = bounds()
    p.pos = pieces().some((o) => !o.hidden)
      ? [box.max.x + p.size[0] / 2 + 0.2, ...box.getCenter(new T.Vector3()).toArray().slice(1)]
      : [0, 0, p.size[2] / 2]
    await add(p)
    fit()
  }
  input.onchange = async () => {
    if (!input.files.length) return
    try {
      await previewFile(input.files[0], { modal, dialog, el, btn, insert, status, light })
    } catch (e) {
      modal('导入失败').append(el('p', e.message))
      status('导入失败')
    }
  }
  const save = async (animated) => {
    try {
      if (
        doc.parts.some((p) => !p.hidden && p.paintRGB) &&
        !compatible() &&
        !confirm('当前目标缺少兼容顶点色通道。MOD 将丢失分区涂装，仍要继续吗？')
      )
        return
      const write = await destination(doc.name + (animated ? '-动画' : '-姿势'), 'glb')
      status('正在生成 GLB…')
      await write(await output(assembly, pieces(), animated))
      dialog.close()
      status('已导出 GLB')
    } catch (e) {
      if (e.name === 'AbortError') status('已取消保存')
      else {
        root.append(el('p', e.message))
        status('模型导出失败')
      }
    }
  }
  const imp = btn('选择文件导入', () => input.click())
  imp.className = 'primary'
  root.append(
    input,
    imp,
    el(
      'p',
      'GLB 支持骨骼、形态键与关键帧。OBJ 读取静态网格。.blend 需本机 Blender，请先打包外部资源。',
    ),
    btn('另存当前姿势 GLB', () => save(false)),
    el('p', '导出当前视图中可见的零件和预览材质。游戏 MOD 使用选定的静态姿势。'),
  )
  if (pieces().some((p) => p.animated && !p.hidden))
    root.append(
      btn('另存含动画 GLB', () => save(true)),
      el('p', '保留导入模型的动画片段，其他零件保持静态。'),
    )
}

import { workshop } from './workshop.js'
function openWorkshop(index) {
  stop()
  const base = pieces()[index]
  workshop({
    dialog,
    modal,
    base,
    api,
    light,
    commit: async (entry) => {
      const next = structuredClone(doc),
        items = pieces(next)
      if (base) items[index] = entry
      else items.push(entry)
      checkpoint()
      await load(next, false)
      select(base ? index : items.length - 1)
      fit()
      status('建模完成 · ' + entry.name)
    },
  })
}
$('cad').onclick = () => openWorkshop(-1)
$('editPart').onclick = () => openWorkshop(selected)

import { studio, coat } from './livery.js'
function compatible() {
  return targetInfo?.groups.find((g) => g.id === doc.group)?.vertexColor
}
$('studio').onclick = () => {
  const p = pieces()[selected]
  if (!p) return
  stop()
  studio({
    part: p,
    geometry: assembly.children[selected].children[0].geometry,
    dialog,
    modal,
    api,
    light,
    pal: doc.swatches || [],
    supported: broken() || compatible(),
    save: (rgb, pal) => {
      checkpoint()
      p.paintRGB = rgb
      delete p.tint
      doc.swatches = pal
      paint(selected)
      sync()
      stats()
      status('分区涂装已应用 · 请保存工程')
    },
  }).catch((e) => status(e.message))
}

import { inspectOriginal } from './original.js'
$('nativeAsset').onclick = () => {
  if (!sample || !active) return
  inspectOriginal({
    part: { key: active, mesh: +$('meshes').value, name: $('assetName').textContent },
    geometry: sample.geometry,
    modal,
    dialog,
    api,
    light,
  })
}
$('nativePart').onclick = () => {
  const part = pieces()[selected]
  if (!part) return
  inspectOriginal({
    part,
    geometry: assembly.children[selected].children[0].geometry,
    modal,
    dialog,
    api,
    light,
  })
}

import { patternDialog, copies } from './pattern.js'

// A preview is a triangle soup in world space. No Boolean or welding is
// performed when making independent copies, including open game meshes.
function previewGeometry(groups) {
  const positions = [],
    indices = []
  let start = 0
  for (const group of groups) {
    const mesh = group.children[0],
      g = mesh.geometry
    const v = new T.Vector3()
    for (let i = 0; i < g.attributes.position.count; i++) {
      v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(mesh.matrixWorld)
      positions.push(v.x, v.y, v.z)
    }
    const reverse = mesh.matrixWorld.determinant() < 0
    for (let i = 0; i < g.index.count; i += 3) {
      indices.push(
        start + g.index.getX(i),
        start + g.index.getX(i + (reverse ? 2 : 1)),
        start + g.index.getX(i + (reverse ? 1 : 2)),
      )
    }
    start += g.attributes.position.count
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return geometry
}

$('partPattern').onclick = () => {
  stop()
  const model = activeModel
  const members = model ? model.members(pieces()) : [pieces()[selected]]
  const ids = new Set(members.map((p) => p.id))
  const visible = members.filter((p) => !p.hidden)
  if (!visible.length) return
  const part = visible[0]
  const name = model?.name || part.name
  assembly.updateMatrixWorld(true)
  const groups = assembly.children.filter((g, i) => g.visible && ids.has(pieces()[i].id))
  const seed = previewGeometry(groups)
  const context = assembly.children
    .filter((g, i) => g.visible && !ids.has(pieces()[i].id))
    .map((g) => previewGeometry([g]))
  patternDialog({
    seed,
    context,
    part,
    light,
    memberCount: model ? members.length : 0,
    compute: async (pattern) =>
      (await api('model', { op: 'partPattern', parts: visible, pattern }))[0],
    apply: async (pattern, row) => {
      const next = structuredClone(doc),
        items = pieces(next)
      const graph = new AssemblyScene(next, broken(next))
      let resultId = part.id
      let resultModel
      if (pattern.action === 'copy') {
        if (!model) items.push(...copies(part, pattern))
        else {
          // Each instance gets fresh model ids. Multi-selection retains distinct
          // source groups, even when some of their members were not selected.
          const remap = new Map()
          const names = new Set(graph.models.map((m) => m.name))
          for (const original of members) {
            const parent = layout.models.find((m) => m.id === original.modelId)
            copies(original, pattern).forEach((copy, i) => {
              const key = (parent?.id || 'loose') + ':' + i
              if (!remap.has(key)) {
                const prefix = (parent?.name || '选中零件') + ' · '
                let number = i + 2
                while (names.has(prefix + number)) number++
                const clone = new AssemblyModel(prefix + number)
                names.add(clone.name)
                graph.models.push(clone)
                remap.set(key, clone)
                resultModel ??= clone.id
              }
              copy.modelId = remap.get(key).id
              copy.name = original.name
              items.push(copy)
            })
          }
        }
      } else {
        const res = await fetch('/external', {
          method: 'POST',
          body: new Blob([new Uint32Array([row.raw.byteLength]), row.raw]),
        })
        const item = await res.json()
        if (!res.ok) throw Error(item.error)
        const originals = visible
        const originalModels = layout.models.filter((m) => visible.some((p) => p.modelId === m.id))
        const merged = {
          kind: 'part',
          id: part.id,
          modelId: part.modelId,
          key: item.key,
          mesh: 0,
          name: name + ' · 阵列',
          size: row.size,
          pos: row.pos,
          rot: [0, 0, 0],
          tint: part.tint,
          glow: part.glow,
          tongue: part.tongue,
          originals,
          pattern,
        }
        if (model) {
          merged.originalModels = originalModels
          if (model instanceof PartSelection) delete merged.modelId
        }
        for (let i = items.length - 1; i >= 0; i--) {
          if (items[i].id === part.id) items[i] = merged
          else if (!items[i].hidden && ids.has(items[i].id)) items.splice(i, 1)
        }
        graph.prune()
      }
      checkpoint()
      await load(next, false)
      if (resultModel)
        select(
          -1,
          layout.models.find((m) => m.id === resultModel),
        )
      else select(pieces().findIndex((p) => p.id === resultId))
      fit()
    },
  })
}
