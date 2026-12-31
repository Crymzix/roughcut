import { createHash } from 'node:crypto'
import type { SoundBed } from '../creation/soundBeds'
import { layerEditLock } from '../../shared/layerLocks'
import type { CLIP_SOUNDS, CreativePlan, EditChanges, EditCommand, PlanSceneView } from '../../shared/assistant'
import type { CropPath, Retention } from '../creation/crop-path'
import { keyAt, type Steady } from '../creation/stabilize'
import type { ActorHandle } from '../state/actor'
import type { Animated, Composition, Layer, MediaItem, Project, Track } from '../state/model'
import { frameGrid, snapOnGrid } from '../state/snap'

/** A refused edit. The message goes to the model, so it says what to do. */
export class EditRefused extends Error {}

export interface Moment { media_id: string; label: string; src_start_us: number; src_end_us: number; best_us?: number }
export interface Music { media_id: string; label: string; length_us: number; beats_us: readonly number[] }
export interface Sources {
  moment(id: string): Moment | undefined
  /** By the short or the full media id. */
  music(id: string): Music | undefined
}

/** Where a layer was. `by` is the clip before a clip, and the clip under each other layer. */
export interface Place { id: string; start: number; end: number; by: string | null; clip: boolean }
/** The timeline that the app left. `moved`: the layers that the user had moved before that edit. An old record has no `places`. */
export interface ClipOrder { clips: string[]; moved: string[]; places?: Place[] }

export interface Provenance {
  /** True when the assistant made this layer and it still has the content that the assistant gave it. */
  isMine(layerId: string, fingerprint: string): boolean
  remember(layers: Array<{ id: string; fingerprint: string }>): void
  /** The clip orders that the assistant left behind, newest first. */
  orders(project: string): ClipOrder[]
  rememberOrder(project: string, order: ClipOrder): void
}

export interface Scope { allowProtected: boolean }
export interface ClipView { id: string; media_id: string; start_s: number; length_s: number; file: string; from_s: number; protected: boolean; locked: boolean }
export interface TimelineView {
  width: number; height: number; length_s: number
  clips: ClipView[]
  texts: Array<{ id: string; text: string; start_s: number; length_s: number; protected: boolean }>
  music: { file: string; start_s: number; length_s: number } | null
  other_layers: number
}
export interface EditOutcome { checkpoint_id: string; changes: EditChanges }

/** One shot of a finished cut, with exact times. `keep` names a clip of the timeline that stays as it is. */
/** New shots in the time of one clip. */
export interface Swap { clip: string; shots: CutShot[] }
export interface CutShot {
  keep: string | null
  /** The exact place, for a cut around clips that the user placed. */
  start_us?: number
  media_id: string
  src_in_us: number
  length_us: number
  /** The point of the picture that must stay visible, 0 to 1 from the top left. */
  focus?: { x: number; y: number }
  /** The same point over time, for a subject that moves. */
  path?: CropPath
  /** The way of the crop against the shake of the camera. It contains `focus` and `path`. */
  steady?: Steady
  /** How much of the subject the crop keeps. No value means that the app does not know the subject. */
  kept?: Retention
  /** A slow enlargement, for a photo. */
  zoom?: number
  brightness?: number
  look?: Look
  sound_db?: number
  /** The own sound does not play, because the sound of an earlier shot goes on here. */
  silent?: boolean
  /** Background sound from other footage, for a shot without its own sound. It belongs to the clip, so it moves and goes away with it. */
  bed?: SoundBed
  /** How long the sound goes on under the next shot. */
  linger_us?: number
  /** How long before its picture the sound of this shot starts. */
  lead_us?: number
  /** The picture of the shot before changes slowly into this one. */
  dissolve?: boolean
  /** Speech in this shot, with times from the start of the shot. */
  captions?: CaptionLine[]
}
/** Effects by kind. An effect that the look does not name goes away. */
export type Look = Partial<Record<(typeof LOOK_KINDS)[number], number>>
export const LOOK_KINDS = ['contrast', 'highlights', 'saturation'] as const
export interface CaptionLine { start_us: number; end_us: number; text: string; words?: ReadonlyArray<{ start_us: number; end_us: number; text: string }> }
export interface Cut {
  width: number
  height: number
  shots: CutShot[]
  music: { media_id: string; length_us: number; src_in_us: number; gain_db: number; duck: Array<{ start_us: number; end_us: number }> } | null
  fade_out_us: number
  title?: string | undefined
  /** The voice that tells the story. The other sound is lower under it. */
  narration?: ReadonlyArray<{ media_id: string; start_us: number; length_us: number }>
  /** The words of the story, for a video without a voice. */
  told?: readonly CaptionLine[]
}
/** The timelines of a project at one time, for a saved version. */
export type Cutting = Pick<Project, 'compositions' | 'root_id'>
export interface StoryClip { id: string; media_id: string; still: boolean; src_in_us: number; t_start_us: number; t_end_us: number; mine: boolean; locked: boolean
  /** The user gave this clip its place in time. */
  placed: boolean }

/** The only way from the assistant to the project. */
export interface EditorAdapter {
  getClips(): StoryClip[]
  /** The layers that the user made, changed or moved. */
  getEdited(): Set<string>
  recut(title: string, cut: Cut): EditOutcome
  /** Put other pictures in the place of one clip. Its length and all other layers stay the same. */
  swap(title: string, swaps: readonly Swap[]): EditOutcome
  /** The version that `recut` would make, without a change of the timeline. */
  draft(cut: Cut): Cutting
  /** Replace the captions that the app laid. The times are timeline times. */
  caption(title: string, lines: readonly CaptionLine[]): EditOutcome
  /** Give the clips that the app laid one look. The user's clips stay. */
  look(title: string, look: Look): EditOutcome
  /** Lay the words over the start, in place of the title that the app laid. No words: only take it away. */
  title(title: string, text: string): EditOutcome
  /** Change the level of the sound that the app laid. */
  level(title: string, delta_db: number): EditOutcome
  restore(title: string, cutting: Cutting): void
  /** Gives one clip a new crop and a correction of the shake, as an edit of the user. The clip can be in any composition. */
  frame(layerId: string, shot: Pick<CutShot, 'focus' | 'path' | 'steady'>): void
  getProject(): Project
  getTimeline(): TimelineView
  getSelection(layerIds: readonly string[]): string[]
  previewPlan(plan: CreativePlan, sources: Sources): PlanSceneView[]
  validateCommands(commands: readonly EditCommand[], sources: Sources, scope: Scope): void
  executeCommands(title: string, commands: readonly EditCommand[], sources: Sources, scope: Scope): EditOutcome
  applyPlan(plan: CreativePlan, sources: Sources): EditOutcome
}

/** Ids are UUIDv7: the start is a time, so clips made together share it. The end is random. */
export const shortId = (id: string): string => id.slice(-12)
const TEXT_WIDTH = 0.84
const SHORTEST_SHOT_US = 400_000
const MUSIC_FADE_US = 1_000_000
const QUIET_DB = -14
/** Each end of a shot is rounded to a microsecond, so its length can differ from the plan by this much. */
const ROUNDING_US = 2
const LAYERS_AT_ONCE = 50
const SOFT_EDGE_US = 60_000
const BED_EDGE_US = 300_000
const DISSOLVE_US = 400_000
const TITLE_US = 3_500_000
const TITLE_HEIGHT = 0.7
const DUCK_DB = -12
const DUCK_RAMP_US = 250_000
const secondsOf = (us: number) => Math.round(us / 10_000) / 100
const microseconds = (s: number) => Math.round(s * 1_000_000)

const rootOf = (p: Project): Composition => p.compositions[p.root_id]!
const isVoice = (l: Layer) => l.params.kind === 'Audio' && l.params.role === 'voiceover'
export const isMusic = (l: Layer) => l.params.kind === 'Audio' && l.params.role === 'music'
const isVisual = (l: Layer) => l.params.kind === 'VideoClip' || l.params.kind === 'ImageOverlay'
export const visuals = (t: Track) => t.layers.filter(isVisual).sort((a, b) => a.t_start_us - b.t_start_us)
export const everyLayer = (c: Composition) => c.tracks.flatMap(track => track.layers.map(layer => ({ layer, track })))

