import * as T from 'three'
import { OrbitControls } from './three/OrbitControls.js'

// Use a second mesh. Shared scene buffers and project colours stay untouched.
export function original({
  part,
  mesh,
  scene,
  api,
  render,
  bar,
  initial = false,
  onSample,
  ready,
}) {
  let dead = false,
    other,
    loading = false,
    materials = [],
    maps = [],
    unlit = false
  bar.innerHTML =
    '<button class="origToggle">查看原色</button><label><input type="checkbox"> 无光照</label><span></span><div class="nativeChips"></div>'
  const button = bar.querySelector('button'),
    label = bar.querySelector('span'),
    check = bar.querySelector('input')
  const chipList = bar.querySelector('.nativeChips')
  function toggle(on) {
    mesh.visible = !on
    other.visible = on
    button.textContent = on ? '返回涂装' : '查看原色'
    button.classList.toggle('on', on)
    render()
  }
  function illuminate() {
    unlit = check.checked
    for (const mat of materials) {
      if (!mat.map) continue
      mat.emissiveMap = unlit ? mat.map : null
      mat.emissive.set(unlit ? 0xffffff : 0)
      mat.color.set(unlit ? 0 : 0xffffff)
      mat.needsUpdate = true
    }
    render()
  }
  async function load() {
    if (loading || dead) return
    if (other) {
      toggle(!other.visible)
      return
    }
    loading = true
    button.disabled = true
    label.textContent = '正在读取游戏材质…'
    try {
      const d = await api('native?k=' + part.key + '&m=' + part.mesh)
      if (dead) return
      const uv = new Float32Array(Uint8Array.from(atob(d.uv), (x) => x.charCodeAt(0)).buffer)
      if (uv.length !== mesh.geometry.attributes.position.count * 2) throw Error('网格与 UV 不匹配')
      const table = new Map(),
        chips = new Set()
      for (const [id, item] of Object.entries(d.materials)) {
        let map = null
        if (item.src) {
          map = await new T.TextureLoader().loadAsync(item.src)
          if (dead) {
            map.dispose()
            return
          }
          maps.push(map)
          map.colorSpace = T.SRGBColorSpace
          map.flipY = false
          map.wrapS = map.wrapT = T.RepeatWrapping
          map.anisotropy = 4
        }
        for (const color of item.colors || []) chips.add(color)
        table.set(id, materials.length)
        materials.push(
          new T.MeshStandardMaterial({
            map,
            color: map ? 0xffffff : item.colors?.[0] || 0x808891,
            side: T.DoubleSide,
            roughness: 1,
          }),
        )
      }
      for (const color of chips) {
        const b = document.createElement('button')
        b.textContent = color
        b.style.borderLeft = '18px solid ' + color
        b.onclick = () => onSample?.(color)
        chipList.append(b)
      }
      if (!maps.length && !chips.size) {
        label.textContent = chips.size
          ? '原生材质色表 · 暂无表面分布'
          : '该网格没有可识别的原生底色图'
        button.hidden = check.parentElement.hidden = true
        return
      }
      const geo = mesh.geometry.clone()
      geo.clearGroups()
      geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
      let offset = 0
      for (const [id, n] of d.groups) {
        geo.addGroup(offset, n, table.get(id))
        offset += n
      }
      other = new T.Mesh(geo, materials)
      other.position.copy(mesh.position)
      other.quaternion.copy(mesh.quaternion)
      other.scale.copy(mesh.scale)
      scene.add(other)
      ready?.(other)
      label.textContent =
        '游戏底色图 · ' +
        maps.length +
        '/' +
        materials.length +
        ' 个材质' +
        (maps.length < materials.length ? '，灰色为缺失区域' : '')
      if (!maps.length) {
        label.textContent = '材质色表 · 以首色近似预览，实际分布由游戏着色器控制'
        check.parentElement.hidden = true
      } else if (chips.size) label.textContent += ' · 贴图取色'
      illuminate()
      toggle(true)
      if (initial) button.hidden = true
    } catch (e) {
      if (!dead) label.textContent = e.message
    } finally {
      loading = false
      button.disabled = false
    }
  }
  button.onclick = load
  check.onchange = illuminate
  if (initial) load()
  return {
    hide() {
      if (other?.visible) toggle(false)
    },
    dispose() {
      dead = true
      other?.geometry.dispose()
      materials.forEach((m) => m.dispose())
      maps.forEach((m) => m.dispose())
    },
  }
}

export function inspectOriginal({ part, geometry, modal, dialog, api, light }) {
  const root = modal('原始配色 · ' + part.name)
  root.innerHTML =
    '<div class="origBar"></div><canvas id="nativeView"></canvas><small>拖动旋转，滚轮缩放。显示原始底色，游戏中的染色、反光与发光可能不同。</small>'
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(40, 1, 0.01, 100)
  const renderer = new T.WebGLRenderer({ canvas: root.querySelector('canvas'), antialias: true })
  renderer.setSize(900, 900, false)
  renderer.setClearColor(0x101822)
  light(scene)
  const geo = geometry.clone()
  geo.center()
  geo.computeBoundingSphere()
  const mesh = new T.Mesh(geo, new T.MeshStandardMaterial({ color: 0x808891, side: T.DoubleSide }))
  mesh.scale.setScalar(0.64 / Math.max(geo.boundingSphere.radius, 0.001))
  scene.add(mesh)
  camera.up.set(0, 0, 1)
  camera.position.set(1, -1.8, 1)
  const orbit = new OrbitControls(camera, renderer.domElement),
    render = () => renderer.render(scene, camera)
  orbit.update()
  orbit.addEventListener('change', render)
  render()
  const model = original({
    part,
    mesh,
    scene,
    api,
    render,
    bar: root.querySelector('.origBar'),
    initial: true,
  })
  dialog.addEventListener(
    'close',
    () => {
      model.dispose()
      orbit.dispose()
      geo.dispose()
      mesh.material.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
    { once: true },
  )
}
