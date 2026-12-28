// Makes compare.html in a folder with results of roughcut-compare.spec.ts. The page shows the videos without their names,
// takes the ratings, and shows the measurements only after that. It makes no network request.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const SCORECARD = [
  ['share', 'Would you share this video?', 25], ['moments', 'Are the best moments in it?', 20], ['story', 'Does it tell a story?', 15], ['pacing', 'Is the pace right?', 10],
  ['opening', 'Does the opening hold you?', 10], ['audio', 'Is the sound good?', 10], ['composition', 'Do the pictures look good?', 5], ['ending', 'Does the end fit?', 5],
]
export const QUESTIONS = [
  ['corrections', 'How many corrections does it need?'], ['missing', 'Which important moments are missing?'], ['unwanted', 'Which moments do not belong?'], ['weak', 'Which parts are weak?'], ['strong', 'Which parts are strong?'],
  ['crops', 'Is a crop wrong? At what time?'], ['sound', 'Is the sound wrong? At what time?'], ['other', 'Other remarks'],
]

/** 0 to 100 from answers of 1 to 5, or null when an answer is missing. */
export function total(answers, card = SCORECARD) {
  if (card.some(([key]) => !(answers[key] >= 1 && answers[key] <= 5))) return null
  return Math.round(card.reduce((n, [key, , weight]) => n + weight * (answers[key] - 1) / 4, 0))
}

const inScript = value => JSON.stringify(value).replaceAll('<', '\\u003c')

export function page(ids) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Compare the videos</title>
<style>
:root{color-scheme:dark}body{font:15px/1.5 system-ui;margin:0 auto;padding:24px;max-width:1100px;background:#111;color:#eee}h1{font-size:22px}article{border:1px solid #333;border-radius:10px;padding:16px;margin:20px 0;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px}
video{width:100%;max-height:75vh;background:#000;border-radius:6px}fieldset{border:0;padding:0;margin:0 0 6px;display:flex;justify-content:space-between;gap:12px}legend{float:left}label{white-space:nowrap;margin-left:6px}textarea{width:100%;box-sizing:border-box;background:#1a1a1a;color:inherit;border:1px solid #444;border-radius:6px;padding:6px}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #555;background:#222;color:inherit}button:disabled{opacity:.4}pre{white-space:pre-wrap;font-size:12px;grid-column:1/-1}@media(max-width:800px){article{grid-template-columns:1fr}}
</style><h1>Compare the videos</h1><p>Watch each video first. Give 1 (no) to 5 (yes). The measurements and the names come after you finish all ratings.</p><main></main>
<p><button id="done" disabled>Finish, and show what made each video</button> <span id="state" role="status"></span></p>
<script>
const IDS=${inScript(ids)},CARD=${inScript(SCORECARD)},QUESTIONS=${inScript(QUESTIONS)},KEY='compare '+IDS.join(' ');
const total=${total.toString().replace('card = SCORECARD', 'card = CARD')};
const saved=JSON.parse(localStorage.getItem(KEY)||'null')||{order:IDS.map(id=>[Math.random(),id]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]),answers:{},finished:false};
const save=()=>localStorage.setItem(KEY,JSON.stringify(saved));
const el=(tag,props={},...kids)=>{const e=Object.assign(document.createElement(tag),props);e.append(...kids);return e};
const done=document.getElementById('done'),state=document.getElementById('state');
const check=()=>{const left=IDS.filter(id=>total(saved.answers[id]||{})===null).length+(saved.answers.best?0:1);done.disabled=left>0||saved.finished;state.textContent=saved.finished?'':left?left+' parts have no rating.':''};
const boxes={};
saved.order.forEach((id,i)=>{
  const a=saved.answers[id]=saved.answers[id]||{},side=el('div');
  for(const [key,text] of CARD){const f=el('fieldset',{disabled:saved.finished},el('legend',{textContent:text}));const s=el('span');for(let n=1;n<=5;n++){const r=el('input',{type:'radio',name:id+key,checked:a[key]===n});r.onchange=()=>{a[key]=n;save();check()};s.append(el('label',{},r,' '+n))}f.append(s);side.append(f)}
  for(const [key,text] of QUESTIONS){const t=el('textarea',{rows:1,value:a[key]||'',disabled:saved.finished});t.oninput=()=>{a[key]=t.value;save()};side.append(el('label',{textContent:text,style:'margin:0;white-space:normal'}),t)}
  const best=el('input',{type:'radio',name:'best',checked:saved.answers.best===id,disabled:saved.finished});best.onchange=()=>{saved.answers.best=id;save();check()};
  const video=el('video',{src:id+'/video.mp4',controls:true,preload:'metadata'});
  video.onplay=()=>document.querySelectorAll('video').forEach(v=>v!==video&&v.pause());
  boxes[id]=el('article',{},el('div',{},el('h2',{textContent:'Video '+(i+1)}),video,el('p',{},el('label',{style:'margin:0'},best,' This is the best one, and I would export it'))),side);
  document.querySelector('main').append(boxes[id]);
});
const reveal=()=>{const s=el('script',{src:'key.js'});s.onload=()=>{
  for(const run of window.RUNS)boxes[run.id].append(el('pre',{textContent:'Configuration '+run.config+', '+total(saved.answers[run.id])+' of 100 points\\n'+JSON.stringify(run,null,1)}));
  const file=new Blob([JSON.stringify({made:new Date().toISOString(),order:saved.order,answers:saved.answers,points:Object.fromEntries(window.RUNS.map(r=>[r.config,total(saved.answers[r.id])]))},null,2)],{type:'application/json'});
  state.replaceChildren(el('a',{href:URL.createObjectURL(file),download:'ratings.json',textContent:'Save the ratings as a file',style:'color:#9bf'}))};document.body.append(s)};
done.onclick=()=>{saved.finished=true;save();check();document.querySelectorAll('fieldset,textarea,input').forEach(e=>e.disabled=true);reveal()};
check();if(saved.finished)reveal();
</script></html>`
}

export function makeViewer(dir) {
  const runs = readdirSync(dir).filter(id => existsSync(path.join(dir, id, 'run.json')) && existsSync(path.join(dir, id, 'video.mp4'))).map(id => {
    const { engine, ...run } = JSON.parse(readFileSync(path.join(dir, id, 'run.json'), 'utf8'))
    return { ...run, id, repairs_tried: engine.filter(e => e.kind === 'repair').length }
  })
  if (runs.length < 2) throw new Error('A comparison needs at least two results.')
  writeFileSync(path.join(dir, 'key.js'), `window.RUNS=${inScript(runs)}`)
  writeFileSync(path.join(dir, 'compare.html'), page(runs.map(r => r.id).sort()))
  return path.join(dir, 'compare.html')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) { console.error('usage: node e2e/scripts/compare-viewer.mjs <folder with results>'); process.exit(2) }
  console.log(makeViewer(path.resolve(process.argv[2])))
}