/** The track that tells the story: the one with the most video clips and pictures. */
export function storyTrack(c: Composition): Track | undefined {
  return c.tracks.filter(t => visuals(t).length).sort((a, b) => visuals(b).length - visuals(a).length)[0]
}

/** What the user can change on a layer, without its place in time: a ripple moves a clip and is not a manual edit. */
export function fingerprint(l: Layer): string {
  const body = JSON.stringify([l.label, l.enabled, l.params, l.effects, l.t_end_us - l.t_start_us])
  return createHash('sha256').update(body).digest('hex').slice(0, 32)
}

const clipOrder = (c: Composition) => everyLayer(c).map(x => x.layer).filter(isVisual).sort((a, b) => a.t_start_us - b.t_start_us).map(l => l.id)

/** The clips that changed their place among the others since `before`. When two clips change places, both count. */
export function outOfOrder(before: readonly string[], now: readonly string[]): Set<string> {
  const rank = new Map(before.map((id, i) => [id, i]))
  const seq = now.filter(id => rank.has(id))
  const at = seq.map(id => rank.get(id)!)
  const ending = at.map(() => 1)
  const starting = at.map(() => 1)
  for (let i = 0; i < at.length; i++) for (let j = 0; j < i; j++) if (at[j]! < at[i]!) ending[i] = Math.max(ending[i]!, ending[j]! + 1)
  for (let i = at.length - 1; i >= 0; i--) for (let j = i + 1; j < at.length; j++) if (at[j]! > at[i]!) starting[i] = Math.max(starting[i]!, starting[j]! + 1)
  const longest = Math.max(0, ...ending)
  const fits = at.map((_, i) => ending[i]! + starting[i]! - 1 === longest)
  const choices = new Map<number, number>()
  fits.forEach((ok, i) => { if (ok) choices.set(ending[i]!, (choices.get(ending[i]!) ?? 0) + 1) })
  return new Set(seq.filter((_, i) => !fits[i] || choices.get(ending[i]!)! > 1))
}

const GAP_TOLERANCE_US = 2000

/** The part of a clip that a transition shows after its cut. */
const borrowedIn = (c: Composition) => new Map(c.transitions.map(t => [t.from_layer, t.extended_us]))

function placesOf(c: Composition): Place[] {
  const track = storyTrack(c)
  const story = track ? visuals(track) : []
  const known = new Set(story.map(l => l.id))
  const borrowed = borrowedIn(c)
  const under = (l: Layer) => c.links.find(k => k.members.includes(l.id))?.members.find(m => known.has(m)) ?? story.find(s => l.t_start_us >= s.t_start_us && l.t_start_us < s.t_end_us)?.id ?? null
  return [...story.map((l, i) => ({ id: l.id, start: l.t_start_us, end: l.t_end_us - (borrowed.get(l.id) ?? 0), by: story[i - 1]?.id ?? null, clip: true })),
    ...everyLayer(c).filter(({ layer }) => !known.has(layer.id)).map(({ layer: l }) => ({ id: l.id, start: l.t_start_us, end: l.t_end_us, by: under(l), clip: false }))]
}

/** The layers that got a new place in time. A ripple moves a clip together with the clip before it, and does not count. */
export function newPlaces(before: readonly Place[], now: readonly Place[]): Set<string> {
  const were = new Map(before.map(p => [p.id, p]))
  const are = new Map(now.map(p => [p.id, p]))
  const gap = (p: Place, all: Map<string, Place>) => p.start - (p.by ? all.get(p.by)?.end ?? p.start : 0)
  return new Set(now.filter(p => {
    const was = were.get(p.id)
    if (!was || Math.abs(was.start - p.start) <= GAP_TOLERANCE_US) return false
    if (p.clip) return Math.abs(gap(p, are) - gap(was, were)) > GAP_TOLERANCE_US
    const [from, to] = [was.by && were.get(was.by), was.by && are.get(was.by)]
    return !from || !to || Math.abs((p.start - to.start) - (was.start - from.start)) > GAP_TOLERANCE_US
  }).map(p => p.id))
}

const fileOf = (item: MediaItem | undefined) => item?.label ?? item?.path_abs.split(/[\\/]/).at(-1) ?? ''

function shotRange(moment: Moment, durationUs: number, from: 'start' | 'middle' | 'end' | 'best'): { src_in_us: number; duration_us: number } {
  const room = moment.src_end_us - moment.src_start_us
  const duration_us = room > 0 ? Math.min(durationUs, room) : durationUs
  const spare = Math.max(0, room - duration_us)
  const before = from === 'start' ? 0 : from === 'end' ? spare
    : from === 'best' && moment.best_us !== undefined ? Math.min(spare, Math.max(0, Math.round(moment.best_us - moment.src_start_us - duration_us / 2))) : Math.round(spare / 2)
  return { src_in_us: moment.src_start_us + before, duration_us }
}

const captionsAt = (shot: CutShot, at: number): CaptionLine[] => (shot.captions ?? []).map(l => {
  const moved = <T extends { start_us: number; end_us: number }>(w: T): T => ({ ...w, start_us: at + w.start_us, end_us: at + w.end_us })
  return { ...moved(l), ...(l.words ? { words: l.words.map(moved) } : {}) }
})

/** One batch of edits on a private copy of the project. */
class Rehearsal {
  readonly touched = new Set<string>()
  readonly made = new Set<string>()
  /** A replaced clip is a new layer, but later commands of the batch still use the old id. */
  private readonly replacedBy = new Map<string, string>()

  constructor(private readonly actor: ActorHandle, private readonly mine: (l: Layer) => boolean, private readonly scope: Scope, private readonly within?: string) {}

  project(): Project { return this.actor.snapshot() }
  root(): Composition { return this.within ? this.project().compositions[this.within]! : rootOf(this.project()) }

  private call<T>(name: string, args: Record<string, unknown>): T {
    const answer = this.actor.mcpCall(name, JSON.stringify(args))
    if (!answer.ok) throw new EditRefused(answer.error.message)
    return answer.result.structuredContent as T
  }

  find(ref: string, what: 'clip' | 'text'): Layer {
    const fits = (l: Layer) => what === 'clip' ? isVisual(l) : l.params.kind === 'Text'
    let id = shortId(ref)
    while (this.replacedBy.has(id)) id = this.replacedBy.get(id)!
    const hits = everyLayer(this.root()).filter(({ layer }) => fits(layer) && shortId(layer.id) === id)
    if (hits.length !== 1) throw new EditRefused(`No ${what} has the id "${ref}". Call read_timeline for the current ids.`)
    return hits[0]!.layer
  }

  /** Refuse a content change on a clip that the user made, changed or locked. */
  private claim(layer: Layer): void {
    const owner = everyLayer(this.root()).find(x => x.layer.id === layer.id)!
    if (layerEditLock(layer, owner.track)) throw new EditRefused(`Clip ${shortId(layer.id)} is locked. Leave it unchanged.`)
    const partners = new Set(this.partners(layer))
    const whole = [layer, ...everyLayer(this.root()).map(x => x.layer).filter(l => partners.has(l.id))]
    if (!this.scope.allowProtected && whole.some(l => !this.made.has(l.id) && !this.mine(l))) {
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

  private placement(media: string): Record<string, number> | undefined {
    const root = this.root()
    const size = this.project().media_pool[media]?.metadata.video
    if (!size?.width || !size.height) return undefined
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
    if (!everyLayer(this.root()).some(({ layer }) => layer.t_start_us >= at)) return
    const beds = this.musicBeds().filter(l => l.t_start_us === at).map(l => l.id)
    this.call('shift_layers', { t_from_us: at, delta_us: length })
    for (const id of beds) this.call('move_layers', { layer_ids: [id], t_start_us: at })
  }

  /** The music that the assistant laid and the user did not change. */
  private musicBeds(): Layer[] {
    return everyLayer(this.root()).filter(({ layer, track }) => isMusic(layer) && !layerEditLock(layer, track) && (this.made.has(layer.id) || this.mine(layer))).map(x => x.layer)
  }

  private storyClips(): Layer[] {
    const track = storyTrack(this.root())
    return track ? visuals(track) : []
  }

  private patchSound(id: string, patch: Record<string, unknown>): void { this.call('update_layer_params', { layer_id: id, patch: { kind: 'Audio', ...patch } }) }

  setMusic(music: Music, sound: (typeof CLIP_SOUNDS)[number], at: number): void {
    this.removeMusic()
    const end = Math.max(at, ...this.storyClips().map(l => l.t_end_us))
    const stop = this.grid(Math.min(end, at + music.length_us))
    if (stop <= at) throw new EditRefused('There is no clip for the music to accompany.')
    const { layers } = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: [{ track_id: this.newTrack(), t_start_us: at, t_end_us: stop,
      content: { kind: 'audio', media_id: music.media_id, src_in_us: 0, role: 'music' } }] })
    const id = layers[0]!.layer_id
    this.made.add(id)
    this.patchSound(id, { fade_out_us: Math.min(MUSIC_FADE_US, Math.floor((stop - at) / 2)), gain_db: sound === 'keep' ? QUIET_DB : 0 })
    for (const clip of this.storyClips()) {
      if (clip.t_end_us <= at || clip.t_start_us >= stop) continue
      for (const partner of this.soundOf(clip)) this.patchSound(partner.id, { mute: sound === 'mute', gain_db: sound === 'quiet' ? QUIET_DB : 0 })
    }
  }

