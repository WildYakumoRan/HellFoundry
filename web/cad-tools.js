import * as T from 'three'
import { TransformControls } from './three/TransformControls.js'

// Draw the operand separately from the Boolean result. This keeps a cutter
// selectable even if it is fully inside the part, or misses it altogether.
export function manipulator({ $, world, cam, orbit, render, api, changed, read, write, fit }) {
  const gizmo = new TransformControls(cam, $('cadView'))
  const pivot = new T.Group()
  const ghost = new T.Mesh(
    new T.BufferGeometry(),
    new T.MeshBasicMaterial({
      color: 0xffb644,
      transparent: true,
      opacity: 0.36,
      wireframe: true,
      depthTest: false,
      depthWrite: false,
    }),
  )
  ghost.renderOrder = 4
  pivot.add(ghost)
  world.add(pivot, gizmo.getHelper())
  gizmo.setSize(0.72)
  let origin = new T.Vector3(),
    signature = '',
    generation = 0
  function setMode(mode) {
    gizmo.setMode(mode)
    for (const input of $('bodyInputs').querySelectorAll('input')) input.classList.remove('tracked')
    for (const b of document.querySelectorAll('[data-cad-tool]'))
      b.classList.toggle('on', b.dataset.cadTool === mode)
  }
  for (const b of document.querySelectorAll('[data-cad-tool]'))
    b.onclick = () => {
      setMode(b.dataset.cadTool)
      highlight('')
    }
  setMode('translate')
  // The grid and the handles share one source of truth. Typing while
  // holding a handle ends the pointer edit before the next mousemove.
  const canvas = $('cadView')
  const fields = $('bodyInputs')
  const byMode = { translate: 'pos', rotate: 'rot', scale: 'size' }
  let lastAxis = '',
    originalValue = ''
  function highlight(axis) {
    lastAxis = axis
    for (const input of fields.querySelectorAll('input')) {
      input.classList.toggle('tracked', input.id === byMode[gizmo.mode] + axis)
    }
  }
  canvas.addEventListener('pointerdown', () => canvas.focus({ preventScroll: true }), true)
  for (const input of fields.querySelectorAll('input')) {
    input.onfocus = () => {
      originalValue = input.value
      setMode({ pos: 'translate', rot: 'rotate', size: 'scale' }[input.dataset.field])
      highlight(input.id.at(-1))
      input.select()
    }
    input.onkeydown = (e) => {
      if (!['Enter', 'Escape'].includes(e.key)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') input.value = originalValue
      const value = Number(input.value)
      if (
        !input.value.trim() ||
        !Number.isFinite(value) ||
        (input.dataset.field === 'size' && value <= 0)
      ) {
        $('report').textContent = '请输入有效数值，尺寸与倍率须大于 0'
        input.select()
        return
      }
      input.value = String(value)
      changed('numeric-' + input.id)
      canvas.focus({ preventScroll: true })
    }
  }
  function key(e) {
    if (document.querySelector('.patternDialog[open]')) return
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.matches('input,select,textarea')) return
    const k = e.key.toLowerCase(),
      mode = { w: 'translate', e: 'rotate', r: 'scale' }[k]
    if (mode && !gizmo.dragging) {
      setMode(mode)
      highlight('')
      return
    }
    if (k === 'f') fit(pivot, true)
    if (!pivot.visible || $('transforms').hidden) return
    const axis = /^[xyz]$/.test(k) ? k.toUpperCase() : lastAxis
    const numeric = /^[0-9.\-]$/.test(k)
    if (!axis || (!numeric && !/^[xyz]$/.test(k))) return
    e.preventDefault()
    if (gizmo.dragging) gizmo.pointerUp(null)
    const input = $(byMode[gizmo.mode] + axis)
    input.focus({ preventScroll: true })
    input.select()
    if (numeric) {
      input.value = k
      input.setSelectionRange(1, 1)
      changed('numeric-' + input.id)
    }
  }
  window.addEventListener('keydown', key)
  gizmo.addEventListener('change', render)
  gizmo.addEventListener('dragging-changed', (e) => {
    orbit.enabled = !e.value
    if (e.value) highlight(/^[XYZ]$/.test(gizmo.axis) ? gizmo.axis : '')
    if (!e.value) changed('drag-end')
  })
  gizmo.addEventListener('objectChange', () => {
    pivot.scale.clampScalar(0.001, 5000)
    let previous
    try {
      previous = read()
    } catch {
      return
    }
    const next = {
      pos: pivot.position.clone().sub(origin).toArray(),
      rot: pivot.rotation.toArray().slice(0, 3).map(T.MathUtils.radToDeg),
      size: pivot.scale.toArray(),
    }
    // Do not round untouched axes or convert an entered rotation such as
    // 270 degrees to its equivalent Euler angles while moving the part.
    const field = byMode[gizmo.mode]
    const values = next[field].map((v, i) =>
      Math.abs(v - previous[field][i]) < 1e-12 ? previous[field][i] : +v.toFixed(8),
    )
    write({ ...previous, [field]: values })
    changed('drag-' + gizmo.mode)
  })
  function sync() {
    if (gizmo.dragging) return
    const t = read()
    pivot.position.fromArray(t.pos).add(origin)
    pivot.rotation.set(...t.rot.map(T.MathUtils.degToRad))
    pivot.scale.fromArray(t.size)
    render()
  }
  function reset() {
    generation++
    signature = ''
    gizmo.detach()
    pivot.visible = false
    render()
  }
  async function update(f, before) {
    if (!f) return reset()
    const shape =
      f.op === 'primitive'
        ? { op: f.op, body: { key: f.body.key } }
        : { ...f, transform: undefined }
    const req = { op: 'operand', feature: shape, before: f.op === 'hole' ? before : [] }
    const id = JSON.stringify(req)
    if (id === signature) {
      sync()
      return
    }
    reset()
    const token = generation
    const [r] = await api('model', req)
    if (generation !== token) return
    const buf = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)).buffer
    const [n, m] = new Uint32Array(buf, 0, 2)
    ghost.geometry.dispose()
    ghost.geometry = new T.BufferGeometry()
    ghost.geometry.setAttribute(
      'position',
      new T.BufferAttribute(new Float32Array(buf, 8, n * 3), 3),
    )
    ghost.geometry.setIndex(new T.BufferAttribute(new Uint32Array(buf, 8 + 20 * n, m), 1))
    ghost.geometry.center()
    origin.fromArray(r.pos)
    signature = id
    pivot.visible = true
    sync()
    gizmo.attach(pivot)
    fit(pivot)
    render()
  }
  $('cadFit').onclick = () => fit(pivot, true)
  return {
    update,
    sync,
    reset,
    dispose() {
      reset()
      window.removeEventListener('keydown', key)
      gizmo.dispose()
      ghost.geometry.dispose()
      ghost.material.dispose()
    },
  }
}

