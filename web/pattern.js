import * as T from 'three'
import { OrbitControls } from './three/OrbitControls.js'
import { TransformControls } from './three/TransformControls.js'

const rad = Math.PI / 180
const vector = (a) => new T.Vector3(...a)
const xyz = ['X', 'Y', 'Z']

// A full ring omits the duplicate endpoint. An arc includes both ends.
function interval(p) {
  return p.range / (Math.abs(p.range) === 360 ? p.count : p.count - 1)
}
function matrices(p) {
  const n = vector(p.axis).normalize(),
    o = vector(p.origin)
  const rotations = []
  if (p.type === 'mirror') {
    const { x, y, z } = n
    rotations.push(
      new T.Matrix4().set(
        1 - 2 * x * x,
        -2 * x * y,
        -2 * x * z,
        0,
        -2 * y * x,
        1 - 2 * y * y,
        -2 * y * z,
        0,
        -2 * z * x,
        -2 * z * y,
        1 - 2 * z * z,
        0,
        0,
        0,
        0,
        1,
      ),
    )
  } else
    for (let i = 1; i < p.count; i++)
      rotations.push(new T.Matrix4().makeRotationAxis(n, i * interval(p) * rad))
  return rotations.map((m) => m.setPosition(o.clone().sub(o.clone().applyMatrix4(m))))
}

// Preserve material, animation and construction metadata on independent parts.
export function copies(part, p) {
  const source = new T.Matrix4().compose(
    vector(part.pos),
    new T.Quaternion().setFromEuler(new T.Euler(...part.rot.map((x) => x * rad))),
    vector([part.mirrorX ? -1 : 1, 1, 1]),
  )
  return matrices(p).map((m, i) => {
    const position = new T.Vector3(),
      rotation = new T.Quaternion(),
      scale = new T.Vector3()
    m.multiply(source).decompose(position, rotation, scale)
    return {
      ...structuredClone(part),
      id: crypto.randomUUID(),
      name: part.name + ' · ' + (i + 2),
      pos: position.toArray(),
      rot: new T.Euler()
        .setFromQuaternion(rotation)
        .toArray()
        .slice(0, 3)
        .map((x) => x / rad),
      mirrorX: scale.x < 0,
    }
  })
}

export function resultGeometry(row) {
  const buf = Uint8Array.from(atob(row.data), (x) => x.charCodeAt(0)).buffer
  row.raw = buf
  const [n, m] = new Uint32Array(buf, 0, 2)
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(buf, 8, n * 3), 3))
  g.setIndex(new T.BufferAttribute(new Uint32Array(buf, 8 + n * 20, m), 1))
  g.computeVertexNormals()
  return g
}

