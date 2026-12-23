import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createServer} from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {chromium} from 'playwright'
import {readConfig} from '../src/config.js'
import {run} from '../src/runner.js'

const fixed = 'examples/notes/fixed.json'
const broken = 'examples/notes/broken.json'

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'save-run-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}

function cli(file, out, code, env={}) {
  const p = spawnSync(process.execPath,['src/cli.js','run','--config',file,'--out',out],
    {encoding:'utf8',env:{...process.env,...env},timeout:45000})
  assert.equal(p.status,code,p.stderr + p.stdout)
  return p
}

async function scenario(t, patch = {}, transform = s=>s, engine) {
  const out=temp(t)
  const config=readConfig(fixed)
  const app=fs.readFileSync(path.join(config.new,'index.html'),'utf8')
  config.new=path.join(out,'app')
  fs.mkdirSync(config.new)
  fs.writeFileSync(path.join(config.new,'index.html'),transform(app))
  const result=await run({...config,timeoutMs:750,screenshots:false,...patch},out,engine)
  if (result.url) await assert.rejects(fetch(result.url,{signal:AbortSignal.timeout(2000)}))
  return result
}

test('broken CLI returns 1 despite unchanged, nonempty legacy bytes',async t=>{
  const dir=path.join(temp(t),'result')
  cli(broken,dir,1)
  const r=JSON.parse(fs.readFileSync(path.join(dir,'result.json')))
  assert.equal(r.status,'FAIL')
  assert.ok(r.baseline && r.swapped)
  assert.deepEqual(r.checks.filter(c=>c.type==='count').map(c=>c.actual),[0,3,0])
  assert.equal(r.storage[0].change,'unchanged')
  assert.ok(r.storage[0].before.length>0)
  assert.equal(r.checks.filter(c=>!c.pass).length,4)
  const browser=await chromium.launch({chromiumSandbox:true})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  await page.goto(pathToFileURL(path.join(dir,'index.html')).href)
  assert.equal(await page.locator('script').count(),0)
  assert.deepEqual(await page.locator('img').evaluateAll(images=>images.map(i=>[i.naturalWidth,i.naturalHeight])),[[960,540],[960,540]])
  for(const href of await page.locator('a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))))
    assert.ok(fs.existsSync(path.join(dir,href)))
  for(const width of [375,1280]){
    await page.setViewportSize({width,height:850})
    assert.equal(await page.evaluate(()=>document.body.scrollWidth),width)
  }
})

test('fixed upgrade passes twice, preserves edited and untouched notes on reload',t=>{
  for(let n=0;n<2;n++){
    const dir=path.join(temp(t),'result')
    cli(fixed,dir,0)
    const r=JSON.parse(fs.readFileSync(path.join(dir,'result.json')))
    assert.equal(r.status,'PASS')
    assert.equal(r.checks[0].actual,0)
    assert.equal(r.checks.length,21)
    assert.deepEqual(r.storage.map(x=>x.change),['removed','added'])
    assert.deepEqual(r.markers.map(m=>m.version),['1.0','2.0','2.0','2.0'])
    assert.ok(r.markers.every(m=>m.url===r.url))
    assert.deepEqual(r.checks.filter(c=>c.phase==='persist').map(c=>c.equals),[3,'Alpha revised','Bravo','Charlie'])
    assert.ok(fs.existsSync(path.join(dir,'persist.png')))
  }
})

test('missing browser returns 2 with an inconclusive report',t=>{
  const dir=path.join(temp(t),'result')
  cli(fixed,dir,2,{PLAYWRIGHT_BROWSERS_PATH:path.join(dir,'absent')})
  const r=JSON.parse(fs.readFileSync(path.join(dir,'result.json')))
  assert.equal(r.status,'INCONCLUSIVE')
  assert.match(r.issue,/Chromium/)
  assert.equal(r.checks.length,0)
})

test('invalid config and output collision return 2 and preserve existing files',t=>{
  const dir=temp(t)
  const path1=path.join(dir,'untouched')
  fs.writeFileSync(path1,'old')
  cli('missing.json',dir,2)
  cli(fixed,dir,2)
  assert.equal(fs.readFileSync(path1,'utf8'),'old')
  assert.deepEqual(fs.readdirSync(dir),['untouched'])
})

test('missing seed control times out and closes server',async t=>{
  const r=await scenario(t,{seed:[{type:'click',selector:'#missing'}]})
  assert.equal(r.status,'INCONCLUSIVE')
  assert.match(r.issue,/seed/)
})

test('incomplete baseline cannot pass or upgrade',async t=>{
  const r=await scenario(t,{seed:readConfig(fixed).seed.slice(0,2)})
  assert.equal(r.status,'INCONCLUSIVE')
  assert.ok(!r.baseline && !r.swapped)
})

test('an already matching label cannot prove a successful seed',async t=>{
  const label=[{type:'text',selector:'h1',equals:'Pocket Notes'}]
  const r=await scenario(t,{before:label,after:label})
  assert.equal(r.status,'INCONCLUSIVE')
  assert.match(r.issue,/already matched/)
})

test('an unapproved navigation cannot leave the scenario',async t=>{
  const r=await scenario(t,{},s=>s.replace('</script>',"location.assign('/other-page.html')</script>"))
  assert.equal(r.status,'INCONCLUSIVE')
  assert.ok(!r.complete)
})

test('version mismatch and missing ready marker are inconclusive',async t=>{
  for(const patch of [{version:{...readConfig(fixed).version,new:'9.9'}},{ready:{selector:'#never'}}]) {
    const r=await scenario(t,patch)
    assert.equal(r.status,'INCONCLUSIVE')
    assert.ok(!r.swapped)
  }
})

test('single damaged record is caught with matching counts',async t=>{
  const r=await scenario(t,{},s=>s.replace('({text})',"({text:text==='Bravo'?'corrupt':text})"))
  assert.equal(r.status,'FAIL')
  assert.deepEqual(r.checks.filter(c=>!c.pass).map(c=>c.equals),['Bravo'])
})

test('blocked cross-origin resources cannot reach a second server',async t=>{
  let hits=0
  const other=createServer((req,res)=>{hits++;res.end()})
  await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve))
  t.after(()=>other.close())
  const r=await scenario(t,{},s=>s.replace('</script>',"fetch('http://127.0.0.1:"+other.address().port+"/').catch(()=>{})</script>"))
  assert.equal(r.status,'INCONCLUSIVE')
  assert.match(r.issue,/Blocked/)
  assert.equal(hits,0)
})

