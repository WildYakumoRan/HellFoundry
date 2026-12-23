import { original } from './original.js'
import * as T from 'three'
import { OrbitControls } from './three/OrbitControls.js'
const decode = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0))
function encode(a) {
  let s = ''
  for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192))
  return btoa(s)
}
export function coat(g, s) {
  const rgb = decode(s)
  if (rgb.length !== 3 * g.attributes.position.count) throw Error('涂装与网格顶点数量不符')
  const c = new T.Color(),
    a = new Float32Array(rgb.length)
  for (let i = 0; i < a.length; i += 3)
    c.setRGB(rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255, T.SRGBColorSpace).toArray(a, i)
  g.setAttribute('color', new T.BufferAttribute(a, 3))
}
// Chang et al. 16^3 RGB bins, mean Lab, distance-suppressed seeds, weighted Lloyd iterations.
function palette(img, k) {
  const canvas = document.createElement('canvas'),
    scale = Math.min(1, 768 / Math.max(img.width, img.height))
  canvas.width = Math.max(1, img.width * scale)
  canvas.height = Math.max(1, img.height * scale)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const a = ctx.getImageData(0, 0, canvas.width, canvas.height).data,
    bins = new Map(),
    c = new T.Color()
  const f = (x) => (x > 216 / 24389 ? Math.cbrt(x) : (x * 841) / 108 + 4 / 29)
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 32) continue
    const id = (a[i] >> 4) * 256 + (a[i + 1] >> 4) * 16 + (a[i + 2] >> 4)
    if (!bins.has(id)) bins.set(id, { w: 0, v: [0, 0, 0] })
    const h = bins.get(id),
      { r, g, b } = c.setRGB(a[i] / 255, a[i + 1] / 255, a[i + 2] / 255, T.SRGBColorSpace)
    const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047),
      y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b),
      z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883)
    h.w++
    h.v[0] += 116 * y - 16
    h.v[1] += 500 * (x - y)
    h.v[2] += 200 * (y - z)
  }
  const binsList = [...bins.values()],
    centers = [],
    dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  if (!bins.size) throw Error('图片没有可见颜色')
  for (const h of binsList) {
    h.v = h.v.map((x) => x / h.w)
    h.score = h.w
  }
  for (let j = 0; j < Math.min(k, bins.size); j++) {
    let best = binsList.reduce((a, b) => (a.score > b.score ? a : b))
    centers.push({ v: best.v })
    for (const h of binsList) h.score *= 1 - Math.exp(-dist(h.v, best.v) / 1280)
  }
  for (let t = 0; t < 25; t++) {
    for (const p of centers) {
      p.w = 0
      p.sum = [0, 0, 0]
    }
    let changed = false
    for (const h of binsList) {
      let nearest = centers[0],
        d = Infinity
      for (const p of centers) {
        const x = dist(h.v, p.v)
        if (x < d) {
          d = x
          nearest = p
        }
      }
      if (h.p !== nearest) changed = true
      h.p = nearest
      nearest.w += h.w
      for (let j = 0; j < 3; j++) nearest.sum[j] += h.w * h.v[j]
    }
    for (const p of centers) if (p.w) p.v = p.sum.map((x) => x / p.w)
    if (!changed) break
  }
  const inv = (x) => (x > 6 / 29 ? x ** 3 : ((x - 4 / 29) * 108) / 841),
    total = binsList.reduce((n, h) => n + h.w, 0)
  return centers
    .filter((p) => p.w)
    .sort((a, b) => b.w - a.w)
    .map((p) => {
      const [l, a, b] = p.v,
        y = (l + 16) / 116,
        X = 0.95047 * inv(y + a / 500),
        Y = inv(y),
        Z = 1.08883 * inv(y - b / 200)
      c.setRGB(
        3.24045 * X - 1.53714 * Y - 0.49853 * Z,
        -0.96927 * X + 1.87601 * Y + 0.04156 * Z,
        0.05564 * X - 0.20403 * Y + 1.05723 * Z,
      )
      return ['#' + c.getHexString(), +((100 * p.w) / total).toFixed(1)]
    })
}
export async function studio({ part, geometry, dialog, modal, api, light, save, pal, supported }) {
  const root = modal('涂装 · ' + part.name)
  dialog.classList.add('studio')
  root.innerHTML = `<div class="paintGrid"><div>
 <b>01　印象图取色</b><input type="file" id="refPic" accept="image/*">
 <div class="row">色数<select id="count"><option>3</option><option selected>5</option><option>7</option><option>9</option></select><button id="suggest">按部位试涂</button></div>
 <div id="swatches"></div>
 <div class="row"><button id="slot" title="点击切换色卡写入目标">填入主色</button><input type="color" id="mainC" value="#e2edf8"><input type="color" id="subC" value="#2465cf"></div>
 <small>点击色卡取色，点击左侧按钮切换主色或从色。</small></div>
 <div><div class="origBar"></div><canvas id="surface"></canvas><div id="hint"></div><small>拖动旋转，滚轮缩放。单击选部位，Shift 拖动加选，Alt 拖动擦除选区。黄色为选区提示。</small></div>
 <div><b>02　选择涂装区域</b>
 <select id="region"><option value="-1">整个零件</option><option value="-2">手动选区</option></select>
 <div class="row"><button id="empty">清空选区</button><label><input id="mark" type="checkbox" checked>显示选区</label></div>
 <div class="row">笔刷<input type="range" id="radius" min="1" max="25" value="6"></div>
 <b>03　分色预设</b>
 <div class="row"><select id="pattern"><option>纯色</option><option>镶边</option><option>贯穿</option><option>环形</option></select><select id="along"><option>Z</option><option>X</option><option>Y</option></select></div>
 <canvas id="design" width="320" height="144"></canvas>
 <small>贯穿时在矩形内拖出从色带，沿选区横截面映射。环形沿所选轴重复。</small>
 <div class="row">宽度<input id="widthC" type="range" min="1" max="90" value="24"></div>
 <div class="row">位置<input id="phase" type="range" min="0" max="100" value="50"></div>
 <div class="row">环数<input id="rings" type="range" min="1" max="10" value="2"></div>
 <div class="row"><button id="stamp">固定此层</button><button id="prev">撤销层</button></div>
 <button class="primary" id="applyPaint">应用到零件</button></div></div><p id="paintNote"></p>`
  const $ = (id) => root.querySelector('#' + id),
    val = (id) => $(id).value
  $('paintNote').textContent = supported
    ? '当前目标可写顶点色，游戏表现取决于材质。'
    : '当前目标缺少兼容顶点色通道，涂装可保存到工程和当前姿势 GLB。'
  const g = geometry.clone(),
    n = g.attributes.position.count,
    P = g.attributes.position.array,
    I = g.index.array
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(40, 1, 0.01, 100),
    canvas = $('surface'),
    renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setSize(820, 820, false)
  renderer.setClearColor(0x0e151f)
  light(scene)
  const mesh = new T.Mesh(
    g,
    new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide, roughness: 0.73 }),
  )
  g.center()
  const size = g.boundingBox.getSize(new T.Vector3())
  mesh.scale.set(
    ...part.size.map((s, i) => s / Math.max(1e-6, size.getComponent(i)) / Math.max(...part.size)),
  )
  scene.add(mesh)
  camera.up.set(0, 0, 1)
  camera.position.set(0.9, -1.65, 1)
  const orbit = new OrbitControls(camera, canvas),
    render = () => renderer.render(scene, camera)
  orbit.update()
  orbit.addEventListener('change', render)
  let closed = false,
    pending = false,
    secondary = false,
    ids = new Uint16Array(n),
    labels = [],
    drag,
    mask = new Uint8Array(n).fill(1),
    undo = [],
    map,
    adj
  const rgb = (x) =>
      x
        .slice(1)
        .match(/../g)
        .map((v) => parseInt(v, 16)),
    initial = rgb(part.tint || '#b2bdc7')
  let base = part.paintRGB
      ? decode(part.paintRGB)
      : Uint8Array.from({ length: n * 3 }, (_, i) => initial[i % 3]),
    out = base.slice()
  const attr = new T.BufferAttribute(new Float32Array(n * 3), 3)
  g.setAttribute('color', attr)
  const bar = root.querySelector('.origBar')
  const orig = /^[0-9a-f]{16}$/.test(part.key)
    ? original({
        part,
        mesh,
        scene,
        api,
        render,
        bar,
        onSample: (hex) => {
          $(secondary ? 'subC' : 'mainC').value = hex
          preview()
        },
      })
    : null
  if (!orig) bar.hidden = true
  function show() {
    orig?.hide()
    const c = new T.Color(),
      mark = $('mark').checked && val('region') !== '-1'
    let count = 0
    for (let i = 0; i < n; i++) {
      const j = i * 3
      c.setRGB(out[j] / 255, out[j + 1] / 255, out[j + 2] / 255, T.SRGBColorSpace)
      if (mask[i]) {
        count++
        if (mark) {
          c.r += 0.32
          c.g += 0.2
        }
      }
      c.toArray(attr.array, j)
    }
    attr.needsUpdate = true
    render()
    $('hint').textContent =
      count.toLocaleString() +
      ' / ' +
      n.toLocaleString() +
      ' 顶点 · ' +
      (pending ? '预览中，切换选区自动固定' : '已固定')
  }
  function saveLayer() {
    if (!pending) return
    undo.push(base)
    if (undo.length > 20) undo.shift()
    base = out.slice()
    pending = false
  }
  function choose(id) {
    saveLayer()
    $('region').value = id
    for (let i = 0; i < n; i++) mask[i] = +(id === -1 || ids[i] === id)
    map = null
    show()
  }
  function coords() {
    const axis = 'XYZ'.indexOf(val('along')),
      side = (axis + 1) % 3,
      third = (axis + 2) % 3
    let lo = Infinity,
      hi = -Infinity
    const min = new Float32Array(64).fill(Infinity),
      max = new Float32Array(64).fill(-Infinity)
    const U = new Float32Array(n),
      V = new Float32Array(n),
      edge = new Float32Array(n).fill(999)
    for (let i = 0; i < n; i++)
      if (mask[i]) {
        const t = P[i * 3 + axis]
        lo = Math.min(lo, t)
        hi = Math.max(hi, t)
      }
    for (let i = 0; i < n; i++)
      if (mask[i]) {
        V[i] = (P[3 * i + axis] - lo) / (hi - lo || 1)
        const j = Math.min(63, Math.floor(V[i] * 64)),
          x = P[i * 3 + side]
        for (let k = Math.max(0, j - 1); k <= Math.min(63, j + 1); k++) {
          min[k] = Math.min(min[k], x)
          max[k] = Math.max(max[k], x)
        }
      }
    for (let i = 0; i < n; i++)
      if (mask[i]) {
        const j = Math.min(63, Math.floor(V[i] * 64))
        U[i] = max[j] > min[j] ? (P[i * 3 + side] - min[j]) / (max[j] - min[j]) : 0.5
      }
    // Flood from selection and open borders along triangle edges.
    if (!adj) {
      adj = Array.from({ length: n }, () => [])
      for (let i = 0; i < I.length; i += 3)
        for (let j = 0; j < 3; j++) {
          let a = I[i + j],
            b = I[i + ((j + 1) % 3)]
          adj[a].push(b)
          adj[b].push(a)
        }
    }
    let queue = [],
      depth = 0
    for (let i = 0; i < n; i++)
      if (mask[i] && (adj[i].some((j) => !mask[j]) || new Set(adj[i]).size * 2 !== adj[i].length)) {
        edge[i] = 0
        queue.push(i)
      }
    for (let k = 0; k < queue.length; k++) {
      const i = queue[k]
      for (const j of adj[i])
        if (mask[j] && edge[j] === 999) {
          edge[j] = edge[i] + 1
          depth = Math.max(depth, edge[j])
          queue.push(j)
        }
    }
    for (let i = 0; i < n; i++)
      edge[i] =
        edge[i] === 999 ? Math.min(U[i], 1 - U[i], V[i], 1 - V[i]) * 2 : edge[i] / (depth || 1)
    return { U, V, edge }
  }
  let line = [0.25, 0.15, 0.75, 0.85],
    start
  const paper = $('design'),
    ctx = paper.getContext('2d')
  function preview(draw = true) {
    const mode = val('pattern'),
      w = +val('widthC') / 100,
      p = +val('phase') / 100,
      r = +val('rings')
    const [x, y, a, b] = line,
      dx = a - x,
      dy = b - y
    function alt(u, v, e) {
      if (mode === '镶边') return e <= w
      if (mode === '环形') return Math.abs(((v * r + 1.5 - p) % 1) - 0.5) < w / 2
      if (mode === '贯穿')
        return Math.abs((u - x) * dy - (v - y) * dx) / Math.max(0.001, Math.hypot(dx, dy)) < w / 2
      return false
    }
    ctx.fillStyle = val('mainC')
    ctx.fillRect(0, 0, 320, 144)
    ctx.fillStyle = val('subC')
    for (let j = 0; j < 144; j += 2)
      for (let i = 0; i < 320; i += 2) {
        const u = i / 320,
          v = 1 - j / 144
        if (alt(u, v, 2 * Math.min(u, 1 - u, v, 1 - v))) ctx.fillRect(i, j, 2, 2)
      }
    if (!draw) return
    const main = rgb(val('mainC')),
      sub = rgb(val('subC'))
    if (!map) map = coords()
    for (let i = 0; i < n; i++)
      if (mask[i]) out.set(alt(map.U[i], map.V[i], map.edge[i]) ? sub : main, 3 * i)
    pending = true
    show()
  }
  function xy(e) {
    const rect = paper.getBoundingClientRect()
    return [(e.clientX - rect.left) / rect.width, 1 - (e.clientY - rect.top) / rect.height]
  }
  paper.onpointerdown = (e) => {
    start = xy(e)
    paper.setPointerCapture(e.pointerId)
    $('pattern').value = '贯穿'
  }
  paper.onpointermove = (e) => {
    if (start) {
      line = [...start, ...xy(e)]
      preview()
    }
  }
  paper.onlostpointercapture = () => (start = null)
  for (const id of ['widthC', 'phase', 'rings', 'mainC', 'subC', 'pattern', 'along'])
    $(id).oninput = () => {
      if (id === 'along') map = null
      preview()
    }
  $('region').onchange = () => choose(+val('region'))
  $('empty').onclick = () => choose(-2)
  $('mark').onchange = show
  $('stamp').onclick = () => {
    if (!pending) preview()
    saveLayer()
    show()
  }
  $('prev').onclick = () => {
    if (!pending && undo.length) base = undo.pop()
    pending = false
    out = base.slice()
    show()
  }
  const ray = new T.Raycaster(),
    point = new T.Vector3()
  function pick(e, brush) {
    const rect = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      camera,
    )
    const hit = ray.intersectObject(mesh)[0]
    if (!hit) return
    if (!brush) {
      if (labels.length) choose(ids[hit.face.a])
      return
    }
    if (val('region') === '-1' && brush > 0) mask.fill(0)
    $('region').value = -2
    const radius = (+val('radius') / 100) ** 2
    for (let i = 0; i < n; i++)
      if (
        point
          .fromBufferAttribute(g.attributes.position, i)
          .multiply(mesh.scale)
          .distanceToSquared(hit.point) <= radius
      )
        mask[i] = +(brush > 0)
    map = null
    show()
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      drag = [e.clientX, e.clientY, e.altKey ? -1 : e.shiftKey ? 1 : 0]
      if (drag[2]) {
        e.stopImmediatePropagation()
        canvas.setPointerCapture(e.pointerId)
        saveLayer()
        pick(e, drag[2])
      }
    },
    true,
  )
  canvas.onpointermove = (e) => {
    if (drag?.[2]) pick(e, drag[2])
  }
  canvas.onpointerup = (e) => {
    if (drag && !drag[2] && Math.hypot(e.clientX - drag[0], e.clientY - drag[1]) < 4) pick(e, 0)
    drag = null
  }
  canvas.onpointercancel = () => (drag = null)
  $('slot').onclick = () => {
    secondary = !secondary
    $('slot').textContent = secondary ? '填入从色' : '填入主色'
  }
  function chips() {
    $('swatches').replaceChildren()
    for (const [hex, percent] of pal) {
      const b = document.createElement('button')
      b.textContent = hex + '  ' + percent + '%'
      b.style.borderLeft = '32px solid ' + hex
      b.onclick = () => {
        $(secondary ? 'subC' : 'mainC').value = hex
        preview()
      }
      $('swatches').append(b)
    }
    $('suggest').disabled = !pal.length
  }
  $('refPic').onchange = $('count').onchange = async () => {
    const file = $('refPic').files[0]
    if (!file) return
    try {
      const img = await createImageBitmap(file)
      try {
        pal = palette(img, +val('count'))
      } finally {
        img.close()
      }
      if (!closed) chips()
    } catch (e) {
      if (!closed) $('hint').textContent = e.message
    }
  }
  $('suggest').onclick = () => {
    saveLayer()
    const cols = pal.map(([x]) => rgb(x))
    for (let i = 0; i < n; i++) if (mask[i]) out.set(cols[ids[i] % cols.length], 3 * i)
    pending = true
    show()
  }
  $('applyPaint').onclick = () => {
    save(encode(out), pal)
    dialog.close()
  }
  dialog.addEventListener(
    'close',
    () => {
      closed = true
      orig?.dispose()
      orbit.dispose()
      mesh.material.dispose()
      g.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      dialog.classList.remove('studio')
    },
    { once: true },
  )
  chips()
  preview(false)
  show()
  if (/^[0-9a-f]{16}$/.test(part.key) && part.mesh >= 0)
    try {
      const r = await api('regions?k=' + part.key + '&m=' + part.mesh)
      if (closed) return
      const values = new Uint16Array(decode(r.data).buffer)
      if (values.length !== n) throw Error('顶点数量变化')
      ids = values
      labels = r.labels
      labels.forEach((name, i) => $('region').add(new Option(name, i)))
    } catch (e) {
      if (!closed) $('hint').textContent = '分区请使用笔刷 · ' + e.message
    }
}
