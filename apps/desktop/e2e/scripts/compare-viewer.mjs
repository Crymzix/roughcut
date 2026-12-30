// Makes compare.html in a folder with results of roughcut-compare.spec.ts: the videos without their names, and the ratings of one person.
// The names stay in key.json, and only the report command reads them after the vote. It makes no network request.
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { readRatings, reportOf, textOf } from './compare-report.mjs'

export const FORMAT = 2
export const MOST = 10
export const SCORECARD = [
  ['share', 'Would you share this video?', 25], ['moments', 'Are the best moments in it?', 20], ['story', 'Does it tell a story?', 15], ['pacing', 'Is the pace right?', 10],
  ['opening', 'Does the opening hold you?', 10], ['audio', 'Is the sound good?', 10], ['composition', 'Do the pictures look good?', 5], ['ending', 'Does the end fit?', 5],
]
export const SHARING = [['now', 'Yes, now'], ['small', 'With small changes'], ['big', 'After a big edit'], ['no', 'No']]
export const QUESTIONS = [['missing', 'Which important moments are missing?'], ['unwanted', 'Which moments do not belong?'], ['boring', 'Where does it become boring?'], ['confusing', 'Where do you lose the story?'], ['faults', 'Do you see a bad cut or a bad crop?'], ['speech', 'Does a cut damage the words of a person?'], ['music', 'Does the music fit? Does the sound feel planned?'], ['length', 'Is it too long or too short?'], ['changes', 'What must change before you share it? One line for each change.'], ['other', 'Other remarks']]
/** The same videos in different experiments: with their own sound, with equal loudness, and without a sound. */
export const EXPERIMENTS = {
  full: { file: 'compare.html', card: SCORECARD, sound: 'with the sound at the level that it has' },
  loudness: { file: 'compare-loudness.html', card: SCORECARD, sound: 'with the sound. All videos have the same loudness' },
  picture: { file: 'compare-picture.html', card: SCORECARD.filter(([key]) => key !== 'audio'), sound: 'for the picture only. The videos have no sound' },
}

/** 0 to 100 from scores of 1 to 10, or null when a score is missing. */
export function total(scores, card = SCORECARD, most = MOST) {
  if (card.some(([key]) => !(scores[key] >= 1 && scores[key] <= most))) return null
  return Math.round(1000 * card.reduce((n, [key, , weight]) => n + weight * (scores[key] - 1) / (most - 1), 0) / card.reduce((n, [, , weight]) => n + weight, 0)) / 10
}

const inScript = value => JSON.stringify(value).replaceAll('<', '\\u003c')

