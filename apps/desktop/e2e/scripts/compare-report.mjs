// Reads the ratings that people made with compare.html, together with the key, and says what they show. It never makes a rating.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const FORMAT = 2
/** Fewer people cannot stand for the viewers of a video. */
const LEAST_PEOPLE = 5
const CHANCE = 0.05

const mean = v => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null
const median = v => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const spread = v => v.length > 1 ? Math.sqrt(v.reduce((n, x) => n + (x - mean(v)) ** 2, 0) / (v.length - 1)) : null

/** The chance of a result at least as clear as this one when nobody has a preference. */
export function chanceOf(a, b) {
  const n = a + b
  let [term, sum] = [0.5 ** n, 0]
  for (let k = 0; k <= Math.min(a, b); k++) { sum += term; term = term * (n - k) / (k + 1) }
  return Math.min(1, 2 * sum)
}

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { throw new Error(`${file} is not valid JSON.`) }
}

/** @param {string[]} paths Folders with a key and ratings, or single files with ratings. */
export function readRatings(paths) {
  const folders = paths.filter(p => existsSync(p) && statSync(p).isDirectory())
  const keys = folders.map(dir => {
    const file = path.join(dir, 'key.json')
    if (!existsSync(file)) throw new Error(`${dir} has no key.json. Make the page again with compare-viewer.mjs, because an older page used scores of 1 to 5.`)
    return readJson(file)
  })
  const files = [...paths.filter(p => !folders.includes(p)), ...folders.flatMap(dir => readdirSync(dir).filter(f => /^ratings.*\.json$/.test(f)).map(f => path.join(dir, f)))]
  const ratings = [...new Set(files)].map(file => {
    const r = readJson(file)
    if (r.version !== FORMAT || r.scale !== 10 || !Array.isArray(r.groups)) throw new Error(`${file} uses the old scale of 1 to 5, or another form. This report cannot mix it with scores of 1 to 10.`)
    return r
  })
  return [keys, ratings]
}

/** @param {any[]} keys @param {any[]} ratings @param {{ card: any[], sharing: any[], total: (scores: object, card?: any[]) => number | null }} form */
export function reportOf(keys, ratings, { card, sharing, total }) {
  const videos = Object.assign({}, ...keys.map(k => k.videos))
  const latest = new Map()
  for (const r of [...ratings].sort((a, b) => String(a.made).localeCompare(String(b.made)))) for (const g of r.groups) latest.set(`${r.rater} ${[...g.order].sort().join(' ')}`, { ...g, rater: r.rater })
  const groups = [...latest.values()].map(g => {
    if (g.order.some(id => !videos[id])) throw new Error('Some ratings are for videos that are not in the key. Name the results folder of these ratings.')
    return { ...g, ...videos[g.order[0]] }
  })
  const tables = new Map()
  const into = (title, g) => { if (!tables.has(title)) tables.set(title, []); tables.get(title).push(g) }
  const kind = g => ({ loudness: ', equal loudness', picture: ', picture only' })[g.experiment] ?? ''
  for (const g of groups) into(`Project ${g.project}, mode ${g.mode}${g.asked === '{}' ? '' : `, asked ${g.asked}`}${kind(g)}`, g)
  for (const g of groups) into(`All projects, mode ${g.mode}${kind(g)}`, g)
  const pointsOf = (g, scores) => total(scores, g.experiment === 'picture' ? card.filter(([key]) => key !== 'audio') : card)

  const table = (title, list) => {
    const scores = new Map()
    const pairs = new Map()
    for (const g of list) {
      for (const id of g.order) {
        const points = pointsOf(g, g.videos[id]?.scores ?? {})
        if (points === null) continue
        const { config } = videos[id]
        if (!scores.has(config)) scores.set(config, [])
        scores.get(config).push({ id, points, scores: g.videos[id].scores, share: g.videos[id].share })
      }
      for (const [names, choice] of Object.entries(g.choices)) {
        const [a, b] = names.split(' ').sort((x, y) => videos[x].config.localeCompare(videos[y].config))
        if (videos[a].config === videos[b].config) continue
        const name = `${videos[a].config} and ${videos[b].config}`
        if (!pairs.has(name)) pairs.set(name, { a: videos[a].config, b: videos[b].config, wins_a: 0, wins_b: 0, ties: 0, raters: new Set(), differences: [], categories: Object.fromEntries(card.map(([key]) => [key, []])) })
        const p = pairs.get(name)
        p.raters.add(g.rater)
        if (choice === a) p.wins_a++; else if (choice === b) p.wins_b++; else p.ties++
        const [x, y] = [a, b].map(id => g.videos[id]?.scores ?? {})
        if (pointsOf(g, x) === null || pointsOf(g, y) === null) continue
        p.differences.push(pointsOf(g, x) - pointsOf(g, y))
        for (const [key] of card) if (x[key] !== undefined && y[key] !== undefined) p.categories[key].push(x[key] - y[key])
      }
    }
    return {
      title, people: new Set(list.map(g => g.rater)).size,
      configurations: [...scores].sort((a, b) => a[0].localeCompare(b[0])).map(([config, all]) => {
        const points = all.map(s => s.points)
        const byVideo = [...Map.groupBy(all, s => s.id).values()].map(v => spread(v.map(s => s.points))).filter(v => v !== null)
        return { config, ratings: all.length, mean: mean(points), median: median(points), spread: spread(points), lowest: Math.min(...points), highest: Math.max(...points), disagreement: mean(byVideo),
          categories: Object.fromEntries(card.map(([key]) => [key, mean(all.flatMap(s => s.scores[key] ?? []))])), share: Object.fromEntries(sharing.map(([key]) => [key, all.filter(s => s.share === key).length])) }
      }),
      pairs: [...pairs.values()].sort((x, y) => `${x.a} ${x.b}`.localeCompare(`${y.a} ${y.b}`)).map(({ raters, differences, categories, ...p }) => {
        const votes = p.wins_a + p.wins_b + p.ties
        const chance = chanceOf(p.wins_a, p.wins_b)
        return { ...p, votes, people: raters.size, chance, disagreement: 1 - Math.max(p.wins_a, p.wins_b, p.ties) / votes, difference: mean(differences), categories: Object.fromEntries(Object.entries(categories).map(([key, v]) => [key, mean(v)])),
          warning: raters.size < LEAST_PEOPLE ? `Too few ratings for a conclusion: ${raters.size} of at least ${LEAST_PEOPLE} people.` : chance > CHANCE ? 'Too few ratings for a conclusion, or no clear preference: this result can come from chance.' : null }
      }),
    }
  }
  return {
    ratings: groups.length, tables: [...tables].map(([title, list]) => table(title, list)),
    names: groups.map(g => ({ rater: g.rater, project: g.project, mode: g.mode, videos: g.order.map((id, i) => ({ video: i + 1, config: videos[id].config, run: videos[id].run, share: g.videos[id]?.share ?? null, notes: g.videos[id]?.notes ?? [], remarks: Object.values(g.videos[id]?.remarks ?? {}).filter(Boolean) })) })),
    unproven: [...new Set(Object.values(videos).filter(v => !v.proven).map(v => `${v.config} (${v.run})`))],
    left_out: keys.flatMap(k => k.left_out), faults: keys.flatMap(k => k.faults ?? []), card, sharing,
  }
}

