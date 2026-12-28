import { createHash } from 'node:crypto'
import { layerEditLock } from '../../shared/layerLocks'
import type { CreativePlan, EditChanges, EditCommand, PlanSceneView } from '../../shared/assistant'
import type { ActorHandle } from '../state/actor'
import type { Composition, Layer, MediaItem, Project, Track } from '../state/model'
import { frameGrid, snapOnGrid } from '../state/snap'

/** A refused edit. The message goes to the model, so it says what to do. */
export class EditRefused extends Error {}

export interface Moment { media_id: string; label: string; src_start_us: number; src_end_us: number }
export type MomentLookup = (id: string) => Moment | undefined

export interface Provenance {
  /** True when the assistant made this layer and it still has the content that the assistant gave it. */
  isMine(layerId: string, fingerprint: string): boolean
  remember(layers: Array<{ id: string; fingerprint: string }>): void
}

export interface Scope { allowProtected: boolean }
export interface ClipView { id: string; start_s: number; length_s: number; file: string; from_s: number; protected: boolean; locked: boolean }
export interface TimelineView {
  width: number; height: number; length_s: number
  clips: ClipView[]
  texts: Array<{ id: string; text: string; start_s: number; length_s: number; protected: boolean }>
  other_layers: number
}
export interface EditOutcome { checkpoint_id: string; changes: EditChanges }

/** The only way from the assistant to the project. */
export interface EditorAdapter {
  getProject(): Project
  getTimeline(): TimelineView
  getSelection(layerIds: readonly string[]): string[]
  previewPlan(plan: CreativePlan, moments: MomentLookup): PlanSceneView[]
  validateCommands(commands: readonly EditCommand[], moments: MomentLookup, scope: Scope): void
  executeCommands(title: string, commands: readonly EditCommand[], moments: MomentLookup, scope: Scope): EditOutcome
  applyPlan(plan: CreativePlan, moments: MomentLookup): EditOutcome
}

/** Ids are UUIDv7: the start is a time, so clips made together share it. The end is random. */
export const shortId = (id: string): string => id.slice(-12)
const TEXT_WIDTH = 0.84
const LAYERS_AT_ONCE = 50
const secondsOf = (us: number) => Math.round(us / 10_000) / 100
const microseconds = (s: number) => Math.round(s * 1_000_000)

const rootOf = (p: Project): Composition => p.compositions[p.root_id]!
const isVisual = (l: Layer) => l.params.kind === 'VideoClip' || l.params.kind === 'ImageOverlay'
const visuals = (t: Track) => t.layers.filter(isVisual).sort((a, b) => a.t_start_us - b.t_start_us)
const everyLayer = (c: Composition) => c.tracks.flatMap(track => track.layers.map(layer => ({ layer, track })))

/** The track that tells the story: the one with the most video clips and pictures. */
function storyTrack(c: Composition): Track | undefined {
  return c.tracks.filter(t => visuals(t).length).sort((a, b) => visuals(b).length - visuals(a).length)[0]
}

/** What the user can change on a layer, without its place in time: a ripple moves a clip and is not a manual edit. */
export function fingerprint(l: Layer): string {
  const body = JSON.stringify([l.label, l.enabled, l.params, l.effects, l.t_end_us - l.t_start_us])
  return createHash('sha256').update(body).digest('hex').slice(0, 32)
}

const fileOf = (item: MediaItem | undefined) => item?.label ?? item?.path_abs.split(/[\\/]/).at(-1) ?? ''

function shotRange(moment: Moment, durationUs: number, from: 'start' | 'middle' | 'end'): { src_in_us: number; duration_us: number } {
  const room = moment.src_end_us - moment.src_start_us
  const duration_us = room > 0 ? Math.min(durationUs, room) : durationUs
  const spare = Math.max(0, room - duration_us)
  return { src_in_us: moment.src_start_us + (from === 'end' ? spare : from === 'middle' ? Math.round(spare / 2) : 0), duration_us }
}

/** One batch of edits on a private copy of the project. */
class Rehearsal {
  readonly touched = new Set<string>()
  readonly made = new Set<string>()

