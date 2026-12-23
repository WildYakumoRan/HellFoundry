import * as T from 'three'

// The renderer and legacy exporters consume world-space parts. A model owns
// membership by id, never by array index (deleting a part shifts the array).
export class Part {
  static normalize(part) {
    part.kind = 'part'
    part.id ??= crypto.randomUUID()
    return part
  }
  static canModel(part) {
    return !!part && (!!part.construction || part.key.startsWith('shape-'))
  }
  static history(part) {
    if (part.construction) return structuredClone(part.construction.features)
    return [
      {
        op: 'primitive',
        body: { key: part.key, size: [...part.size], pos: [0, 0, 0], rot: [0, 0, 0] },
      },
    ]
  }
  // Keep the local construction origin fixed when a cut moves the bounding box.
  static rebuild(part, row, features, key) {
    const next = {
      ...part,
      key,
      mesh: 0,
      rot: part?.rot || [0, 0, 0],
      name: part?.name || '建模零件',
      size: row.size,
      pos: row.pos,
      construction: { features, center: row.pos, size: row.size },
    }
    if (part) {
      const old = part.construction || { center: [0, 0, 0], size: part.size }
      const scale = part.size.map((v, i) => v / old.size[i])
      const offset = new T.Vector3(...row.pos.map((v, i) => (v - old.center[i]) * scale[i]))
      offset.applyEuler(new T.Euler(...part.rot.map(T.MathUtils.degToRad)))
      next.pos = offset.add(new T.Vector3(...part.pos)).toArray()
      next.size = row.size.map((v, i) => v * scale[i])
      delete next.paintRGB
    }
    return Part.normalize(next)
  }
}

export class AssemblyModel {
  constructor(name, id = crypto.randomUUID()) {
    this.kind = 'model'
    this.id = id
    this.name = name
  }
  contains(part) {
    return part.modelId === this.id
  }
  members(parts) {
    return parts.filter((p) => this.contains(p))
  }
  // Store the change back on each member. Uniform scale avoids shear on
  // parts with different orientations and keeps exported TRS exact.
  transform(parts, from, to) {
    const rotation = to.quaternion.clone().multiply(from.quaternion.clone().invert())
    const scale = to.scale.x / from.scale.x
    for (const p of this.members(parts)) {
      p.pos = new T.Vector3(...p.pos)
        .sub(from.position)
        .multiplyScalar(scale)
        .applyQuaternion(rotation)
        .add(to.position)
        .toArray()
      const q = new T.Quaternion().setFromEuler(new T.Euler(...p.rot.map(T.MathUtils.degToRad)))
      p.rot = new T.Euler()
        .setFromQuaternion(q.premultiply(rotation))
        .toArray()
        .slice(0, 3)
        .map(T.MathUtils.radToDeg)
      p.size = p.size.map((v) => v * scale)
    }
  }
}

export class AssemblyScene {
  constructor(project, wreck) {
    this.parts = wreck ? project.wreck : project.parts
    const scene = (project.scene ??= { kind: 'scene', models: [], wreckModels: [] })
    const key = wreck ? 'wreckModels' : 'models'
    this.parts.forEach(Part.normalize)
    // Rehydrate class methods on open, undo and redo. The intact and wreck
    // layouts are independent scenes with the same game target.
    this.models = scene[key] = (scene[key] || [])
      .map((m) => new AssemblyModel(m.name, m.id))
      .filter((m) => m.members(this.parts).length)
    for (const p of this.parts)
      if (p.modelId && !this.models.some((m) => m.id === p.modelId)) delete p.modelId
  }
  group(ids) {
    const members = this.parts.filter((p) => ids.has(p.id))
    if (members.length < 2) throw Error('至少勾选两个零件')
    const model = new AssemblyModel('模型 ' + (this.models.length + 1))
    this.models.push(model)
    for (const p of members) p.modelId = model.id
    this.prune()
    return model
  }
  ungroup(model) {
    for (const p of model.members(this.parts)) delete p.modelId
    this.prune()
  }
  prune() {
    for (let i = this.models.length - 1; i >= 0; i--)
      if (!this.models[i].members(this.parts).length) this.models.splice(i, 1)
  }
}

// A temporary selection uses the model pivot without changing any memberships.
// Only persistent AssemblyModel objects are stored in the scene JSON.
export class PartSelection extends AssemblyModel {
  constructor(ids) {
    super('已选 ' + ids.size + ' 个零件')
    this.ids = new Set(ids)
  }
  members(parts) {
    return parts.filter((p) => this.ids.has(p.id))
  }
  contains(part) {
    return this.ids.has(part.id)
  }
}
