import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {outputFolder,readConfig,inside} from '../src/config.js'

const root = fileURLToPath(new URL('../',import.meta.url))
const output = path.resolve(process.argv[2] ?? path.join(root,'reports', 'demo-' + Date.now()))
const configs=['fixed','broken'].map(n=>readConfig(path.join(root,'examples','notes',n+'.json')))
if (configs.some(c=>inside(c.old,output)||inside(c.new,output))) throw new Error('Choose a separate report folder')
outputFolder(output,configs[0])
const results=[]
for(const name of ['broken','fixed']) {
  const folder = path.join(output,name)
  const proc = spawnSync(process.execPath,['src/cli.js','run','--config','examples/notes/'+name+'.json','--out',folder],
    {cwd:root,stdio:'inherit'})
  if (proc.error || !fs.existsSync(path.join(folder,'result.json'))) throw new Error('Unable to create the demo report')
  results.push(JSON.parse(fs.readFileSync(path.join(folder,'result.json'),'utf8')))
}
const cards=results.map((r,i)=>{
  const name = i ? 'fixed' : 'broken'
  const visible = phase => r.checks.find(s=>s.phase===phase && s.type==='count')?.actual ?? '—'
  const text = r.status === 'INCONCLUSIVE' ? 'Open the report to check the environment.' :
    i === 0 && r.status === 'FAIL' ? 'The old key remains. The new app reads a different key.' :
    i === 1 && r.status === 'PASS' ? 'The new key holds all three notes. An edit survives reload.' :
    'Unexpected outcome. Inspect the checks.'
  return `<a class="card" href="${name}/index.html"><div class="top">
    <span class="${r.status}">${r.status}</span>${r.checks.filter(x=>x.pass).length} of ${r.checks.length} checks</div>
    <h2>${i?'Migrated records':'Missing migration'}</h2>
    <p>${text}</p><div class="score">${visible('before')} <i>→</i> ${visible('after')} <small>visible notes</small></div>
    <b>Explore report <em>→</em></b></a>`
}).join('')
const template=fs.readFileSync(new URL('./overview.html',import.meta.url),'utf8')
fs.writeFileSync(path.join(output,'index.html'),template.replace('<!--results-->',cards),{flag:'wx'})
console.log('Overview: '+path.join(output,'index.html'))
if (results[0].status!=='FAIL'||results[1].status!=='PASS') process.exitCode=2