  constructor(private readonly actor: ActorHandle, private readonly mine: (l: Layer) => boolean, private readonly scope: Scope) {}

  project(): Project { return this.actor.snapshot() }
  root(): Composition { return rootOf(this.project()) }

  private call<T>(name: string, args: Record<string, unknown>): T {
    const answer = this.actor.mcpCall(name, JSON.stringify(args))
    if (!answer.ok) throw new EditRefused(answer.error.message)
    return answer.result.structuredContent as T
  }

  find(ref: string, what: 'clip' | 'text'): Layer {
    const fits = (l: Layer) => what === 'clip' ? isVisual(l) : l.params.kind === 'Text'
    const hits = everyLayer(this.root()).filter(({ layer }) => fits(layer) && (layer.id === ref || shortId(layer.id) === ref))
    if (hits.length !== 1) throw new EditRefused(`No ${what} has the id "${ref}". Call read_timeline for the current ids.`)
    return hits[0]!.layer
  }

  /** Refuse a content change on a clip that the user made, changed or locked. */
  private claim(layer: Layer): void {
    const owner = everyLayer(this.root()).find(x => x.layer.id === layer.id)!
    if (layerEditLock(layer, owner.track)) throw new EditRefused(`Clip ${shortId(layer.id)} is locked. Leave it unchanged.`)
    if (!this.scope.allowProtected && !this.made.has(layer.id) && !this.mine(layer)) {
      throw new EditRefused(`Clip ${shortId(layer.id)} is protected: the user made it or changed it. Leave it unchanged, or ask the user to allow changes to their clips.`)
    }
    this.touched.add(layer.id)
  }

  private partners(layer: Layer): string[] {
    const link = this.root().links.find(l => l.members.includes(layer.id))
    return link ? link.members.filter(m => m !== layer.id) : []
  }

  private textsIn(from: number, to: number): Layer[] {
    return everyLayer(this.root()).map(x => x.layer).filter(l => l.params.kind === 'Text' && l.t_start_us >= from && l.t_start_us < to)
  }

  private placement(media: string): Record<string, number> {
    const root = this.root()
    const size = this.project().media_pool[media]?.metadata.video
    if (!size?.width || !size.height) return {}
    return { x: root.width / 2, y: root.height / 2, scale: Math.max(root.width / size.width, root.height / size.height) }
  }

  private grid(us: number): number { return snapOnGrid(us, frameGrid(this.root().fps)) }

  /** The start of the clip after `after`, or the end of the story. */
  private landing(after: string): number {
    const clips = storyTrack(this.root()) ? visuals(storyTrack(this.root())!) : []
    if (after === 'start') return clips[0]?.t_start_us ?? 0
    if (after === 'end') return clips.at(-1)?.t_end_us ?? 0
    return this.find(after, 'clip').t_end_us
  }

  private openRoom(at: number, length: number): void {
    if (everyLayer(this.root()).some(({ layer }) => layer.t_start_us >= at)) this.call('shift_layers', { t_from_us: at, delta_us: length })
  }