  /** The sound layers of a clip that the assistant may change. */
  private soundOf(clip: Layer): Layer[] {
    const ids = new Set(this.partners(clip))
    return everyLayer(this.root()).filter(({ layer, track }) => ids.has(layer.id) && layer.params.kind === 'Audio' && !layerEditLock(layer, track)
      && (this.scope.allowProtected || this.made.has(layer.id) || this.mine(layer))).map(x => x.layer)
  }

  private removeMusic(): void {
    const old = everyLayer(this.root()).map(x => x.layer).filter(isMusic)
    for (const l of old) this.claim(l)
    if (old.length) this.call('delete_layers', { layer_ids: old.map(l => l.id) })
  }

  /** A new clip under the music gets the sound level of the clips around it. */
  private matchSound(ids: readonly string[]): void {
    if (!everyLayer(this.root()).some(({ layer }) => isMusic(layer))) return
    const clips = this.storyClips()
    const model = clips.filter(c => !ids.includes(c.id)).flatMap(c => this.soundOf(c))[0]?.params
    if (model?.kind !== 'Audio' || model.gain_db.mode !== 'Static') return
    for (const clip of clips.filter(c => ids.includes(c.id))) for (const s of this.soundOf(clip)) this.patchSound(s.id, { mute: model.mute, gain_db: model.gain_db.value })
  }

  /** Make the music end with the last clip, as far as the sound file goes. */
  fitMusic(): void {
    const end = Math.max(0, ...this.storyClips().map(l => l.t_end_us))
    for (const bed of this.musicBeds()) {
      const p = bed.params
      if (p.kind !== 'Audio' || end <= bed.t_start_us) continue
      const length = this.project().media_pool[p.media]?.metadata.duration_us ?? 0
      const stop = this.grid(Math.min(end, bed.t_start_us + length - p.src_in_us))
      if (stop !== bed.t_end_us) this.call('trim_layer', { layer_id: bed.id, edge: 'out', t_edge_us: stop })
    }
  }

  private cutToBeat(sources: Sources): void {
    const bed = everyLayer(this.root()).map(x => x.layer).find(isMusic)
    if (bed?.params.kind !== 'Audio') throw new EditRefused('There is no music on the timeline. Use set_music first.')
    const { media, src_in_us } = bed.params
    const beats = needMusic(media, sources).beats_us.map(b => b - src_in_us + bed.t_start_us)
    if (!beats.length) throw new EditRefused('This sound file has no clear beat.')
    for (const { id } of this.storyClips()) {
      const { layer, track } = everyLayer(this.root()).find(x => x.layer.id === id)!
      if (layerEditLock(layer, track) || !(this.scope.allowProtected || this.made.has(id) || this.mine(layer))) continue
      const beat = beats.findLast(b => b <= layer.t_end_us && b - layer.t_start_us >= SHORTEST_SHOT_US)
      const cut = beat === undefined ? 0 : layer.t_end_us - this.grid(beat)
      if (cut > 0) this.trim({ op: 'trim', clip: id, from_start_s: 0, from_end_s: cut / 1e6 })
    }
  }