export function patternDialog({
  seed,
  context = [],
  initial,
  part,
  memberCount = 0,
  light,
  compute,
  apply,
}) {
  const dialog = document.createElement('dialog')
  dialog.className = 'patternDialog'
  dialog.innerHTML = `<div class="row"><h2>镜像与旋转阵列 · ${memberCount ? '组合 · ' + memberCount + ' 件 / 世界坐标' : part ? '零件 / 世界坐标' : '基本体 / 建模坐标'}</h2><span class="flex"></span><button id="patternClose">取消</button></div>
 <div class="patternLayout"><div>
 <div class="row"><select id="patType"><option value="mirror">轴对称 · 镜像</option><option value="rotate">旋转复制</option></select>
 <select id="patAction">${part ? '<option value="copy">独立副本</option>' : ''}<option value="union">并集</option><option value="subtract">差集</option><option value="intersect">交集</option></select></div>
 <div id="circleParams"><select id="spacing"><option value="count">按数量与范围等分</option><option value="step">按步长与范围计算数量</option></select><div class="row">数量（含原件）<input id="patCount" type="number" min="2" max="128" value="6"></div>
 <div class="row">范围 °<input id="patRange" type="number" value="360" step="any">步长 °<input id="patStep" type="number" step="any" value="60"></div>
 <small>正负角度控制方向。整圈首尾只保留一份。按步长计算时，步长须能整分范围。</small></div>
 <h3 id="refTitle"></h3>
 <div class="row" id="axes"><button>X</button><button>Y</button><button>Z</button><button id="pickRef">拾取面</button></div>
 <div class="row"><button id="moveRef">平移 W</button><button id="turnRef">旋转 E</button><button id="centerRef">移至中心</button></div>
 <div id="refInputs"></div>
 <small id="refInfo"></small>
 <p id="patStatus"></p>
 <button id="applyPattern" class="primary">应用变换</button>
 </div><div><canvas id="patView" tabindex="0"></canvas>
 <div class="row"><button id="patFit">居中 F</button><label><input id="patResult" type="checkbox"> 查看计算结果</label><label><input id="showRef" checked type="checkbox"> 显示参考</label></div>
 <small>浅蓝为原件，金色为副本。旋转轴沿箭头方向，镜像面垂直于箭头。左键环绕，滚轮缩放。</small></div></div>`
  document.body.append(dialog)
  dialog.showModal()
  const $ = (id) => dialog.querySelector('#' + id)
  const canvas = $('patView'),
    scene = new T.Scene(),
    camera = new T.PerspectiveCamera(42, 1, 0.001, 50000)
  camera.up.set(0, 0, 1)
  camera.position.set(0.9, -1.4, 0.9)
  const renderer = new T.WebGLRenderer({ canvas, antialias: true })
  renderer.setSize(900, 900, false)
  renderer.setClearColor(0x0e1620)
  light(scene)
  const orbit = new OrbitControls(camera, canvas),
    gizmo = new TransformControls(camera, canvas)
  const ref = new T.Group(),
    ghosts = new T.Group(),
    others = new T.Group()
  const material = (color, opacity = 1) =>
    new T.MeshStandardMaterial({
      color,
      side: T.DoubleSide,
      transparent: opacity < 1,
      opacity,
      depthWrite: opacity === 1,
    })
  const blue = material(0x69cce7),
    gold = material(0xffb642, 0.55),
    gray = material(0x889bad, 0.27),
    green = material(0x83dfbb)
  const src = new T.Mesh(seed, blue),
    result = new T.Mesh(new T.BufferGeometry(), green)
  scene.add(src, ghosts, others, result, ref, gizmo.getHelper())
  for (const geo of context) others.add(new T.Mesh(geo, gray))
  const box = new T.Box3().setFromObject(src),
    center = box.getCenter(new T.Vector3()),
    radius = Math.max(0.01, box.getSize(new T.Vector3()).length() * 0.65)
  const plane = new T.Mesh(
    new T.PlaneGeometry(radius * 2, radius * 2),
    new T.MeshBasicMaterial({
      side: T.DoubleSide,
      color: 0x54bafd,
      opacity: 0.23,
      transparent: true,
      depthWrite: false,
    }),
  )
  const arrow = new T.ArrowHelper(
    vector([0, 0, 1]),
    vector([0, 0, -radius]),
    2 * radius,
    0xffda54,
    radius * 0.15,
    radius * 0.08,
  )
  ref.add(plane, arrow)
  gizmo.attach(ref)
  gizmo.setSize(0.84)
  let picking = false,
    dead = false,
    stamp = 0,
    timer,
    row,
    pattern,
    ready = false
  const render = () => {
    if (!dead) renderer.render(scene, camera)
  }
  function fit() {
    const bounds = box.clone().expandByObject(ghosts, true).expandByPoint(ref.position)
    const dir = camera.position.clone().sub(orbit.target).normalize()
    bounds.getCenter(orbit.target)
    camera.position
      .copy(orbit.target)
      .addScaledVector(dir, Math.max(0.05, bounds.getSize(new T.Vector3()).length() * 1.6))
    orbit.update()
    render()
  }
  function pointAlong(n) {
    if (Math.abs(n.x) === 1 && n.y === 0 && n.z === 0) ref.rotation.set(0, (n.x * Math.PI) / 2, 0)
    else ref.quaternion.setFromUnitVectors(vector([0, 0, 1]), n.normalize())
    fieldsFromRef()
  }
  function fieldsFromRef() {
    xyz.forEach((axis, i) => {
      $('refP' + axis).value = +ref.position.getComponent(i).toFixed(9)
      $('refR' + axis).value = +(ref.rotation.toArray()[i] / rad).toFixed(9)
    })
  }
  for (const [key, name] of [
    ['P', '原点 m'],
    ['R', '角度 °'],
  ]) {
    const line = document.createElement('div')
    line.className = 'row'
    line.textContent = name
    for (const axis of xyz) {
      const label = document.createElement('label')
      label.textContent = axis
      const input = document.createElement('input')
      input.type = 'number'
      input.step = 'any'
      input.id = 'ref' + key + axis
      label.append(input)
      line.append(label)
    }
    $('refInputs').append(line)
  }
  function number(id) {
    const x = $(id).valueAsNumber
    if (!Number.isFinite(x)) throw Error('请填写完整数值')
    return x
  }
  function controls() {
    ref.visible = $('showRef').checked
    gizmo.enabled = ref.visible && !picking
    gizmo.getHelper().visible = gizmo.enabled
    $('pickRef').classList.toggle('on', picking)
    canvas.style.cursor = picking ? 'crosshair' : ''
  }
  function display() {
    const show = $('patResult').checked && ready
    result.visible = show
    ghosts.visible = src.visible = !show
    controls()
    render()
  }
  function update(input = '') {
    const token = ++stamp
    clearTimeout(timer)
    ready = false
    row = null
    const mirror = $('patType').value === 'mirror',
      action = $('patAction').value
    plane.visible = mirror
    $('circleParams').hidden = mirror
    $('refTitle').textContent = mirror ? '对称面 · 选择法线方向' : '旋转轴 · 选择轴向'
    $('pickRef').textContent = mirror ? '拾取面' : '拾取边'
    $('patResult').disabled = action === 'copy'
    $('applyPattern').disabled = true
    try {
      if (input.startsWith('ref')) {
        ref.position.set(...xyz.map((a) => number('refP' + a)))
        if (input.startsWith('refR')) ref.rotation.set(...xyz.map((a) => number('refR' + a) * rad))
      }
      const axis = vector([0, 0, 1]).applyQuaternion(ref.quaternion).normalize()
      const aligned = xyz.find((_, i) => Math.abs(axis.getComponent(i)) > 0.99999999)
      $('refInfo').textContent =
        mirror && aligned
          ? aligned +
            ' = ' +
            ref.position.getComponent(xyz.indexOf(aligned)).toFixed(5) +
            ' m · 修改对应原点坐标定位平面'
          : (mirror ? '法线' : '轴向') +
            ' (' +
            axis
              .toArray()
              .map((x) => x.toFixed(4))
              .join(', ') +
            ')'
      const byStep = !mirror && $('spacing').value === 'step'
      $('patCount').disabled = byStep
      if (byStep) {
        const range = number('patRange'),
          step = Math.abs(number('patStep')),
          ratio = Math.abs(range) / step
        if (!step || !Number.isFinite(ratio) || Math.abs(Math.round(ratio) - ratio) > 1e-6)
          throw Error('步长需要整分范围，例如 180° / 30°')
        $('patCount').value = Math.round(ratio) + (Math.abs(range) === 360 ? 0 : 1)
      }
      const count = mirror ? 2 : number('patCount')
      if (!Number.isInteger(count) || count < 2 || count > 128)
        throw Error('总数应为 2 至 128 的整数')
      if (!byStep && input === 'patStep') {
        const s = number('patStep')
        $('patRange').value =
          Math.abs(Math.abs(s * count) - 360) < 1e-7 ? Math.sign(s) * 360 : s * (count - 1)
      }
      const range = mirror ? 0 : number('patRange')
      if (!mirror && (!range || Math.abs(range) > 360)) throw Error('范围应在 ±360° 内且非零')
      const p = {
        type: $('patType').value,
        origin: ref.position.toArray(),
        axis: axis.toArray(),
        action,
        count,
        range,
      }
      if (!mirror && input !== 'patStep') $('patStep').value = +interval(p).toFixed(9)
      if (!byStep && input === 'patStep' && Math.abs(number('patStep') - interval(p)) > 1e-7)
        throw Error('步长会使首尾重合，请调整数量或步长')
      pattern = p
      ghosts.clear()
      for (const m of matrices(p)) {
        const mesh = new T.Mesh(seed, gold)
        mesh.matrixAutoUpdate = false
        mesh.matrix.copy(m)
        ghosts.add(mesh)
      }
      display()
      if (action === 'copy') {
        $('patStatus').textContent = memberCount
          ? '保留原组合，新增 ' +
            (count - 1) +
            ' 份，共 ' +
            (count - 1) * memberCount +
            ' 个零件（含隐藏件）'
          : '保留原件并新增 ' + (count - 1) + ' 个可编辑零件'
        $('applyPattern').disabled = false
        return
      }
      $('patStatus').textContent = '正在计算…'
      timer = setTimeout(async () => {
        try {
          const value = await compute(p)
          if (dead || token !== stamp) return
          row = value
          result.geometry.dispose()
          result.geometry = resultGeometry(row)
          ready = true
          display()
          $('patStatus').textContent =
            row.volume.toFixed(4) +
            ' m³ · ' +
            row.count +
            ' 顶点' +
            (memberCount
              ? ' · 可见成员合成静态零件，沿用首件单色'
              : part
                ? ' · 合成为静态零件，保留单色'
                : '')
          $('applyPattern').disabled = false
        } catch (e) {
          if (!dead && token === stamp)
            $('patStatus').textContent = e.message + (part ? '。开放网格可用独立副本。' : '')
        }
      }, 180)
    } catch (e) {
      $('patStatus').textContent = e.message
    }
  }
  // Use geometric edges so a planar quad's invisible triangulation diagonal
  // cannot become the rotation axis. EdgesGeometry also welds split vertices.
  const outlines = new Map()
  function nearestEdge(geometry, point) {
    if (!outlines.has(geometry)) outlines.set(geometry, new T.EdgesGeometry(geometry, 0.1))
    const points = outlines.get(geometry).attributes.position
    const edge = new T.Line3(),
      best = new T.Line3(),
      closest = new T.Vector3()
    let distance = Infinity
    for (let i = 0; i < points.count; i += 2) {
      edge.start.fromBufferAttribute(points, i)
      edge.end.fromBufferAttribute(points, i + 1)
      const d = edge.closestPointToPoint(point, true, closest).distanceToSquared(point)
      if (d < distance && edge.distanceSq() > 1e-14) {
        distance = d
        best.copy(edge)
      }
    }
    return Number.isFinite(distance) ? best : null
  }
  // Pick the nearest edge of the hit triangle in world space, including
  // transforms from other scene parts. A face uses its geometric normal.
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!picking || e.button !== 0) return
      e.stopImmediatePropagation()
      const rect = canvas.getBoundingClientRect(),
        ray = new T.Raycaster()
      ray.setFromCamera(
        new T.Vector2(
          ((e.clientX - rect.left) / rect.width) * 2 - 1,
          1 - ((e.clientY - rect.top) / rect.height) * 2,
        ),
        camera,
      )
      const hit = ray.intersectObjects([src, ...others.children], false)[0]
      if (!hit) return
      if (plane.visible) {
        ref.position.copy(hit.point)
        pointAlong(hit.face.normal.clone())
      } else {
        const edge = nearestEdge(hit.object.geometry, hit.point)
        if (!edge) {
          $('patStatus').textContent = '未找到有效边，请改用坐标轴'
          return
        }
        edge.getCenter(ref.position)
        pointAlong(edge.delta(new T.Vector3()))
      }
      picking = false
      update()
    },
    true,
  )
  $('pickRef').onclick = () => {
    picking = !picking
    $('patResult').checked = false
    others.visible = true
    display()
  }
  function mode(m) {
    picking = false
    $('showRef').checked = true
    gizmo.setMode(m)
    $('moveRef').classList.toggle('on', m === 'translate')
    $('turnRef').classList.toggle('on', m === 'rotate')
    display()
  }
  $('moveRef').onclick = () => mode('translate')
  $('turnRef').onclick = () => mode('rotate')
  $('centerRef').onclick = () => {
    ref.position.copy(center)
    fieldsFromRef()
    update()
  }
  $('patFit').onclick = fit
  for (const [i, b] of [...$('axes').querySelectorAll('button')].slice(0, 3).entries())
    b.onclick = () => {
      picking = false
      pointAlong(new T.Vector3().setComponent(i, 1))
      update()
    }
  dialog.onkeydown = (e) => {
    if (e.target.matches('input,select')) return
    const k = e.key.toLowerCase()
    if (k === 'w') mode('translate')
    if (k === 'e') mode('rotate')
    if (k === 'f') fit()
  }
  dialog.oninput = (e) => {
    const id = e.target.id
    if (id === 'showRef' || id === 'patResult') {
      display()
      return
    }
    if (id === 'patType') {
      ref.position.set(0, 0, 0)
      pointAlong($('patType').value === 'mirror' ? vector([1, 0, 0]) : vector([0, 0, 1]))
    }
    update(id)
  }
  orbit.addEventListener('change', render)
  gizmo.addEventListener('change', render)
  gizmo.addEventListener('dragging-changed', (e) => (orbit.enabled = !e.value))
  gizmo.addEventListener('objectChange', () => {
    fieldsFromRef()
    update()
  })
  $('applyPattern').onclick = async () => {
    $('applyPattern').disabled = true
    try {
      await apply(pattern, row)
      dialog.close()
    } catch (e) {
      $('patStatus').textContent = e.message
      $('applyPattern').disabled = false
    }
  }
  $('patternClose').onclick = () => dialog.close()
  dialog.onclose = () => {
    dead = true
    clearTimeout(timer)
    for (const outline of outlines.values()) outline.dispose()
    gizmo.dispose()
    orbit.dispose()
    for (const x of [
      seed,
      ...context,
      blue,
      gold,
      green,
      gray,
      plane.geometry,
      plane.material,
      arrow,
      result.geometry,
    ])
      x.dispose()
    renderer.dispose()
    renderer.forceContextLoss()
    dialog.remove()
  }
  if (initial) {
    $('patType').value = initial.type
    $('patAction').value = initial.action
    if (initial.type === 'rotate') {
      $('patCount').value = initial.count
      $('patRange').value = initial.range
    }
    ref.position.fromArray(initial.origin)
  }
  pointAlong(vector(initial?.axis || [1, 0, 0]))
  mode('translate')
  update()
  fit()
}