  private place(shots: Array<{ moment: Moment; src_in_us: number; start: number; end: number }>, trackId: string): string[] {
    const ids: string[] = []
    for (let i = 0; i < shots.length; i += LAYERS_AT_ONCE) {
      const layers = shots.slice(i, i + LAYERS_AT_ONCE).map(({ moment, src_in_us, start, end }) => {
        const image = this.project().media_pool[moment.media_id]?.kind === 'Image'
        return { track_id: trackId, t_start_us: start, t_end_us: end, transform: this.placement(moment.media_id),
          content: image ? { kind: 'image', media_id: moment.media_id } : { kind: 'video', media_id: moment.media_id, src_in_us } }
      })
      const placed = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers })
      ids.push(...placed.layers.map(l => l.layer_id))
    }
    ids.forEach(id => this.made.add(id))
    return ids
  }

  private newTrack(): string { return this.call<{ track_id: string }>('add_track', {}).track_id }

  private addTexts(texts: Array<{ text: string; start: number; end: number }>): void {
    if (!texts.length) return
    const free = this.root().tracks.find(t => !t.locked && t.layers.length > 0 && t.layers.every(l => l.params.kind === 'Text')
      && texts.every(n => t.layers.every(l => l.t_end_us <= n.start || l.t_start_us >= n.end)))
    const track_id = free?.id ?? this.newTrack()
    for (let i = 0; i < texts.length; i += LAYERS_AT_ONCE) {
      const placed = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: texts.slice(i, i + LAYERS_AT_ONCE).map(t => (
        { track_id, t_start_us: t.start, t_end_us: t.end, content: { kind: 'text', content: t.text, graphic_role: 'title' } })) })
      for (const { layer_id } of placed.layers) {
        this.made.add(layer_id)
        this.call('update_layer_params', { layer_id, patch: { kind: 'Text', box_w: Math.round(this.root().width * TEXT_WIDTH), align: 'Center' } })
      }
    }
  }

  lay(shots: Array<{ moment: Moment; src_in_us: number; duration_us: number; text?: string | undefined }>, at: number, trackId: string): void {
    let t = at
    const spans = shots.map(s => {
      const start = t
      t = this.grid(start + s.duration_us)
      return { ...s, start, end: t }
    })
    this.place(spans, trackId)
    this.addTexts(spans.flatMap(s => s.text ? [{ text: s.text, start: s.start, end: s.end }] : []))
  }

  append(shots: Parameters<Rehearsal['lay']>[0]): void {
    const track = storyTrack(this.root()) ?? this.root().tracks.find(t => !t.locked && t.layers.length === 0)
    const end = Math.max(0, ...everyLayer(this.root()).map(({ layer }) => layer.t_end_us))
    this.lay(shots, end, track && !track.locked ? track.id : this.newTrack())
  }

  run(command: EditCommand, moments: MomentLookup): void {
    switch (command.op) {
      case 'remove': return this.remove(this.find(command.clip, 'clip'))
      case 'replace': return this.replace(command, moments)
      case 'insert': {
        const at = this.landing(command.after)
        const moment = needMoment(command.moment, moments)
        const shot = shotRange(moment, microseconds(command.duration_s), command.from)
        const length = this.grid(at + shot.duration_us) - at
        const track = storyTrack(this.root())
        this.openRoom(at, length)
        return this.lay([{ moment, ...shot, text: command.text }], at, track?.id ?? this.newTrack())
      }
      case 'trim': return this.trim(command)
      case 'move': {
        const clip = this.find(command.clip, 'clip')
        if (command.after === clip.id || command.after === shortId(clip.id)) throw new EditRefused('A clip cannot move after itself.')
        this.claim(clip)
        const length = clip.t_end_us - clip.t_start_us
        const landing = this.landing(command.after)
        const at = landing > clip.t_start_us ? landing - length : landing
        const riders = this.textsIn(clip.t_start_us, clip.t_end_us).map(l => l.id)
        if (at !== clip.t_start_us) this.call('move_layers', { layer_ids: [clip.id, ...riders], t_start_us: at, insert: true })
        return
      }
      case 'add_text': {
        const clip = this.find(command.clip, 'clip')
        return this.addTexts([{ text: command.text, start: clip.t_start_us, end: clip.t_end_us }])
      }
      case 'set_text': {
        const text = this.find(command.text_id, 'text')
        this.claim(text)
        this.call('update_layer_params', { layer_id: text.id, patch: { kind: 'Text', content: command.text } })
        return
      }
      case 'remove_text': {
        const text = this.find(command.text_id, 'text')
        this.claim(text)
        this.call('delete_layers', { layer_ids: [text.id] })
      }
    }
  }

  private remove(clip: Layer): void {
    const texts = this.textsIn(clip.t_start_us, clip.t_end_us)
    for (const l of [clip, ...texts]) this.claim(l)
    this.call('delete_layers', { layer_ids: [clip.id, ...this.partners(clip), ...texts.map(l => l.id)], ripple: true })
  }

  private replace(c: Extract<EditCommand, { op: 'replace' }>, moments: MomentLookup): void {
    const clip = this.find(c.clip, 'clip')
    this.claim(clip)
    const moment = needMoment(c.moment, moments)
    const start = clip.t_start_us
    const before = clip.t_end_us - start
    const shot = shotRange(moment, c.duration_s === undefined ? before : microseconds(c.duration_s), c.from)
    const length = this.grid(start + shot.duration_us) - start
    const track = everyLayer(this.root()).find(x => x.layer.id === clip.id)!.track.id
    this.fitTexts(start, clip.t_end_us, start + length)
    this.call('delete_layers', { layer_ids: [clip.id, ...this.partners(clip)] })
    if (length > before) this.openRoom(clip.t_end_us, length - before)
    else if (length < before) this.closeRoom(clip.t_end_us, before - length)
    this.lay([{ moment, ...shot }], start, track)
  }

  private closeRoom(at: number, length: number): void {
    if (everyLayer(this.root()).some(({ layer }) => layer.t_start_us >= at)) this.call('shift_layers', { t_from_us: at, delta_us: -length })
  }

  /** Keep the texts of a clip inside its new end. */
  private fitTexts(start: number, oldEnd: number, newEnd: number): void {
    if (newEnd >= oldEnd) return
    for (const text of this.textsIn(start, oldEnd)) {
      if (text.t_end_us > oldEnd || text.t_end_us <= newEnd) continue
      this.claim(text)
      if (text.t_start_us >= newEnd) this.call('delete_layers', { layer_ids: [text.id] })
      else this.call('trim_layer', { layer_id: text.id, edge: 'out', t_edge_us: newEnd })
    }
  }

  private trim(c: Extract<EditCommand, { op: 'trim' }>): void {
    const clip = this.find(c.clip, 'clip')
    this.claim(clip)
    const length = clip.t_end_us - clip.t_start_us
    const head = this.grid(clip.t_start_us + microseconds(c.from_start_s)) - clip.t_start_us
    const newEnd = this.grid(clip.t_end_us - microseconds(c.from_end_s))
    const tail = clip.t_end_us - newEnd
    if (head + tail <= 0) throw new EditRefused('This trim removes nothing. Give from_start_s or from_end_s.')
    if (head + tail >= length) throw new EditRefused(`Clip ${c.clip} is only ${secondsOf(length)} s long. Use remove to delete it.`)
    this.fitTexts(clip.t_start_us, clip.t_end_us, clip.t_end_us - head - tail)
    if (tail > 0) {
      this.call('trim_layer', { layer_id: clip.id, edge: 'out', t_edge_us: newEnd })
      this.closeRoom(clip.t_end_us, tail)
    }
    if (head > 0) {
      const at = clip.t_start_us
      const texts = this.textsIn(at, at + head).map(l => ({ id: l.id, t: l.t_start_us }))
      this.call('trim_layer', { layer_id: clip.id, edge: 'in', t_edge_us: at + head })
      for (const { id, t } of texts) this.call('move_layers', { layer_ids: [id], t_start_us: t + head })
      this.closeRoom(at + head, head)
    }
  }
}