  private place(shots: Array<{ moment: Moment; src_in_us: number; start: number; end: number }>, trackId: string): string[] {
    const ids: string[] = []
    for (let i = 0; i < shots.length; i += LAYERS_AT_ONCE) {
      const layers = shots.slice(i, i + LAYERS_AT_ONCE).map(({ moment, src_in_us, start, end }) => {
        const media = this.project().media_pool[moment.media_id]
        const image = media?.kind === 'Image'
        const over = src_in_us + end - start - (media?.metadata.duration_us ?? Infinity)
        return { track_id: trackId, t_start_us: start, t_end_us: end, transform: this.placement(moment.media_id),
          content: image ? { kind: 'image', media_id: moment.media_id } : { kind: 'video', media_id: moment.media_id, src_in_us: over > 0 && over <= ROUNDING_US ? src_in_us - over : src_in_us } }
      })
      const placed = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers })
      ids.push(...placed.layers.map(l => l.layer_id))
    }
    for (const id of ids) this.made.add(id)
    const root = this.root()
    for (const l of root.links) if (l.members.some(m => ids.includes(m))) for (const m of l.members) this.made.add(m)
    this.matchSound(ids)
    return ids
  }

  /** Lay a finished cut. Clips in `keep` stay with their look, their sound and their texts, but they can move. */
  recut(cut: Cut): void {
    const canvas = this.root()
    const reshaped = canvas.width !== cut.width || canvas.height !== cut.height
    if (reshaped) this.call('update_composition', { patch: { width: cut.width, height: cut.height } })
    const kept = new Set(cut.shots.flatMap(s => s.keep ? [s.keep] : []))
    const pinned = new Set(cut.shots.flatMap(s => s.keep && s.start_us === this.layer(s.keep).t_start_us ? [s.keep] : []))
    const track = storyTrack(this.root())
    const old = this.storyClips().filter(l => !kept.has(l.id))
    for (const l of old) this.claim(l)
    const beds = this.musicBeds()
    const titles = everyLayer(this.root()).map(x => x.layer).filter(l => l.params.kind === 'Text' && this.mine(l)
      && !this.storyClips().some(c => kept.has(c.id) && l.t_start_us >= c.t_start_us && l.t_start_us < c.t_end_us))
    const voices = everyLayer(this.root()).map(x => x.layer).filter(l => isVoice(l) && this.mine(l))
    const gone = [...old.flatMap(l => [l.id, ...this.partners(l)]), ...[...beds, ...titles, ...voices].map(l => l.id)]
    const riders = new Map(this.storyClips().filter(l => kept.has(l.id) && !pinned.has(l.id)).map(l => [l.id, this.textsIn(l.t_start_us, l.t_end_us).map(t => t.id)]))
    if (gone.length) this.call('delete_layers', { layer_ids: gone })
    let far = Math.max(0, ...everyLayer(this.root()).map(({ layer }) => layer.t_end_us)) + cut.shots.reduce((n, s) => n + s.length_us, 0) + 1_000_000
    for (const [id, texts] of riders) {
      const l = this.layer(id)
      this.call('move_layers', { layer_ids: [id, ...texts], t_start_us: this.grid(far) })
      far += l.t_end_us - l.t_start_us + 1_000_000
    }
    const home = track && this.root().tracks.some(t => t.id === track.id && !t.locked) ? track.id
      : this.root().tracks.find(t => !t.locked && t.layers.length === 0 && t.role !== 'AudioA' && t.role !== 'AudioB' && t.role !== 'Caption')?.id ?? this.newTrack()
    let total = 0
    let t = 0
    const spans = cut.shots.map(s => {
      if (s.start_us !== undefined) t = total = s.start_us
      total += s.length_us
      const start = t
      t = this.grid(total)
      return { ...s, start, end: t }
    })
    const fresh = spans.filter(s => !s.keep)
    for (const s of spans) if (s.keep && !pinned.has(s.keep)) this.call('move_layers', { layer_ids: [s.keep, ...riders.get(s.keep) ?? []], t_start_us: s.start })
    const ids = this.place(fresh.map(s => ({ moment: { media_id: s.media_id, label: '', src_start_us: 0, src_end_us: 0 }, src_in_us: s.src_in_us, start: s.start, end: s.end })), home)
    fresh.forEach((s, i) => { this.dress(ids[i]!, s) })
    this.bed(fresh.flatMap((s, i) => s.bed ? [{ id: ids[i]!, bed: s.bed }] : []))
    if (reshaped) for (const id of kept) this.reframe(id)
    const last = this.storyClips().at(-1)
    if (last && this.made.has(last.id) && cut.fade_out_us) this.call('update_layer_params', { layer_id: last.id, patch: { kind: last.params.kind, fade_out_us: Math.min(cut.fade_out_us, Math.floor((last.t_end_us - last.t_start_us) / 2)) } })
    if (cut.music && !everyLayer(this.root()).some(({ layer }) => isMusic(layer))) this.layBed(cut.music, t, cut.fade_out_us)
    if (cut.narration?.length) this.narrate(cut.narration, t)
    this.caption([...cut.told ?? [], ...spans.flatMap(s => captionsAt(s, s.start))])
    if (cut.title) this.title(cut.title)
    fresh.forEach((s, i) => {
      if (s.linger_us) this.lingers.set(ids[i]!, s.linger_us)
      if (s.lead_us) this.leads.set(ids[i]!, s.lead_us)
    })
    const story = this.storyClips()
    fresh.forEach((s, i) => {
      const at = story.findIndex(l => l.id === ids[i])
      if (s.dissolve && at > 0) this.join(story[at - 1]!, story[at]!, DISSOLVE_US)
    })
  }

  look(look: Look): void {
    for (const clip of this.storyClips()) {
      if (!this.made.has(clip.id) && !this.mine(clip)) continue
      const owner = everyLayer(this.root()).find(x => x.layer.id === clip.id)!
      if (!layerEditLock(clip, owner.track)) this.wear(clip.id, look)
    }
  }

  private wear(id: string, look: Look): void {
    for (const e of this.layer(id).effects) if (LOOK_KINDS.some(k => k === e.kind)) this.call('delete_effect', { layer_id: id, effect_id: e.id })
    for (const kind of LOOK_KINDS) if (look[kind]) this.call('add_effect', { layer_id: id, kind, params: { amount: look[kind] } })
  }

  title(text: string): void {
    const titles = everyLayer(this.root()).map(x => x.layer).filter(l => l.params.kind === 'Text' && l.params.graphic_role === 'title' && l.t_start_us === 0)
    const old = titles.filter(l => this.made.has(l.id) || this.mine(l))
    if (old.length) this.call('delete_layers', { layer_ids: old.map(l => l.id) })
    if (!text || old.length < titles.length) return
    const end = this.grid(Math.min(TITLE_US, Math.max(0, ...this.storyClips().map(l => l.t_end_us))))
    for (const id of this.addTexts([{ text, start: 0, end }])) {
      this.call('update_layer_params', { layer_id: id, patch: { kind: 'Text', y: Math.round(this.root().height * TITLE_HEIGHT), intro: 'FadeIn', outro: 'FadeOut' } })
    }
  }

  /** How long the sound of a clip goes on under the next one, for clips of this batch. */
  private readonly lingers = new Map<string, number>()
  /** How long before its picture the sound of a clip starts. */
  private readonly leads = new Map<string, number>()
  /** The clips of the app at the start of the batch. A change of the app in the batch does not make them the user's. */
  private before = new Set<string>()
  private joins: Array<{ from: string; to: string; duration_us: number }> = []

  /** An extended clip gets in the way of an edit at its cut, so the cuts are hard during a batch. A manual trim of a picture leaves its long sound behind. */
  hardenCuts(): void {
    this.before = new Set(everyLayer(this.root()).filter(({ layer }) => this.mine(layer)).map(({ layer }) => layer.id))
    const layers = new Map(everyLayer(this.root()).map(({ layer }) => [layer.id, layer]))
    for (const t of this.root().transitions) {
      const [from, to] = [layers.get(t.from_layer), layers.get(t.to_layer)]
      if (t.kind.kind !== 'Crossfade' || t.extended_us !== t.duration_us || !from || !to || !this.mine(from) || !this.mine(to)) continue
      // The removal of a picture change also removes the one of its sound.
      this.actor.mcpCall('delete_transition', JSON.stringify({ transition_id: t.id }))
      this.made.add(from.id)
      this.joins.push({ from: from.id, to: to.id, duration_us: t.duration_us })
    }
    for (const clip of this.storyClips()) for (const sound of this.soundOf(clip)) {
      if (!this.made.has(sound.id) && !this.mine(sound)) continue
      if (sound.t_end_us > clip.t_end_us) this.trimSound(sound.id, 'out', clip.t_end_us)
      const lead = clip.t_start_us - sound.t_start_us
      if (lead <= 0 || !this.trimSound(sound.id, 'in', clip.t_start_us)) continue
      this.leads.set(clip.id, lead)
      this.patchSound(sound.id, { fade_in_us: SOFT_EDGE_US })
    }
  }

  private trimSound(id: string, edge: 'in' | 'out', t_edge_us: number): boolean {
    const { ok } = this.actor.mcpCall('trim_layer', JSON.stringify({ layer_id: id, edge, t_edge_us, escape_link: true }))
    if (ok) this.made.add(id)
    return ok
  }

  /** An early sound has its own track, so a later edit of its neighbors never meets it. */
  private startEarly(clip: Layer, lead_us: number): void {
    const [sound] = this.soundOf(clip)
    const at = this.grid(clip.t_start_us - lead_us)
    if (!sound || at <= 0 || sound.t_start_us !== clip.t_start_us || (sound.params.kind === 'Audio' && (sound.params.mute || sound.params.src_in_us < lead_us))) return
    const { track } = everyLayer(this.root()).find(x => x.layer.id === sound.id)!
    if (track.layers.length > 1) this.call('move_layers', { layer_ids: [sound.id], track_id: 'spawn', escape_link: true })
    if (this.trimSound(sound.id, 'in', at)) this.patchSound(sound.id, { fade_in_us: lead_us })
  }

  /** The slow changes of picture and sound come back, together with the new ones of this batch. */
  softenCuts(): void {
    const story = this.storyClips()
    const own = (l: Layer) => this.made.has(l.id) || this.before.has(l.id) || this.mine(l)
    const now = (id: string) => this.follows.get(id) ?? id
    const was = new Map(this.joins.map(j => [`${now(j.from)} ${now(j.to)}`, j.duration_us]))
    for (const [i, to] of story.entries()) {
      const from = story[i - 1]
      if (!from || !own(from) || !own(to)) continue
      const picture = was.get(`${from.id} ${to.id}`)
      if (picture && from.t_end_us === to.t_start_us) this.join(from, to, picture)
      const [a, b] = [this.soundOf(from)[0], this.soundOf(to)[0]]
      if (!a || !b || a.t_end_us !== b.t_start_us || !own(a) || !own(b) || [a, b].some(l => l.params.kind === 'Audio' && l.params.mute)) continue
      const sound = was.get(`${a.id} ${b.id}`) ?? this.lingers.get(from.id)
      if (sound) this.join(a, b, sound)
    }
    for (const [id, lead] of this.leads) {
      const clip = story.find(l => l.id === now(id))
      if (clip && this.soundOf(clip).every(own)) this.startEarly(this.layer(clip.id), lead)
    }
  }

  /** A new clip that took the place of an old one, and the same for its sound. */
  private readonly follows = new Map<string, string>()

  /** Without enough footage after the cut, the cut stays hard. */
  private join(from: Layer, to: Layer, duration_us: number): void {
    const most = Math.min(...[from, to].map(l => Math.floor((l.t_end_us - l.t_start_us) / 2)))
    this.actor.mcpCall('add_transition', JSON.stringify({ from_layer_id: from.id, to_layer_id: to.id, duration_us: this.grid(Math.min(duration_us, most)), placement: 'extend', audio: 'none' }))
  }

  /** Lay captions in place of the ones that the app laid. A caption that the user changed stays. */
  caption(lines: readonly CaptionLine[], from = 0, to = Infinity): void {
    const inside = (l: { t_start_us: number; t_end_us: number }) => l.t_start_us < to && l.t_end_us > from
    const now = () => this.root().tracks.filter(t => t.role === 'Caption').flatMap(track => track.layers.filter(inside).map(layer => ({ layer, track })))
    const old = now().filter(({ layer, track }) => !layerEditLock(layer, track) && (this.made.has(layer.id) || this.mine(layer)))
    if (old.length) this.call('delete_layers', { layer_ids: old.map(o => o.layer.id) })
    const stay = now().map(o => o.layer)
    const segments = lines.map(l => ({ text: l.text, t_start_us: this.grid(l.start_us), t_end_us: this.grid(l.end_us), words: (l.words ?? []).map(w => ({ text: w.text, t_start_us: Math.round(w.start_us), t_end_us: Math.round(w.end_us) })) }))
      .filter(s => s.t_end_us > s.t_start_us && !stay.some(l => l.t_start_us < s.t_end_us && l.t_end_us > s.t_start_us))
    if (!segments.length) return
    const { cue_layer_ids } = this.call<{ cue_layer_ids: string[] }>('apply_transcripts', { transcripts: (['exact', 'none'] as const).map(word_timing => ({ word_timing, segments: segments.filter(s => (s.words.length > 0) === (word_timing === 'exact')) })).filter(t => t.segments.length) })
    for (const id of cue_layer_ids) this.made.add(id)
  }

  private bed(list: ReadonlyArray<{ id: string; bed: SoundBed }>): void {
    if (!list.length) return
    const spans = list.map(({ id, bed }) => { const l = this.layer(id); return { id, bed, start: l.t_start_us, end: Math.min(l.t_end_us, this.grid(l.t_start_us + bed.length_us)) } })
    const track_id = this.newTrack()
    for (let i = 0; i < spans.length; i += LAYERS_AT_ONCE) {
      const part = spans.slice(i, i + LAYERS_AT_ONCE)
      const { layers } = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: part.map(({ bed, start, end }) => ({ track_id, t_start_us: start, t_end_us: end, content: { kind: 'audio', media_id: bed.media_id, src_in_us: bed.src_in_us, role: 'sfx' } })) })
      part.forEach(({ id, bed, start, end }, n) => {
        const { layer_id } = layers[n]!
        this.made.add(layer_id)
        const edge = Math.min(BED_EDGE_US, Math.floor((end - start) / 4))
        this.patchSound(layer_id, { gain_db: bed.gain_db, fade_in_us: bed.fade_in ? edge : 0, fade_out_us: bed.fade_out ? edge : 0 })
        this.call('create_link', { layer_ids: [id, ...this.partners(this.layer(id)), layer_id], reassign: true })
      })
    }
  }

  private layBed(music: NonNullable<Cut['music']>, end: number, fade: number): void {
    const stop = this.grid(Math.min(end, music.length_us - music.src_in_us))
    if (stop <= 0) return
    const { layers } = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: [{ track_id: this.newTrack(), t_start_us: 0, t_end_us: stop,
      content: { kind: 'audio', media_id: music.media_id, src_in_us: music.src_in_us, role: 'music' } }] })
    const id = layers[0]!.layer_id
    this.made.add(id)
    this.patchSound(id, { fade_out_us: Math.min(Math.max(fade, MUSIC_FADE_US), Math.floor(stop / 2)), gain_db: music.gain_db })
    this.duck(this.layer(id), music.gain_db, music.duck)
  }

  /** Lowers a sound under each span, with a short slope before and after it. */
  private duck(l: Layer, gain_db: number, under: ReadonlyArray<{ start_us: number; end_us: number }>): void {
    const [from, stop] = [l.t_start_us, l.t_end_us]
    const spans = under.filter(d => d.start_us < stop && d.end_us > from && d.end_us > d.start_us)
    if (!spans.length) return
    const keys = new Map<number, number>()
    for (const { start_us, end_us } of spans) {
      const before = this.grid(Math.max(from, start_us - DUCK_RAMP_US))
      const after = this.grid(Math.min(stop, end_us + DUCK_RAMP_US))
      if (!keys.has(before)) keys.set(before, gain_db)
      keys.set(this.grid(Math.max(from, start_us)), gain_db + DUCK_DB)
      keys.set(this.grid(Math.min(stop, end_us)), gain_db + DUCK_DB)
      if (after < stop) keys.set(after, gain_db)
    }
    this.call('set_param_track', { layer_id: l.id, param_key: 'gain_db', track: { mode: 'Keyframed', value: [...keys].sort((a, b) => a[0] - b[0]).map(([t_us, value]) => ({ t_us, value })) } })
  }

  /** Lays the voice of the story, and lowers the sound of the shots under it. The music already knows the voice. A voice that the user moved stays where it is. */
  private narrate(list: NonNullable<Cut['narration']>, end: number): void {
    const moved = new Set(everyLayer(this.root()).flatMap(({ layer: l }) => isVoice(l) && l.params.kind === 'Audio' ? [l.params.media] : []))
    const spans = list.map(v => ({ ...v, start: this.grid(v.start_us), stop: Math.min(end, this.grid(v.start_us + v.length_us)) })).filter(v => v.stop > v.start && !moved.has(v.media_id))
    if (!spans.length) return
    const track_id = this.newTrack()
    const { layers } = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: spans.map(v => ({ track_id, t_start_us: v.start, t_end_us: v.stop, content: { kind: 'audio', media_id: v.media_id, src_in_us: 0, role: 'voiceover' } })) })
    for (const { layer_id } of layers) this.made.add(layer_id)
    const under = spans.map(v => ({ start_us: v.start, end_us: v.stop }))
    for (const { layer: l, track } of everyLayer(this.root())) {
      if (l.params.kind !== 'Audio' || isVoice(l) || isMusic(l) || l.params.mute || l.params.gain_db.mode !== 'Static' || layerEditLock(l, track) || !(this.made.has(l.id) || this.mine(l))) continue
      this.duck(l, l.params.gain_db.value, under)
    }
  }

  private layer(id: string): Layer { return everyLayer(this.root()).find(x => x.layer.id === id)!.layer }

  private reframe(id: string, focus = { x: 0.5, y: 0.5 }): void {
    const { params } = this.layer(id)
    if (params.kind !== 'VideoClip' && params.kind !== 'ImageOverlay') return
    const root = this.root()
    const size = this.project().media_pool[params.media]?.metadata.video
    if (!size?.width || !size.height) return
    const scale = Math.max(root.width / size.width, root.height / size.height)
    const { x, y } = this.crop(size.width * scale, size.height * scale, focus)
    this.call('update_layer_params', { layer_id: id, patch: { kind: params.kind, scale_x: scale, scale_y: scale, x, y, ...(params.transform.rotation_deg.mode === 'Keyframed' ? { rotation_deg: 0 } : {}) } })
  }

  /** The place of a picture of this size on the canvas that shows `focus`, without an empty edge. */
  private crop(width: number, height: number, focus: { x: number; y: number }): { x: number; y: number } {
    const root = this.root()
    const place = (canvas: number, picture: number, f: number) => {
      const spare = Math.max(0, (picture - canvas) / 2)
      return Math.round(canvas / 2 + Math.min(spare, Math.max(-spare, (0.5 - f) * picture)))
    }
    return { x: place(root.width, width, focus.x), y: place(root.height, height, focus.y) }
  }

  private pan(id: string, { ease, keys }: CropPath): void {
    const l = this.layer(id)
    const size = l.params.kind === 'VideoClip' ? this.project().media_pool[l.params.media]?.metadata.video : undefined
    if (!size?.width || !size.height) return
    const root = this.root()
    const scale = Math.max(root.width / size.width, root.height / size.height)
    const end = this.lastFrame(l)
    const spots = new Map(keys.map(k => [Math.min(end, this.grid(l.t_start_us + k.t_us)), this.crop(size.width! * scale, size.height! * scale, k)]))
    for (const axis of ['x', 'y'] as const) {
      const value = [...spots].map(([t_us, p], i) => ({ t_us, value: p[axis], ...(i < spots.size - 1 ? { easing: { preset: ease } } : {}) }))
      if (value.some(k => k.value !== value[0]!.value)) this.call('set_param_track', { layer_id: id, param_key: axis, track: { mode: 'Keyframed', value } })
    }
  }

  /** Moves the picture against the shake of the camera, with keys that the user can change. */
  private hold(id: string, { zoom, ...ways }: Steady): void {
    const l = this.layer(id)
    const size = l.params.kind === 'VideoClip' ? this.project().media_pool[l.params.media]?.metadata.video : undefined
    if (!size?.width || !size.height) return
    const { width, height } = this.root()
    const scale = Math.max(width / size.width, height / size.height) * zoom
    this.call('update_layer_params', { layer_id: id, patch: { kind: 'VideoClip', scale_x: scale, scale_y: scale } })
    const end = this.lastFrame(l)
    const { turn } = ways
    // The picture turns around its own middle, so the place of the picture follows each turn.
    const placeAt = (t_us: number) => {
      const [a, x, y] = [turn ? keyAt(turn, t_us) : 0, (0.5 - keyAt(ways.x, t_us)) * size.width! * scale, (0.5 - keyAt(ways.y, t_us)) * size.height! * scale]
      return { x: width / 2 + x * Math.cos(a) - y * Math.sin(a), y: height / 2 + x * Math.sin(a) + y * Math.cos(a), rotation_deg: a * 180 / Math.PI }
    }
    const all = turn && [...new Set([...ways.x, ...ways.y, ...turn].map(k => k.t_us))].sort((a, b) => a - b)
    const tracks = { x: all ?? ways.x.map(k => k.t_us), y: all ?? ways.y.map(k => k.t_us), ...(turn ? { rotation_deg: turn.map(k => k.t_us) } : {}) }
    for (const [param_key, times] of Object.entries(tracks) as Array<['x' | 'y' | 'rotation_deg', number[]]>) {
      const digits = param_key === 'rotation_deg' ? 1000 : 100
      const keys = new Map(times.map(t => [Math.min(end, this.grid(l.t_start_us + t)), Math.round(placeAt(t)[param_key] * digits) / digits]))
      const value = [...keys].map(([t_us, v]) => ({ t_us, value: v }))
      if (value.some(k => k.value !== value[0]!.value)) this.call('set_param_track', { layer_id: id, param_key, track: { mode: 'Keyframed', value } })
      else this.call('update_layer_params', { layer_id: id, patch: { kind: 'VideoClip', [param_key]: value[0]!.value } })
    }
  }

  private lastFrame(l: Layer): number { return this.grid(l.t_end_us - 1e6 * this.root().fps.den / this.root().fps.num) }

  /** The tracks of a clip with a new crop. An earlier turn or movement goes away. */
  frame(id: string, shot: Pick<CutShot, 'focus' | 'path' | 'steady'>): Array<[string, Animated<number>]> {
    this.call('update_layer_params', { layer_id: id, patch: { kind: 'VideoClip', rotation_deg: 0, anchor_x: 0.5, anchor_y: 0.5 } })
    this.fit(id, { ...shot, focus: shot.focus ?? { x: 0.5, y: 0.5 } })
    const { params } = this.layer(id)
    if (params.kind !== 'VideoClip' || params.transform.position.mode !== 'XY') throw new EditRefused('This clip follows a path.')
    const { position, scale_x, scale_y, rotation_deg, anchor_x, anchor_y } = params.transform
    return Object.entries({ x: position.x, y: position.y, scale_x, scale_y, rotation_deg, anchor_x, anchor_y })
  }

  private fit(id: string, shot: Pick<CutShot, 'focus' | 'path' | 'steady'>): void {
    if (shot.focus) this.reframe(id, shot.focus)
    if (shot.steady) this.hold(id, shot.steady)
    else if (shot.path) this.pan(id, shot.path)
  }

  private dress(id: string, shot: CutShot): void {
    this.fit(id, shot)
    const l = this.layer(id)
    if (shot.zoom && l.params.kind === 'ImageOverlay' && l.params.transform.scale_x.mode === 'Static') {
      const scale = l.params.transform.scale_x.value
      const keys = [{ t_us: l.t_start_us, value: scale }, { t_us: this.lastFrame(l), value: scale * shot.zoom }]
      if (keys[1]!.t_us > keys[0]!.t_us) this.call('set_param_track', { layer_id: id, param_key: 'scale_x', track: { mode: 'Keyframed', value: keys } })
    }
    if (shot.look) this.wear(id, shot.look)
    if (shot.brightness) this.call('add_effect', { layer_id: id, kind: 'brightness', params: { amount: shot.brightness } })
    for (const sound of this.soundOf(l)) {
      const edge = Math.min(SOFT_EDGE_US, Math.floor((l.t_end_us - l.t_start_us) / 4))
      this.patchSound(sound.id, { fade_in_us: edge, fade_out_us: edge, ...(shot.sound_db === undefined ? {} : { gain_db: shot.sound_db }), ...(shot.silent ? { mute: true } : {}) })
    }
  }

  /** The sound of an earlier shot that plays here in place of the own sound. Another picture does not end it. */
  private goesOnUnder(clip: Layer): SoundBed | null {
    const own = this.soundOf(clip)
    const partners = new Set(this.partners(clip))
    const p = everyLayer(this.root()).map(x => x.layer).find(l => partners.has(l.id) && l.params.kind === 'Audio' && l.params.role === 'sfx')?.params
    if (p?.kind !== 'Audio' || p.gain_db.mode !== 'Static' || !own.some(l => l.params.kind === 'Audio' && l.params.mute)) return null
    return { media_id: p.media, src_in_us: p.src_in_us, length_us: p.src_out_us - p.src_in_us, gain_db: p.gain_db.value, fade_in: p.fade_in_us > 0, fade_out: p.fade_out_us > 0 }
  }

  swap(ref: string, shots: readonly CutShot[]): void {
    const clip = this.find(ref, 'clip')
    this.claim(clip)
    const track = everyLayer(this.root()).find(x => x.layer.id === clip.id)!.track.id
    const sound = this.soundOf(clip)[0]?.id
    const goesOn = shots.length === 1 ? this.goesOnUnder(clip) : null
    this.call('delete_layers', { layer_ids: [clip.id, ...this.partners(clip)] })
    let t = clip.t_start_us
    const spans = shots.map((shot, i) => {
      const start = t
      t = i === shots.length - 1 ? clip.t_end_us : this.grid(t + shot.length_us)
      return { shot, start, end: t }
    })
    const ids = this.place(spans.map(({ shot, start, end }) => ({ moment: { media_id: shot.media_id, label: '', src_start_us: 0, src_end_us: 0 }, src_in_us: shot.src_in_us, start, end })), track)
    const look = Object.fromEntries(clip.effects.flatMap(e => LOOK_KINDS.some(k => k === e.kind) && e.params.amount?.mode === 'Static' ? [[e.kind, e.params.amount.value]] : []))
    spans.forEach(({ shot }, i) => { this.dress(ids[i]!, { ...shot, look, ...(goesOn ? { silent: true } : {}) }) })
    this.bed(spans.flatMap(({ shot }, i) => goesOn ?? shot.bed ? [{ id: ids[i]!, bed: (goesOn ?? shot.bed)! }] : []))
    if (ids.length === 1) {
      this.follows.set(clip.id, ids[0]!)
      const next = this.soundOf(this.layer(ids[0]!))[0]?.id
      if (sound && next) this.follows.set(sound, next)
    }
    if (shots.some(s => s.captions)) this.caption(spans.flatMap(({ shot, start }) => captionsAt(shot, start)), clip.t_start_us, clip.t_end_us)
  }

  level(delta: number): void {
    for (const { layer, track } of everyLayer(this.root())) {
      const p = layer.params
      if (p.kind !== 'Audio' || p.mute || layerEditLock(layer, track) || !this.mine(layer)) continue
      if (p.gain_db.mode === 'Static') { this.patchSound(layer.id, { gain_db: Math.max(-60, Math.min(24, p.gain_db.value + delta)) }); continue }
      this.call('set_param_track', { layer_id: layer.id, param_key: 'gain_db', track: { mode: 'Keyframed', value: p.gain_db.value.map(k => ({ t_us: layer.t_start_us + k.t_us, value: k.value + delta })) } })
    }
  }

  private newTrack(): string { return this.call<{ track_id: string }>('add_track', {}).track_id }

  private addTexts(texts: Array<{ text: string; start: number; end: number }>): string[] {
    const ids: string[] = []
    if (!texts.length) return ids
    const free = this.root().tracks.find(t => !t.locked && t.layers.length > 0 && t.layers.every(l => l.params.kind === 'Text')
      && texts.every(n => t.layers.every(l => l.t_end_us <= n.start || l.t_start_us >= n.end)))
    const track_id = free?.id ?? this.newTrack()
    for (let i = 0; i < texts.length; i += LAYERS_AT_ONCE) {
      const placed = this.call<{ layers: Array<{ layer_id: string }> }>('add_layers', { layers: texts.slice(i, i + LAYERS_AT_ONCE).map(t => (
        { track_id, t_start_us: t.start, t_end_us: t.end, content: { kind: 'text', content: t.text, graphic_role: 'title' } })) })
      for (const { layer_id } of placed.layers) {
        this.made.add(layer_id)
        ids.push(layer_id)
        this.call('update_layer_params', { layer_id, patch: { kind: 'Text', box_w: Math.round(this.root().width * TEXT_WIDTH), align: 'Center' } })
      }
    }
    return ids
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

  append(shots: Parameters<Rehearsal['lay']>[0]): number {
    const track = storyTrack(this.root()) ?? this.root().tracks.find(t => !t.locked && t.layers.length === 0)
    const end = Math.max(0, ...everyLayer(this.root()).map(({ layer }) => layer.t_end_us))
    this.lay(shots, end, track && !track.locked ? track.id : this.newTrack())
    return end
  }

  run(command: EditCommand, sources: Sources): void {
    switch (command.op) {
      case 'remove': return this.remove(this.find(command.clip, 'clip'))
      case 'replace': return this.replace(command, sources)
      case 'insert': {
        const at = this.landing(command.after)
        const moment = needMoment(command.moment, sources)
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
        this.addTexts([{ text: command.text, start: clip.t_start_us, end: clip.t_end_us }])
        return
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
        return
      }
      case 'set_music': return this.setMusic(needMusic(command.music, sources), command.clip_sound, this.storyClips()[0]?.t_start_us ?? 0)
      case 'remove_music': return this.removeMusic()
      case 'cut_to_beat': return this.cutToBeat(sources)
    }
  }

  private remove(clip: Layer): void {
    const texts = this.textsIn(clip.t_start_us, clip.t_end_us)
    for (const l of [clip, ...texts]) this.claim(l)
    this.call('delete_layers', { layer_ids: [clip.id, ...this.partners(clip), ...texts.map(l => l.id)], ripple: true })
  }

  private replace(c: Extract<EditCommand, { op: 'replace' }>, sources: Sources): void {
    const clip = this.find(c.clip, 'clip')
    this.claim(clip)
    const moment = needMoment(c.moment, sources)
    const start = clip.t_start_us
    const before = clip.t_end_us - start
    const shot = shotRange(moment, c.duration_s === undefined ? before : microseconds(c.duration_s), c.from)
    const now = clip.params as { media: string; src_in_us?: number }
    const from = now.src_in_us ?? 0
    if (now.media === moment.media_id && shot.duration_us <= before && (now.src_in_us === undefined || (shot.src_in_us < from + before && shot.src_in_us + shot.duration_us > from))) {
      throw new EditRefused(`Clip ${c.clip} shows these pictures already. Use search_footage to find a different moment, or use trim to make the clip shorter.`)
    }
    const length = this.grid(start + shot.duration_us) - start
    const track = everyLayer(this.root()).find(x => x.layer.id === clip.id)!.track.id
    this.fitTexts(start, clip.t_end_us, start + length)
    this.call('delete_layers', { layer_ids: [clip.id, ...this.partners(clip)] })
    if (length > before) this.openRoom(clip.t_end_us, length - before)
    else if (length < before) this.closeRoom(clip.t_end_us, before - length)
    this.lay([{ moment, ...shot }], start, track)
    const next = visuals(this.root().tracks.find(t => t.id === track)!).find(l => l.t_start_us === start)!
    this.replacedBy.set(shortId(clip.id), shortId(next.id))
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

function needMoment(id: string, sources: Sources): Moment {
  const moment = sources.moment(id)
  if (!moment) throw new EditRefused(`No moment has the id "${id}". Use an id from search_footage.`)
  return moment
}

function needMusic(id: string, sources: Sources): Music {
  const music = sources.music(id)
  if (!music) throw new EditRefused(`No sound file has the id "${id}". Use an id from describe_footage.`)
  return music
}

/** The beat nearest to `wanted` that leaves a shot of a usable length. */
function onBeat(beats: readonly number[], start: number, wanted: number, room: number): number {
  let best = wanted
  let distance = Infinity
  for (const beat of beats) {
    const d = Math.abs(beat - wanted)
    if (beat - start >= SHORTEST_SHOT_US && beat - start <= room && d < distance) { best = beat; distance = d }
  }
  return best
}

/** The shots of a plan in order, with each cut on a beat when the plan asks for that. */
function planShots(plan: CreativePlan, sources: Sources) {
  const beats = plan.music?.cut_to_beat ? needMusic(plan.music.music, sources).beats_us : []
  let t = 0
  return plan.scenes.flatMap(scene => scene.shots).map(shot => {
    const moment = needMoment(shot.moment, sources)
    const wanted = shotRange(moment, microseconds(shot.duration_s), shot.from)
    const room = moment.src_end_us > moment.src_start_us ? moment.src_end_us - moment.src_start_us : Infinity
    const end = onBeat(beats, t, t + wanted.duration_us, room)
    const range = shotRange(moment, end - t, shot.from)
    t += range.duration_us
    return { moment, ...range, text: shot.text, why: shot.why }
  })
}

const SHORTEST_SCALED_S = 0.8
const LENGTH_TOLERANCE = 0.2

/** Corrects the faults that have one clear answer. A small model sends the same wrong plan again after a refusal. */
export function tidyPlan(plan: CreativePlan, sources: Sources, hasMusic: boolean): { plan: CreativePlan; corrected: string[] } {
  const corrected: string[] = []
  let { music } = plan
  if (music && !hasMusic) { music = undefined; corrected.push('removed the music, because the project has no sound file') }
  const used = new Map<string, Array<[number, number]>>()
  let repeats = 0
  const scenes = plan.scenes.map(scene => ({ ...scene, shots: scene.shots.filter(shot => {
    const moment = needMoment(shot.moment, sources)
    const { src_in_us, duration_us } = shotRange(moment, microseconds(shot.duration_s), shot.from)
    const still = moment.src_end_us === moment.src_start_us
    const ranges = used.get(moment.media_id) ?? []
    if (ranges.some(([from, to]) => still || (src_in_us < to && src_in_us + duration_us > from))) { repeats++; return false }
    used.set(moment.media_id, [...ranges, [src_in_us, src_in_us + duration_us]])
    return true
  }) })).filter(scene => scene.shots.length)
  if (repeats) corrected.push(`removed ${repeats} repeated shots`)
  const tidy: CreativePlan = { ...plan, scenes, music }
  const lengthOf = (p: CreativePlan) => secondsOf(planShots(p, sources).reduce((n, s) => n + s.duration_us, 0))
  const length = lengthOf(tidy)
  if (!plan.length_s || Math.abs(length - plan.length_s) <= Math.max(1, plan.length_s * LENGTH_TOLERANCE)) return { plan: tidy, corrected }
  const factor = plan.length_s / length
  const scaled: CreativePlan = { ...tidy, scenes: scenes.map(scene => ({ ...scene, shots: scene.shots.map(shot => (
    { ...shot, duration_s: Math.min(30, Math.max(Math.min(shot.duration_s, SHORTEST_SCALED_S), Math.round(shot.duration_s * factor * 10) / 10)) })) })) }
  corrected.push(`changed the shot lengths: ${length} s before, ${lengthOf(scaled)} s now`)
  return { plan: scaled, corrected }
}

export function editorAdapter(deps: { actor: () => ActorHandle; client: string; provenance: Provenance }): EditorAdapter {
  /** The layers that the user moved. An undo can bring back an older timeline, so the record that knows most of the clips counts, then the one with the fewest moves. */
  const movedLayers = (p: Project): Set<string> => {
    const now = clipOrder(rootOf(p))
    const places = placesOf(rootOf(p))
    let best: { unknown: number; late: Set<string>; moved: string[] } | null = null
    for (const { clips, moved, places: were } of deps.provenance.orders(p.project_id)) {
      const known = new Set(clips)
      const unknown = now.filter(id => !known.has(id)).length
      const late = new Set([...outOfOrder(clips, now), ...were ? newPlaces(were, places) : []])
      if (!best || unknown < best.unknown || (unknown === best.unknown && late.size < best.late.size)) best = { unknown, late, moved }
    }
    return new Set(best ? [...best.late, ...best.moved] : [])
  }
  const ownership = (p: Project) => {
    const moved = movedLayers(p)
    return (l: Layer) => !moved.has(l.id) && deps.provenance.isMine(l.id, fingerprint(l))
  }

  const rehearse = (work: (r: Rehearsal) => void, scope: Scope) => {
    const actor = deps.actor()
    const base = actor.snapshot()
    const mine = ownership(base)
    const rehearsal = new Rehearsal(actor.rehearse(), mine, scope)
    rehearsal.hardenCuts()
    work(rehearsal)
    rehearsal.softenCuts()
    return { actor, base, rehearsal, mine }
  }

  const commit = (title: string, work: (r: Rehearsal) => void, scope: Scope, fitMusic = true): EditOutcome => {
    const { actor, base, rehearsal, mine } = rehearse(work, scope)
    if (fitMusic) rehearsal.fitMusic()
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
    deps.provenance.rememberOrder(base.project_id, { clips: clipOrder(rootOf(actor.snapshot())), places: placesOf(rootOf(actor.snapshot())), moved: [...movedLayers(base)].filter(id => committed.has(id)) })
    const seen = (ids: string[], from: Map<string, Layer>) => ids.filter(id => from.get(id)!.params.kind !== 'Audio').length
    return { checkpoint_id, changes: { added: seen(added, after), removed: seen(removed, before), changed: seen(changed, after) } }
  }

  const runAll = (commands: readonly EditCommand[], sources: Sources) => (r: Rehearsal) => {
    commands.forEach((command, i) => {
      try { r.run(command, sources) } catch (e) {
        if (e instanceof EditRefused) throw new EditRefused(`Command ${i + 1} (${command.op}): ${e.message} No command was applied.`)
        throw e
      }
    })
  }

  return {
    getClips() {
      const project = deps.actor().snapshot()
      const track = storyTrack(rootOf(project))
      const mine = ownership(project)
      const moved = movedLayers(project)
      const layers = new Map(everyLayer(rootOf(project)).map(({ layer }) => [layer.id, layer]))
      const borrowed = borrowedIn(rootOf(project))
      const whole = (l: Layer) => [...new Set([l.id, ...rootOf(project).links.find(k => k.members.includes(l.id))?.members ?? []])].map(id => layers.get(id)!)
      return (track ? visuals(track) : []).map(l => {
        const p = l.params as { media: string; src_in_us?: number }
        return { id: l.id, media_id: p.media, still: l.params.kind === 'ImageOverlay', src_in_us: p.src_in_us ?? 0, t_start_us: l.t_start_us, t_end_us: l.t_end_us - (borrowed.get(l.id) ?? 0), mine: whole(l).every(mine), placed: moved.has(l.id), locked: layerEditLock(l, track!) != null }
      })
    },
    getEdited() {
      const project = deps.actor().snapshot()
      const mine = ownership(project)
      return new Set(everyLayer(rootOf(project)).filter(({ layer }) => !mine(layer)).map(({ layer }) => layer.id))
    },
    recut: (title, cut) => commit(title, r => { r.recut(cut) }, { allowProtected: false }),
    swap: (title, swaps) => commit(title, r => { for (const s of swaps) r.swap(s.clip, s.shots) }, { allowProtected: true }, false),
    draft(cut) {
      const { base, rehearsal } = rehearse(r => { r.recut(cut) }, { allowProtected: false })
      rehearsal.fitMusic()
      const next = rehearsal.project()
      const before = new Set(everyLayer(rootOf(base)).map(({ layer }) => layer.id))
      deps.provenance.remember(everyLayer(rootOf(next)).filter(({ layer }) => !before.has(layer.id)).map(({ layer }) => ({ id: layer.id, fingerprint: fingerprint(layer) })))
      return { compositions: next.compositions, root_id: next.root_id }
    },
    caption: (title, lines) => commit(title, r => { r.caption(lines) }, { allowProtected: false }, false),
    look: (title, look) => commit(title, r => { r.look(look) }, { allowProtected: false }, false),
    title: (title, text) => commit(title, r => { r.title(text) }, { allowProtected: false }, false),
    level: (title, delta_db) => commit(title, r => { r.level(delta_db) }, { allowProtected: false }, false),
    restore(title, cutting) {
      const actor = deps.actor()
      const base = actor.snapshot()
      if (cutting.root_id !== base.root_id) throw new EditRefused('This version belongs to a different timeline.')
      const ids = (p: Cutting) => Object.values(p.compositions).flatMap(c => c.tracks.flatMap(t => t.layers.map(l => l.id)))
      actor.adopt(base, { ...base, compositions: structuredClone(cutting.compositions) }, title, [...new Set([...ids(base), ...ids(cutting)])], deps.client)
    },
    frame(layerId, shot) {
      const actor = deps.actor()
      const home = Object.values(actor.snapshot().compositions).find(c => c.tracks.some(t => t.layers.some(l => l.id === layerId)))
      if (!home) throw new EditRefused('This clip is not on the timeline.')
      const entries = new Rehearsal(actor.rehearse(), () => true, { allowProtected: true }, home.id).frame(layerId, shot)
      const answer = actor.dispatch('update_layer_param_tracks', { layer: layerId, entries: structuredClone(entries) })
      if (!answer.ok) throw new EditRefused(JSON.stringify(answer.error))
    },
    getProject: () => deps.actor().snapshot(),
    getTimeline() {
      const project = deps.actor().snapshot()
      const root = rootOf(project)
      const mine = ownership(project)
      const track = storyTrack(root)
      const layers = everyLayer(root)
      const texts = layers.filter(({ layer }) => layer.params.kind === 'Text').sort((a, b) => a.layer.t_start_us - b.layer.t_start_us)
      const clips = track ? visuals(track) : []
      const bed = layers.find(({ layer }) => isMusic(layer))?.layer
      const other = layers.filter(({ layer }) => layer.params.kind !== 'Text' && layer.params.kind !== 'Audio').length - clips.length
      return {
        width: root.width, height: root.height,
        length_s: secondsOf(Math.max(0, ...layers.map(({ layer }) => layer.t_end_us))),
        clips: clips.map(l => {
          const p = l.params as { media: string; src_in_us?: number }
          return { id: shortId(l.id), media_id: p.media, start_s: secondsOf(l.t_start_us), length_s: secondsOf(l.t_end_us - l.t_start_us),
            file: fileOf(project.media_pool[p.media]), from_s: secondsOf(p.src_in_us ?? 0), protected: !mine(l), locked: layerEditLock(l, track!) != null }
        }),
        texts: texts.map(({ layer }) => ({ id: shortId(layer.id), text: (layer.params as { content: string }).content,
          start_s: secondsOf(layer.t_start_us), length_s: secondsOf(layer.t_end_us - layer.t_start_us), protected: !mine(layer) })),
        music: bed?.params.kind === 'Audio' ? { file: fileOf(project.media_pool[bed.params.media]), start_s: secondsOf(bed.t_start_us), length_s: secondsOf(bed.t_end_us - bed.t_start_us) } : null,
        other_layers: other,
      }
    },
    getSelection(layerIds) {
      const wanted = new Set(layerIds)
      return everyLayer(rootOf(deps.actor().snapshot())).filter(({ layer }) => wanted.has(layer.id) && layer.params.kind !== 'Audio').map(({ layer }) => shortId(layer.id))
    },
    previewPlan(plan, sources) {
      const shots = planShots(plan, sources)
      return plan.scenes.map(scene => ({
        purpose: scene.purpose,
        shots: shots.splice(0, scene.shots.length).map(({ moment, src_in_us, duration_us, text, why }) => (
          { media_id: moment.media_id, label: moment.label, src_start_us: src_in_us, duration_us, text: text ?? null, why })),
      }))
    },
    validateCommands: (commands, sources, scope) => { rehearse(runAll(commands, sources), scope) },
    executeCommands: (title, commands, sources, scope) => commit(title, runAll(commands, sources), scope),
    applyPlan: (plan, sources) => commit(plan.title, r => {
      const at = r.append(planShots(plan, sources))
      if (plan.music) r.setMusic(needMusic(plan.music.music, sources), plan.music.clip_sound, at)
    }, { allowProtected: false }),
  }
}