const n1 = v => v === null ? '-' : v.toFixed(1)
const signed = v => v === null ? '-' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`
const line = text => String(text).replace(/\s+/g, ' ')
const rows = (head, body) => [head, head.map(() => '---'), ...body].map(r => `| ${r.join(' | ')} |`).join('\n')

export function textOf(r) {
  const out = ['# Report of the comparison', `Ratings of a comparison: ${r.ratings}.`]
  if (!r.ratings) out.push('**There are no ratings, so there is no result.**')
  for (const t of r.tables) {
    out.push(`## ${t.title}`, `People: ${t.people}.`,
      rows(['Configuration', 'Ratings', 'Mean of 100', 'Median', 'Spread', 'Lowest to highest', 'Spread between people', ...r.sharing.map(([, text]) => text)],
        t.configurations.map(c => [c.config, c.ratings, n1(c.mean), n1(c.median), n1(c.spread), `${n1(c.lowest)} to ${n1(c.highest)}`, n1(c.disagreement), ...r.sharing.map(([key]) => c.share[key])])))
    if (t.pairs.length) out.push(
      rows(['Pair', 'First is better', 'Second is better', 'No difference', 'People', 'Votes against the most common answer', 'First minus second, of 100'], t.pairs.map(p => [`${p.a} and ${p.b}`, p.wins_a, p.wins_b, p.ties, p.people, `${Math.round(p.disagreement * 100)}%`, signed(p.difference)])),
      rows(['First minus second, of 10', ...t.pairs.map(p => `${p.a} and ${p.b}`)], r.card.map(([key, text]) => [text, ...t.pairs.map(p => signed(p.categories[key]))])),
      ...t.pairs.filter(p => p.warning).map(p => `**${p.a} and ${p.b}: ${p.warning}**`))
  }
  if (r.names.length) out.push('## What each person saw', ...r.names.map(g => [`- Person ${g.rater}, project ${g.project}, mode ${g.mode}: ${g.videos.map(v => `Video ${v.video} is ${v.config} (${v.run})`).join(', ')}`,
    ...g.videos.flatMap(v => [...v.notes.map(n => `  - Video ${v.video}, ${n.at_s} s: ${line(n.text)}`), ...v.remarks.map(text => `  - Video ${v.video}: ${line(text)}`)])].join('\n')))
  if (r.unproven.length) out.push(`These runs have no proof of the models that made them: ${r.unproven.join(', ')}.`)
  if (r.left_out.length) out.push('## Runs that were not in the comparison', r.left_out.map(l => `- Configuration ${l.config} (${l.run}), ${l.state}: ${l.reasons.join(' ')}`).join('\n'))
  if (r.faults.length) out.push('## Faults of the exports', r.faults.map(f => `- Configuration ${f.config} (${f.run}): ${f.faults.join(' ')}`).join('\n'))
  return out.join('\n\n')
}