function needMoment(id: string, moments: MomentLookup): Moment {
  const moment = moments(id)
  if (!moment) throw new EditRefused(`No moment has the id "${id}". Use an id from search_footage.`)
  return moment
}

const planShots = (plan: CreativePlan, moments: MomentLookup) => plan.scenes.flatMap(scene => scene.shots.map(shot => {
  const moment = needMoment(shot.moment, moments)
  return { moment, ...shotRange(moment, microseconds(shot.duration_s), shot.from), text: shot.text }
}))

export function editorAdapter(deps: { actor: () => ActorHandle; client: string; provenance: Provenance }): EditorAdapter {
  const mine = (l: Layer) => deps.provenance.isMine(l.id, fingerprint(l))

  const rehearse = (work: (r: Rehearsal) => void, scope: Scope) => {
    const actor = deps.actor()
    const base = actor.snapshot()
    const rehearsal = new Rehearsal(actor.rehearse(), mine, scope)
    work(rehearsal)
    return { actor, base, rehearsal }
  }

  const commit = (title: string, work: (r: Rehearsal) => void, scope: Scope): EditOutcome => {
    const { actor, base, rehearsal } = rehearse(work, scope)
    const next = rehearsal.project()
    const layersOf = (p: Project) => new Map(everyLayer(rootOf(p)).map(({ layer }) => [layer.id, layer]))
    const before = layersOf(base)
    const after = layersOf(next)
    const added = [...after.keys()].filter(id => !before.has(id))
    const removed = [...before.keys()].filter(id => !after.has(id))
    const changed = [...after].filter(([id, l]) => before.has(id) && fingerprint(l) !== fingerprint(before.get(id)!)).map(([id]) => id)
    const wasMine = new Set([...before.values()].filter(mine).map(l => l.id))
    const checkpoint_id = actor.checkpoint(`Before: ${title}`, { kind: 'Agent', client: deps.client })
    try { actor.adopt(base, next, title, [...added, ...changed, ...removed], deps.client) }
    catch (e) { actor.deleteCheckpoint(checkpoint_id); throw e }
    const committed = layersOf(actor.snapshot())
    deps.provenance.remember([...added, ...changed.filter(id => wasMine.has(id))]
      .flatMap(id => committed.has(id) ? [{ id, fingerprint: fingerprint(committed.get(id)!) }] : []))
    const seen = (ids: string[], from: Map<string, Layer>) => ids.filter(id => from.get(id)!.params.kind !== 'Audio').length
    return { checkpoint_id, changes: { added: seen(added, after), removed: seen(removed, before), changed: seen(changed, after) } }
  }

  const runAll = (commands: readonly EditCommand[], moments: MomentLookup) => (r: Rehearsal) => {
    commands.forEach((command, i) => {
      try { r.run(command, moments) } catch (e) {
        if (e instanceof EditRefused) throw new EditRefused(`Command ${i + 1} (${command.op}): ${e.message} No command was applied.`)
        throw e
      }
    })
  }

  return {
    getProject: () => deps.actor().snapshot(),
    getTimeline() {
      const project = deps.actor().snapshot()
      const root = rootOf(project)
      const track = storyTrack(root)
      const layers = everyLayer(root)
      const texts = layers.filter(({ layer }) => layer.params.kind === 'Text').sort((a, b) => a.layer.t_start_us - b.layer.t_start_us)
      const clips = track ? visuals(track) : []
      const other = layers.filter(({ layer }) => layer.params.kind !== 'Text' && layer.params.kind !== 'Audio').length - clips.length
      return {
        width: root.width, height: root.height,
        length_s: secondsOf(Math.max(0, ...layers.map(({ layer }) => layer.t_end_us))),
        clips: clips.map(l => {
          const p = l.params as { media: string; src_in_us?: number }
          return { id: shortId(l.id), start_s: secondsOf(l.t_start_us), length_s: secondsOf(l.t_end_us - l.t_start_us),
            file: fileOf(project.media_pool[p.media]), from_s: secondsOf(p.src_in_us ?? 0), protected: !mine(l), locked: layerEditLock(l, track!) != null }
        }),
        texts: texts.map(({ layer }) => ({ id: shortId(layer.id), text: (layer.params as { content: string }).content,
          start_s: secondsOf(layer.t_start_us), length_s: secondsOf(layer.t_end_us - layer.t_start_us), protected: !mine(layer) })),
        other_layers: other,
      }
    },
    getSelection(layerIds) {
      const wanted = new Set(layerIds)
      return everyLayer(rootOf(deps.actor().snapshot())).filter(({ layer }) => wanted.has(layer.id) && layer.params.kind !== 'Audio').map(({ layer }) => shortId(layer.id))
    },
    previewPlan: (plan, moments) => plan.scenes.map(scene => ({
      purpose: scene.purpose,
      shots: scene.shots.map(shot => {
        const moment = needMoment(shot.moment, moments)
        const range = shotRange(moment, microseconds(shot.duration_s), shot.from)
        return { media_id: moment.media_id, label: moment.label, src_start_us: range.src_in_us, duration_us: range.duration_us, text: shot.text ?? null, why: shot.why }
      }),
    })),
    validateCommands: (commands, moments, scope) => { rehearse(runAll(commands, moments), scope) },
    executeCommands: (title, commands, moments, scope) => commit(title, runAll(commands, moments), scope),
    applyPlan: (plan, moments) => commit(plan.title, r => r.append(planShots(plan, moments)), { allowProtected: false }),
  }
}