// features is always sufficient to rebuild the final part. The timeline is
// an audit trail, with intermediate drag samples in local metres and degrees.
export function journal({ $, api, base, restore }) {
  let doc = {
    format: 'Foundry.CAD/1',
    session: crypto.randomUUID(),
    part: base?.name || '新零件',
    units: 'm',
    rotation: 'XYZ degrees',
    features: [],
    history: [],
  }
  let chain = Promise.resolve(),
    timer,
    last = ''
  function flush() {
    clearTimeout(timer)
    if (!doc.features.length) return chain
    const snapshot = structuredClone(doc)
    chain = chain
      .then(() => api('cad-draft', snapshot))
      .then((res) => {
        if ($('draftState')) $('draftState').textContent = res.file
      })
      .catch((e) => {
        if ($('draftState')) $('draftState').textContent = '草稿保存失败 · ' + e.message
      })
    return chain
  }
  function record(features, index, reason) {
    const serial = JSON.stringify(features)
    if (!features.length || serial === last) return
    last = serial
    const prev = doc.features
    doc.features = structuredClone(features)
    const event = { at: new Date().toISOString(), reason, index }
    if (reason.startsWith('drag-') && features[index]) {
      const f = features[index]
      event.transform = structuredClone(f.body || f.transform)
    } else {
      event.length = features.length
      event.changes = features.flatMap((f, i) =>
        JSON.stringify(f) === JSON.stringify(prev[i])
          ? []
          : [{ index: i, feature: structuredClone(f) }],
      )
    }
    doc.history.push(event)
    clearTimeout(timer)
    timer = setTimeout(flush, 320)
  }
  $('downloadCad').onclick = () => {
    const link = document.createElement('a')
    link.download = 'cad-' + doc.session + '.json'
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' }),
    )
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 2000)
  }
  $('importCad').onclick = () => $('fileCad').click()
  $('fileCad').onchange = async (e) => {
    try {
      const file = e.target.files[0]
      if (!file) return
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/, ''))
      const features = data.features || data.construction?.features
      if (!Array.isArray(features) || !features.length) throw Error('缺少 features 建模步骤')
      await api('model', { op: 'part', features })
      restore(features)
    } catch (error) {
      $('draftState').textContent = '导入失败 · ' + error.message
    } finally {
      e.target.value = ''
    }
  }
  return { record, flush }
}
