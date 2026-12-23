import { patternDialog, resultGeometry } from './pattern.js'
import { manipulator, journal } from './cad-tools.js'
import { Part } from './assembly.js'
import * as T from 'three'
import { OrbitControls } from './three/OrbitControls.js'

export function workshop({ dialog, modal, base, commit, api, light }) {
  const root = modal('实体建模 · ' + (base?.name || '新零件') + ' · 局部米')
  dialog.classList.add('cad')
  root.innerHTML = `
 <div class="cadGrid">
 <div>
 <div class="row"><button id="importCad">导入 JSON</button><input type="file" id="fileCad" accept=".json" hidden><button id="downloadCad">导出 JSON</button></div>
 <small id="draftState">正在建立草稿…</small><div id="steps"></div>
 <div class="row"><button id="backStep">退回上一步</button><button id="cancelStep">取消当前步骤</button></div>
 <select id="operation" aria-label="建模操作">
 <option value="idle">查看已固定实体</option>
 <option value="primitive">基本体</option><option value="pull">草图拉伸</option>
 <option value="revolve">旋转成型</option><option value="sweep">路径扫掠</option>
 <option value="hole">钻孔</option></select>
 <div id="combineMode"><select id="action" aria-label="布尔运算"><option value="union">并集 · 添加材料</option><option value="subtract">差集 · 切除材料</option><option value="intersect">交集 · 保留相交</option></select></div>
 <div id="primitive">
 <select id="shapeType"><option value="box">长方体</option><option value="cylinder">圆柱</option><option value="sphere">球体</option><option value="cone">圆锥</option><option value="pyramid">棱锥</option><option value="ring">圆环</option><option value="tip">箭镞</option><option value="arrow">箭头</option></select>
 
 </div>
 <div id="sketch">
 <div class="row"><select id="pen"><option value="poly">多边形</option><option value="rect">矩形</option><option value="circle">圆形</option></select><button id="backPt">退点</button><button id="clearPt">清空</button></div>
 <canvas id="paper" width="640" height="400"></canvas>
 <small>点击逐点绘制，自动封口。矩形和圆形请拖动。每格 1 米，吸附 0.25 米。</small>
 <details><summary>轮廓坐标 · 每行两个数</summary><textarea id="coords"></textarea></details>
 </div>
 <div id="pull"><div class="row">平面<select id="plane"><option>XY</option><option>XZ</option><option>YZ</option></select>距离<input id="height" type="number" step=".1" value="2"></div><input id="handle" aria-label="拉伸" type="range" min="-20" max="20" value="2" step=".1"></div>
 <div id="revolve"><div class="row">轴 X<input id="axisX" type="number" value="-2" step=".25">角度<input id="degrees" type="number" min=".1" max="360" value="360"></div><small>沿虚线旋转，轴平行于局部 Z，轮廓放在轴右侧。</small></div>
 <div id="sweep">路径 XYZ · 每行一个点<textarea id="path">0 0 0
0 0 5
4 0 9
9 0 9</textarea><small>截面原点沿路径移动。急弯处请缩小截面，避免自交。</small></div>
 <div id="hole"><div class="row">轴<select id="direction"><option>Z</option><option>X</option><option>Y</option></select>直径<input type="number" id="diam" value="1" step=".1"></div>
 <div class="row">深度<input type="number" id="depth" value="0" step=".1"></div><small>0 为通孔，正值从包围盒正轴侧向内切入。</small>
 <div class="row"><span id="offsets"></span><input id="u" type="number" value="0" step=".1"><input id="v" type="number" value="0" step=".1"></div></div>

 <div class="row"><button id="cadPattern">镜像 / 阵列</button><button id="clearPattern">清除阵列</button></div><button id="fixStep">固定步骤，继续建模</button></div>
 <div><div class="row"><button data-cad-tool="translate">移动 W</button><button data-cad-tool="rotate">旋转 E</button><button data-cad-tool="scale">拉伸 R</button><button id="cadFit">居中 F</button></div><div id="transforms">
 <div id="bodyInputs"><div class="cadNumbers"><strong>精确输入</strong><b class="x">X</b><b class="y">Y</b><b class="z">Z</b></div></div>
 <small id="unitsCad"></small>
 </div><canvas id="cadView" tabindex="0"></canvas><small>拖轴时或松手后直接键入数值，Enter 确认，Esc 还原。点左侧步骤可重新编辑。</small>
 <p id="report"></p><button class="primary" id="commitCad">保存为一个零件</button></div></div>`
  const $ = (k) => root.querySelector('#' + k),
    val = (k) => $(k).value,
    num = (k) => {
      if (k.startsWith('size') && +val(k) <= 0) throw Error('尺寸或倍率必须大于 0')
      if (!val(k).trim() || !Number.isFinite(+val(k))) throw Error('请填写数字')
      return +val(k)
    }
  const paper = $('paper'),
    ctx = paper.getContext('2d'),
    mode = $('operation')
  // A sketch or primitive is an operand, never an independent scene part.
  const steps = base ? Part.history(base) : []
  let preview = []
  for (const [key, label, value] of [
    ['pos', '中心', 0],
    ['rot', '角度', 0],
    ['size', '尺寸', 2],
  ]) {
    const row = document.createElement('div')
    row.className = 'cadNumbers'
    const caption = document.createElement('span')
    caption.id = 'caption' + key
    row.append(caption)
    for (const axis of 'XYZ') {
      const input = document.createElement('input')
      input.type = 'text'
      input.inputMode = 'decimal'
      input.autocomplete = 'off'
      input.id = key + axis
      input.value = value
      input.dataset.field = key
      input.setAttribute('aria-label', label + axis)
      row.append(input)
    }
    $('bodyInputs').append(row)
  }
  mode.value = base ? 'idle' : 'primitive'
  const vector = (key) => [...'XYZ'].map((a) => num(key + a))
  const world = new T.Scene(),
    cam = new T.PerspectiveCamera(42, 1, 0.001, 20000),
    renderer = new T.WebGLRenderer({ canvas: $('cadView'), antialias: true })
  renderer.setSize(640, 640, false)
  renderer.setClearColor(0x0f1922)
  cam.up.set(0, 0, 1)
  light(world)
  const orbit = new OrbitControls(cam, renderer.domElement),
    group = new T.Group()
  world.add(group)
  orbit.addEventListener('change', render)
  function render() {
    renderer.render(world, cam)
  }
  function clear() {
    for (const o of group.children) {
      o.geometry.dispose()
      o.material.dispose()
    }
    group.clear()
  }
  let poly = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ],
    anchor,
    version = 0,
    timer,
    result,
    first = true,
    dead = false
  function draw() {
    ctx.clearRect(0, 0, 640, 400)
    ctx.lineWidth = 2
    for (let i = -8; i <= 8; i++) {
      ctx.strokeStyle = i ? '#233849' : '#617889'
      ctx.beginPath()
      ctx.moveTo(320 + i * 40, 0)
      ctx.lineTo(320 + i * 40, 400)
      ctx.moveTo(0, 200 + i * 40)
      ctx.lineTo(640, 200 + i * 40)
      ctx.stroke()
    }
    if (mode.value === 'revolve') {
      const x = 320 + 40 * Number(val('axisX'))
      ctx.strokeStyle = '#ffca54'
      ctx.setLineDash([8, 6])
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, 400)
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.beginPath()
    for (const [x, y] of poly) ctx.lineTo(320 + x * 40, 200 - y * 40)
    ctx.closePath()
    ctx.strokeStyle = '#6ce6ff'
    ctx.fillStyle = '#49c8ff33'
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = '#fff'
    for (const [x, y] of poly) ctx.fillRect(316 + x * 40, 196 - y * 40, 8, 8)
  }
  function point(e) {
    const r = paper.getBoundingClientRect()
    return [
      Math.round(((e.clientX - r.left) / r.width - 0.5) * 64) / 4,
      Math.round((0.5 - (e.clientY - r.top) / r.height) * 40) / 4,
    ]
  }
  function set(p) {
    poly = p
    $('coords').value = p.map((v) => v.join(' ')).join('\n')
    schedule()
  }
  paper.onpointerdown = (e) => {
    if (e.button !== 0) return
    const a = point(e)
    if (val('pen') === 'poly') {
      set([...(first ? [] : poly), a])
      first = false
      return
    }
    anchor = a
    paper.setPointerCapture(e.pointerId)
  }
  paper.onpointermove = (e) => {
    if (!anchor) return
    const [x, y] = anchor,
      [a, b] = point(e),
      r = Math.hypot(a - x, b - y)
    set(
      val('pen') === 'rect'
        ? [
            [x, y],
            [a, y],
            [a, b],
            [x, b],
          ]
        : Array.from({ length: 48 }, (_, i) =>
            [x + r * Math.cos((i * Math.PI) / 24), y + r * Math.sin((i * Math.PI) / 24)].map(
              (n) => +n.toFixed(5),
            ),
          ),
    )
  }
  paper.onlostpointercapture = () => (anchor = null)
  $('backPt').onclick = () => {
    first = false
    set(poly.slice(0, -1))
  }
  $('clearPt').onclick = () => {
    first = false
    set([])
  }
  const parse = (id) =>
    val(id)
      .trim()
      .split(/\n/)
      .filter((x) => x.trim())
      .map((line) =>
        line
          .trim()
          .split(/[，,\s]+/)
          .map(Number),
      )
  function describe(f) {
    const label = {
      primitive: '基本体',
      pull: '拉伸',
      sweep: '扫掠',
      revolve: '旋转',
      hole: '钻孔',
    }[f.op]
    return (
      ({ union: '并集', subtract: '差集', intersect: '交集' }[f.action] || '') +
      ' ' +
      label +
      (f.body ? ' ' + f.body.key.slice(6) : '')
    )
  }
  let editing = -1,
    fitted = false
  function fit(pivot, force = false) {
    if (fitted && !force) return
    const box = new T.Box3().setFromObject(group)
    if (pivot?.visible) box.expandByObject(pivot)
    if (box.isEmpty()) return
    fitted = true
    const dir = cam.position.clone().sub(orbit.target)
    if (dir.length() < 0.01) dir.set(0.7, -1, 0.85)
    box.getCenter(orbit.target)
    cam.position
      .copy(orbit.target)
      .addScaledVector(dir.normalize(), box.getSize(new T.Vector3()).length() * 1.65)
    orbit.update()
    render()
  }
  function write(t) {
    for (const k of ['pos', 'rot', 'size'])
      for (const [i, a] of [...'XYZ'].entries()) $(k + a).value = t[k][i]
  }
  const identity = () => ({ pos: [0, 0, 0], rot: [0, 0, 0], size: [1, 1, 1] })
  const read = () => ({ pos: vector('pos'), rot: vector('rot'), size: vector('size') })
  const handles = manipulator({
    $,
    world,
    cam,
    orbit,
    render,
    api,
    changed: schedule,
    read,
    write,
    fit,
  })
  const log = journal({
    $,
    api,
    base,
    restore: (features) => {
      steps.splice(0, steps.length, ...features)
      editing = -1
      mode.value = 'idle'
      fitted = false
      schedule('import')
    },
  })
  function chooseStep(i) {
    // A fast click during the debounce must not discard a typed transform.
    if (mode.value !== 'idle' && $('commitCad').disabled) {
      $('report').textContent = '请等待计算完成，或取消当前步骤'
      return
    }
    if (mode.value !== 'idle') steps.splice(0, steps.length, ...preview)
    editing = i
    fitted = false
    populate(steps[i])
  }
  let pattern = null
  $('clearPattern').onclick = () => {
    pattern = null
    schedule('clear-pattern')
  }
  $('cadPattern').onclick = async () => {
    const index = editing < 0 ? steps.length : editing
    const before = steps.slice(0, index)
    const feature = preview[index]
    try {
      const [seed] = await api('model', { op: 'cadSeed', before, feature })
      const context = before.length
        ? [resultGeometry((await api('model', { op: 'part', features: before }))[0])]
        : []
      if (dead) return
      patternDialog({
        seed: resultGeometry(seed),
        context,
        light,
        initial: pattern,
        compute: async (config) => {
          const features = [...preview]
          features[index] = { ...feature, pattern: config }
          return (await api('model', { op: 'part', features }))[0]
        },
        apply: (config) => {
          pattern = config
          fitted = false
          schedule('pattern')
        },
      })
    } catch (e) {
      $('report').textContent = e.message
    }
  }
  function schedule(reason = 'input') {
    const op = mode.value,
      sketch = ['pull', 'revolve', 'sweep'].includes(op)
    const index = editing < 0 ? steps.length : editing
    $('cadPattern').disabled = op === 'idle'
    $('clearPattern').hidden = !pattern || op === 'idle'
    $('cadPattern').textContent =
      pattern && op !== 'idle'
        ? (pattern.type === 'rotate' ? '旋转阵列 × ' + pattern.count : '轴对称') + ' · 修改'
        : '镜像 / 阵列'
    $('steps').replaceChildren()
    steps.forEach((f, i) => {
      const b = document.createElement('button')
      b.textContent =
        i +
        1 +
        '. ' +
        describe(f) +
        (f.pattern
          ? f.pattern.type === 'mirror'
            ? ' · 镜像'
            : ' · 阵列 × ' + f.pattern.count
          : '')
      b.classList.toggle('on', editing === i)
      b.onclick = () => chooseStep(i)
      $('steps').append(b)
    })
    $('backStep').disabled = !steps.length
    $('cancelStep').disabled = !steps.length || op === 'idle'
    $('fixStep').textContent = editing < 0 ? '固定步骤，继续建模' : '更新这一步'
    $('transforms').hidden = op === 'idle'
    $('captionpos').textContent = op === 'primitive' ? '中心 m' : '偏移 m'
    $('captionrot').textContent = '角度 °'
    $('captionsize').textContent = op === 'primitive' ? '尺寸 m' : '倍率 ×'
    $('unitsCad').textContent = '填写目标值 · 拖动轴柄时对应数值会同步更新'
    mode.options[0].disabled = !steps.length
    mode.querySelector('[value=hole]').disabled = !index
    for (const key of ['primitive', 'pull', 'sweep', 'revolve', 'hole']) $(key).hidden = op !== key
    $('sketch').hidden = !sketch
    $('combineMode').hidden = !index || ['idle', 'hole'].includes(op)
    $('offsets').textContent = '偏移 ' + 'XYZ'.replace(val('direction'), '')
    draw()
    clearTimeout(timer)
    const stamp = ++version
    $('fixStep').disabled = $('commitCad').disabled = true
    $('report').textContent = '计算中…'
    try {
      const req = { op }
      if (pattern && op !== 'idle') req.pattern = pattern
      if (index && op !== 'hole') req.action = val('action')
      if (sketch) req.profile = poly
      if (op === 'primitive')
        req.body = {
          key: 'shape-' + val('shapeType'),
          mesh: 0,
          pos: vector('pos'),
          rot: vector('rot'),
          size: vector('size'),
        }
      if (op === 'pull') Object.assign(req, { plane: val('plane'), depth: num('height') })
      if (op === 'revolve') Object.assign(req, { axis: num('axisX'), angle: num('degrees') })
      if (op === 'sweep') req.path = parse('path')
      if (op === 'hole')
        Object.assign(req, {
          axis: val('direction'),
          radius: num('diam') / 2,
          depth: num('depth'),
          u: num('u'),
          v: num('v'),
        })
      if (!['idle', 'primitive'].includes(op)) req.transform = read()
      preview = [...steps]
      if (op !== 'idle') preview[index] = req
      log.record(preview, index, reason)
      if (op === 'idle') handles.reset()
      else handles.sync()
      timer = setTimeout(async () => {
        try {
          if (op !== 'idle') await handles.update(req, steps.slice(0, index))
          if (dead || stamp !== version) return
          const rows = await api('model', { op: 'part', features: preview })
          if (dead || stamp !== version) return
          result = rows
          clear()
          for (const r of rows) {
            const buf = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)).buffer
            r.raw = buf
            const [n, m] = new Uint32Array(buf, 0, 2),
              geo = new T.BufferGeometry()
            geo.setAttribute('position', new T.BufferAttribute(new Float32Array(buf, 8, n * 3), 3))
            geo.setIndex(new T.BufferAttribute(new Uint32Array(buf, 8 + 20 * n, m), 1))
            geo.computeVertexNormals()
            group.add(
              new T.Mesh(geo, new T.MeshStandardMaterial({ color: 0x69cce7, roughness: 0.53 })),
            )
          }
          fit()
          render()
          $('report').textContent =
            rows.length +
            ' 个实体 · ' +
            rows.reduce((s, r) => s + r.volume, 0).toFixed(3) +
            ' m³ · ' +
            rows.reduce((s, r) => s + r.count, 0) +
            ' 顶点'
          $('fixStep').disabled = op === 'idle'
          $('commitCad').disabled = false
        } catch (e) {
          if (!dead && stamp === version) {
            clear()
            render()
            $('report').textContent = e.message
          }
        }
      }, 120)
    } catch (e) {
      $('report').textContent = e.message
    }
  }
  root.oninput = (e) => {
    if (e.target.id === 'fileCad') return
    if (e.target.dataset.field) {
      schedule('numeric-' + e.target.id)
      return
    }
    if (e.target === mode) {
      pattern = null
      if (mode.value === 'idle') editing = -1
      write(mode.value === 'primitive' ? { ...identity(), size: [2, 2, 2] } : identity())
    }
    if (e.target.id === 'coords') {
      first = false
      poly = parse('coords')
      if (poly.some((p) => p.length !== 2 || !p.every(Number.isFinite))) poly = []
    }
    if (e.target.id === 'handle') $('height').value = val('handle')
    if (e.target.id === 'height') $('handle').value = val('height')
    if (e.target.id === 'pen') first = true
    schedule()
  }
  $('fixStep').onclick = () => {
    steps.splice(0, steps.length, ...preview)
    editing = -1
    mode.value = 'idle'
    schedule()
  }
  $('cancelStep').onclick = () => {
    editing = -1
    mode.value = 'idle'
    schedule()
  }
  // Pop the last operation back into editable controls, without baking any geometry.
  $('backStep').onclick = () => {
    editing = -1
    populate(steps.pop())
  }
  function populate(f) {
    pattern = f.pattern || null
    write(f.body || f.transform || identity())
    mode.value = f.op
    $('action').value = f.action || 'union'
    if (f.profile) {
      poly = f.profile
      first = false
      $('coords').value = poly.map((v) => v.join(' ')).join('\n')
    }
    if (f.body) {
      $('shapeType').value = f.body.key.slice(6)
      for (const key of ['pos', 'size', 'rot'])
        [...'XYZ'].forEach((axis, i) => ($(key + axis).value = f.body[key][i]))
    }
    if (f.op === 'hole') {
      $('direction').value = f.axis
      $('diam').value = 2 * f.radius
      for (const k of ['depth', 'u', 'v']) $(k).value = f[k]
    }
    if (f.op === 'pull') {
      $('plane').value = f.plane
      $('handle').value = $('height').value = f.depth
    }
    if (f.op === 'revolve') {
      $('axisX').value = f.axis
      $('degrees').value = f.angle
    }
    if (f.op === 'sweep') $('path').value = f.path.map((p) => p.join(' ')).join('\n')
    schedule()
  }
  $('commitCad').onclick = async () => {
    if (base?.paintRGB && !confirm('重建网格将清除分区涂装，继续吗？')) return
    handles.reset()
    log.flush()
    const controls = [...root.querySelectorAll('button,input,select,textarea')]
    controls.forEach((n) => (n.disabled = true))
    paper.style.pointerEvents = 'none'
    try {
      const [r] = result
      const res = await fetch('/external', {
        method: 'POST',
        body: new Blob([new Uint32Array([r.raw.byteLength]), r.raw]),
      })
      const item = await res.json()
      if (!res.ok) throw Error(item.error)
      if (!dead) {
        await commit(Part.rebuild(base, r, preview, item.key))
        dialog.close()
      }
    } catch (e) {
      controls.forEach((n) => (n.disabled = false))
      paper.style.pointerEvents = ''
      schedule()
      $('report').textContent = e.message
    }
  }
  dialog.addEventListener(
    'close',
    () => {
      log.flush()
      handles.dispose()
      dead = true
      root.oninput = null
      clearTimeout(timer)
      dialog.classList.remove('cad')
      clear()
      orbit.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
    { once: true },
  )
  set(poly)
}