test('rejects popups and suppresses app errors and unapproved storage',async t=>{
  const r=await scenario(t,{},s=>s.replace('</script>',"console.error('private-string');localStorage.setItem('private-key','secret');window.open('/')\n</script>"))
  assert.equal(r.status,'INCONCLUSIVE')
  assert.ok(r.warnings.length)
  assert.doesNotMatch(JSON.stringify(r),/private-string|private-key|secret/)
})

test('second synthetic app migrates a preference on a nested URL',async t=>{
  const dir=temp(t)
  for(const version of ['old','new']) {
    const folder=path.join(dir,version,'settings')
    fs.mkdirSync(folder,{recursive:true})
    fs.writeFileSync(path.join(folder,'index.html'), '<h1>'+version+'</h1><button>Dark</button><p></p><script>'+
      'const k="'+version+'";const p=document.querySelector("p");'+
      (version==='new'?'if(localStorage.old)localStorage.new=localStorage.old;':'')+
      'p.textContent=localStorage[k]||"Light";document.querySelector("button").onclick=()=>{p.textContent=localStorage[k]="Dark"}</script>')
  }
  const check=equals=>[{type:'text',selector:'p',equals}]
  const config={old:'old',new:'new',path:'/settings/',version:{selector:'h1',old:'old',new:'new'},
    ready:{selector:'p'},initial:check('Light'),before:check('Dark'),after:check('Dark'),
    seed:[{type:'click',selector:'button'}],storageKeys:['old','new'],refresh:true}
  const file=path.join(dir,'settings.json')
  fs.writeFileSync(file,JSON.stringify(config))
  const r=await run(readConfig(file),dir)
  assert.equal(r.status,'PASS',r.issue)
  assert.ok(r.markers.every(m=>m.url.endsWith('/settings/')))
  assert.deepEqual(r.screenshots,{})
})