/** @param {Array<{ id: string, videos: string[] }>} groups */
export function page(groups, { card, sound } = EXPERIMENTS.full) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Compare the videos</title>
<style>
:root{color-scheme:dark}body{font:15px/1.5 system-ui;margin:0 auto;padding:24px;max-width:1500px;background:#111;color:#eee}h1{font-size:22px}h2{font-size:19px;margin-top:40px}h3{font-size:16px;margin:0 0 6px}
.videos{display:grid;grid-template-columns:repeat(auto-fit,minmax(400px,1fr));gap:20px;margin:12px 0}article,.choices{border:1px solid #333;border-radius:10px;padding:16px;min-width:0}video{display:block;width:100%;height:60vh;object-fit:contain;background:#000;border-radius:6px}
fieldset{border:0;padding:0;margin:0 0 6px;min-width:0}legend{padding:0}label{white-space:nowrap;margin-right:9px}label.line{display:block;white-space:normal;margin:6px 0 0}textarea,input[type=text]{width:100%;box-sizing:border-box;font:inherit;background:#1a1a1a;color:inherit;border:1px solid #444;border-radius:6px;padding:6px}
button{font:inherit;padding:6px 12px;margin:8px 8px 8px 0;border-radius:8px;border:1px solid #555;background:#222;color:inherit}button:disabled{opacity:.4}.note{display:flex;gap:8px;align-items:center;margin:4px 0}.note button{margin:0}a{color:#9bf}
</style><h1>Compare the videos</h1><p>Watch each video first, ${sound}. Give 1 (no) to ${MOST} (yes). The names come from the report, after you finish.</p><main></main>
<p><button id="done" disabled>Finish the ratings</button> <span id="state" role="status"></span></p>
<script>
const GROUPS=${inScript(groups)},CARD=${inScript(card)},SHARING=${inScript(SHARING)},QUESTIONS=${inScript(QUESTIONS)},MOST=${MOST},KEY='compare 2 '+GROUPS.flatMap(g=>g.videos).join(' ');
const total=${total.toString().replace('card = SCORECARD, most = MOST', 'card = CARD, most = MOST')};
const random=()=>[...crypto.getRandomValues(new Uint8Array(8))].map(b=>b.toString(16).padStart(2,'0')).join('');
const mix=list=>list.map(x=>[Math.random(),x]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]);
const saved=JSON.parse(localStorage.getItem(KEY)||'null')||{groups:mix(GROUPS).map(g=>({id:g.id,order:mix(g.videos),videos:{},choices:{}})),finished:null};
let rater=localStorage.getItem('compare rater');if(!rater){rater=random();localStorage.setItem('compare rater',rater)}
const save=()=>localStorage.setItem(KEY,JSON.stringify(saved));
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const clock=s=>Math.floor(s/60)+':'+(s%60).toFixed(1).padStart(4,'0');
const done=document.getElementById('done'),state=document.getElementById('state');
const pairsOf=o=>o.flatMap((a,i)=>o.slice(i+1).map(b=>[a,b]));
const check=()=>{const left=saved.groups.reduce((n,g)=>n+g.order.filter(v=>total((g.videos[v]||{}).scores||{})===null).length+g.order.filter(v=>!(g.videos[v]||{}).share).length+pairsOf(g.order).filter(p=>!g.choices[p.join(' ')]).length,0);done.disabled=left>0||!!saved.finished;if(!saved.finished)state.textContent=left?left+' parts have no answer.':''};
const choice=(name,text,options,now,pick)=>el('fieldset',{},el('legend',{textContent:text}),...options.map(([value,label])=>{const r=el('input',{type:'radio',name,checked:now===value});r.onchange=()=>{pick(value);save();check()};return el('label',{},r,' '+label)}));
saved.groups.forEach((g,gi)=>{
  const players=[],sync=el('input',{type:'checkbox'});let lead=null;
  const together=(v,seek)=>{for(const o of players)if(o!==v){o.muted=true;if(seek||Math.abs(o.currentTime-v.currentTime)>.15)o.currentTime=Math.min(v.currentTime,o.duration||v.currentTime);if(!v.paused&&o.paused&&!o.ended)o.play().catch(()=>{})}};
  const take=v=>{lead=v;v.muted=false;together(v,true)};
  sync.onchange=()=>{lead=null;for(const p of players){p.pause();p.muted=false}};
  const cards=g.order.map((id,i)=>{
    const a=g.videos[id]=g.videos[id]||{scores:{},share:null,notes:[],remarks:{}},name='Video '+(i+1);
    const video=el('video',{src:'blind/'+id+'.mp4',controls:true,preload:'metadata',volume:1});players.push(video);
    video.onplay=()=>{if(!sync.checked){document.querySelectorAll('video').forEach(v=>v!==video&&v.pause());return}if(!lead||lead.paused)take(video);document.querySelectorAll('video').forEach(v=>players.includes(v)||v.pause())};
    video.ontimeupdate=()=>{if(sync.checked&&lead===video&&!video.paused)together(video)};
    video.onseeked=()=>{if(sync.checked&&lead===video)together(video)};
    video.onpause=()=>{if(sync.checked&&lead===video&&!video.ended)players.forEach(p=>p.pause())};
    const hear=el('button',{textContent:'Hear this video',onclick:()=>{if(sync.checked){const on=lead&&!lead.paused;take(video);if(on)video.play().catch(()=>{})}else video.muted=false}});
    const notes=el('div'),draw=()=>notes.replaceChildren(...a.notes.map((n,k)=>{const t=el('input',{type:'text',value:n.text,ariaLabel:'Note at '+clock(n.at_s)});t.oninput=()=>{n.text=t.value;save()};return el('div',{className:'note'},el('span',{textContent:clock(n.at_s)}),t,el('button',{textContent:'Delete',ariaLabel:'Delete the note at '+clock(n.at_s),onclick:()=>{a.notes.splice(k,1);save();draw()}}))}));
    const add=el('button',{textContent:'Add a note at this time',onclick:()=>{a.notes.push({at_s:Math.round(video.currentTime*10)/10,text:''});a.notes.sort((x,y)=>x.at_s-y.at_s);save();draw()}});draw();
    return el('article',{},el('h3',{textContent:name}),video,hear,add,notes,
      ...CARD.map(([key,text])=>choice(id+key,text,Array.from({length:MOST},(_,n)=>[n+1,n+1]),a.scores[key],n=>{a.scores[key]=n})),
      choice(id+'sharing','Would you share it?',SHARING,a.share,v=>{a.share=v}),
      ...QUESTIONS.map(([key,text])=>{const t=el('textarea',{rows:1,value:a.remarks[key]||''});t.oninput=()=>{a.remarks[key]=t.value;save()};return el('label',{className:'line'},text,t)}));
  });
  document.querySelector('main').append(el('section',{},el('h2',{textContent:'Comparison '+(gi+1)}),el('label',{},sync,' Play the videos of this comparison together'),el('div',{className:'videos'},...cards),
    el('div',{className:'choices'},el('h3',{textContent:'Which video is better?'}),...pairsOf(g.order).map(([a,b])=>{const n=x=>'Video '+(g.order.indexOf(x)+1);return choice(a+b,n(a)+' or '+n(b)+'?',[[a,n(a)],[b,n(b)],['same','No difference']],g.choices[a+' '+b],v=>{g.choices[a+' '+b]=v})}))));
});
const end=()=>{document.querySelectorAll('fieldset,textarea,input[type=text],.note button').forEach(e=>{e.disabled=true});document.querySelectorAll('article>button:nth-of-type(2)').forEach(e=>{e.disabled=true});
  const file=new Blob([JSON.stringify({version:${FORMAT},scale:MOST,rater,made:saved.finished,groups:saved.groups},null,2)],{type:'application/json'});
  state.replaceChildren(el('a',{href:URL.createObjectURL(file),download:'ratings-'+rater+'.json',textContent:'Save the ratings as a file'}),' Put the file into the folder of this page. Then run compare-viewer.mjs report with that folder.')};
done.onclick=()=>{saved.finished=new Date().toISOString();save();check();end()};
check();if(saved.finished)end();
</script></html>`
}

const usable = file => existsSync(file) && statSync(file).size > 0
const readJson = file => JSON.parse(readFileSync(file, 'utf8'))

/** A run of an older test has no proof. A director that had a fault or no idea did not direct it. */
function verdictOf(run) {
  if (run.provenance) return run.provenance.verdict
  if (run.cloud && (run.cloud.trouble || !run.cloud.idea)) return { state: 'fallback', reasons: ['The director did not direct this video.'] }
  return { state: 'valid', reasons: ['This run has no proof of the models that made it.'] }
}

/** Puts a video into the blind folder. The picture stays as it is, also when the sound changes. */
function show(from, to, experiment, gain_db) {
  if (experiment === 'full' || (experiment === 'loudness' && Math.abs(gain_db) < 0.1)) return copyFileSync(from, to, constants.COPYFILE_FICLONE)
  const sound = experiment === 'picture' ? ['-an'] : ['-af', `volume=${gain_db.toFixed(2)}dB`, '-c:a', 'aac', '-b:a', '256k']
  const { status, stderr } = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', from, '-map', '0', '-c:v', 'copy', ...sound, to], { encoding: 'utf8' })
  if (status !== 0) throw new Error(`The page could not change the sound of a video. ${stderr ?? 'Put ffmpeg into the PATH.'}`)
}

function readRuns(dir) {
  return readdirSync(dir).filter(id => existsSync(path.join(dir, id, 'run.json'))).map(id => {
    const run = readJson(path.join(dir, id, 'run.json'))
    const verdict = verdictOf(run)
    const missing = !usable(path.join(dir, id, 'video.mp4'))
    return {
      run: id, folder: dir, lufs: run.export?.lufs ?? null, config: String(run.config), project: String(run.footage ?? 'unknown').slice(0, 12), mode: run.mode ?? 'planning', asked: JSON.stringify(run.asked ?? {}), proven: !!run.provenance,
      state: missing && verdict.state === 'valid' ? 'not_run' : verdict.state, reasons: [...verdict.reasons, ...(missing ? ['There is no video.'] : [])],
      faults: run.export?.faults ?? [], exported: !!run.export && !run.export.faults.length && usable(path.join(dir, id, 'export.mp4')),
    }
  })
}

/** Makes the page and the key. Runs of another footage, mode or asked length get their own comparison. The app only reads the folders in `references`. */
export function makeViewer(dir, { experiment = 'full', references = [] } = {}) {
  if (!EXPERIMENTS[experiment]) throw new Error(`The experiments are ${Object.keys(EXPERIMENTS).join(', ')}.`)
  const runs = [dir, ...references].flatMap(readRuns)
  const keyFile = path.join(dir, 'key.json')
  const before = existsSync(keyFile) ? readJson(keyFile) : null
  const known = before?.videos ?? {}
  const sets = Map.groupBy(runs.filter(r => r.state === 'valid'), r => [r.project, r.mode, r.asked].join('|'))
  const videos = { ...known }
  const groups = []
  const alone = []
  mkdirSync(path.join(dir, 'blind'), { recursive: true })
  for (const set of sets.values()) {
    if (set.length < 2) { alone.push(...set); continue }
    const file = set.every(r => r.exported) ? 'export.mp4' : 'video.mp4'
    if (experiment === 'loudness' && (file !== 'export.mp4' || set.some(r => r.lufs === null))) throw new Error('An equal loudness needs a measured export of each video.')
    const quietest = Math.min(...set.map(r => r.lufs ?? 0))
    const ids = set.map(({ run, folder, lufs, config, project, mode, asked, proven, reasons }) => {
      const id = Object.keys(videos).find(k => videos[k].run === run && videos[k].file === file && (videos[k].experiment ?? 'full') === experiment) ?? randomBytes(8).toString('hex')
      videos[id] = { run, config, file, project, mode, asked, proven, reasons, experiment }
      show(path.join(folder, run, file), path.join(dir, 'blind', `${id}.mp4`), experiment, quietest - (lufs ?? 0))
      return id
    }).sort()
    groups.push({ id: randomBytes(4).toString('hex'), videos: ids })
  }
  const left_out = [...runs.filter(r => r.state !== 'valid'), ...alone.map(r => ({ ...r, state: 'alone', reasons: ['No other valid run has the same footage, mode and length.'] }))]
    .map(({ run, config, project, mode, state, reasons }) => ({ run, config, project, mode, state, reasons }))
  const faults = runs.filter(r => r.faults.length).map(({ run, config, faults: found }) => ({ run, config, faults: found }))
  if (!groups.length) throw new Error(['A comparison needs at least two valid results with the same footage, mode and length.', ...left_out.map(r => `${r.run}: ${r.state}. ${r.reasons.join(' ')}`)].join('\n'))
  groups.sort((a, b) => a.id.localeCompare(b.id))
  writeFileSync(keyFile, JSON.stringify({ version: FORMAT, videos, left_out, faults }, null, 2))
  const made = path.join(dir, EXPERIMENTS[experiment].file)
  writeFileSync(made, page(groups, EXPERIMENTS[experiment]))
  return { file: made, comparisons: groups.length, left_out: left_out.length }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals: [command, ...rest], values: options } = parseArgs({ allowPositionals: true, options: { experiment: { type: 'string' }, with: { type: 'string', multiple: true } } })
  try {
    if (command === 'report' && rest.length) console.log(textOf(reportOf(...readRatings(rest.map(p => path.resolve(p))), { card: SCORECARD, sharing: SHARING, total })))
    else if (command && command !== 'report' && !rest.length) {
      const { file, comparisons, left_out } = makeViewer(path.resolve(command), { experiment: options.experiment, references: (options.with ?? []).map(p => path.resolve(p)) })
      console.log(`${file}\nComparisons: ${comparisons}. Runs that are not in the page: ${left_out}. The report names them after the vote.`)
    } else { console.error('usage: node e2e/scripts/compare-viewer.mjs <folder with results> [--experiment full|loudness|picture] [--with <other folder with results>]...\n       node e2e/scripts/compare-viewer.mjs report <folder with results, or ratings file>...'); process.exitCode = 2 }
  } catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 1 }
}
