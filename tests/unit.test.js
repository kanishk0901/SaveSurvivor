import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {readConfig, validate, outputFolder} from '../src/config.js'
import {serve} from '../src/server.js'
import {compare,verdict} from '../src/compare.js'
import {html} from '../src/report.js'

const base = path.resolve('examples/notes')
const scenario = JSON.parse(fs.readFileSync(path.join(base,'fixed.json')))
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'survivor-'))
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('accepts both example scenarios and resolves relative to config', () => {
  for (const name of ['fixed','broken']) assert.equal(readConfig(path.join(base,name+'.json')).old,path.join(base,'v1'))
})

test('rejects missing and malformed files', t => {
  const file = path.join(temp(t),'test.json')
  assert.throws(()=>readConfig(file))
  fs.writeFileSync(file,'{"bad":')
  assert.throws(()=>readConfig(file),/JSON/)
})

test('rejects invalid stages, excessive timeouts and arbitrary commands', () => {
  for (const patch of [{seed:[]},{after:[]},{before:[]},{initial:[]},{old:'../notes/v1'},
    {new:'C:/somewhere'},{new:'v1'},{path:'//remote/'},{path:'/../config'},
    {ready:{selector:'xpath=//x'}},{after:[{type:'count',selector:'li',equals:0}]},
    {seed:[{type:'eval',value:'alert(1)'}]},{script:'run'},{timeoutMs:0},{timeoutMs:20000},
    {storageKeys:['a','a']},{version:{...scenario.version,new:'1.0'}},
    {edit:null},{persist:[]},{screenshots:'true'},{seed:[{type:'click',selector:'a >> css=body'}]}]) {
    assert.throws(()=>validate({...scenario,...patch},base))
  }
})

test('never reuse reports or place output under a build',t=>{
  const config = validate(scenario,base)
  const dest = path.join(temp(t),'out')
  assert.equal(outputFolder(dest,config),dest)
  assert.throws(()=>outputFolder(dest,config))
  assert.throws(()=>outputFolder(path.join(config.old,'reports'),config))
})

test('refuses symbolic links and junctions',async t=>{
  const root=temp(t)
  const old=path.join(root,'app')
  fs.mkdirSync(old)
  fs.symlinkSync(base,path.join(old,'link'),process.platform==='win32'?'junction':'dir')
  assert.throws(()=>outputFolder(path.join(old,'link','temp'),validate(scenario,base)))
  await assert.rejects(serve({old,new:path.join(base,'v1'),path:'/'}),/link/)
})

test('serves both snapshots on one address without caching, rejects escapes and other hosts',async t=>{
  const server=await serve(validate(scenario,base))
  t.after(server.close)
  const response=await fetch(server.url)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.match(response.headers.get('content-type'),/text\/html/)
  assert.match(await response.text(),/>1.0</)
  server.swap()
  assert.match(await (await fetch(server.url)).text(),/>2.0</)
  for(const [url,host] of [['/../fixed.json'],['/%2e%2e%2ffixed.json'],['/a%5cb'],['/%ZZ'],['/','other.local']]){
    const status=await new Promise((resolve,reject)=>{
      http.get(server.origin,{path:url,headers:host?{host}:{}},r=>{r.resume(); resolve(r.statusCode)}).on('error',reject)
    })
    assert.ok(status>=400)
  }
})

test('storage metadata distinguishes absent, empty and changed without exposing values',()=>{
  const diff=compare(new Map([['a',''],['b','secret'],['c','plain'],['d','no']]),
    new Map([['a',null],['b','other'],['c','plain'],['z','']]))
  assert.deepEqual(diff.map(x=>x.change),['removed','changed','unchanged','removed','added'])
  assert.equal(diff[0].before.length,0)
  assert.equal(diff[0].after,null)
  assert.ok(!JSON.stringify(diff).includes('secret'))
})

test('compares JSON objects independent of key order and preserves array order',()=>{
  const diff=(a,b)=>compare(new Map([['k',a]]),new Map([['k',b]]))[0]
  assert.equal(diff('{"a":1,"b":2}','{"b":2,"a":1}').jsonEqual,true)
  assert.equal(diff('[1,2]','[2,1]').jsonChanges,2)
  assert.equal(diff('not JSON','{').jsonEqual,undefined)
  assert.equal(diff('9007199254740992','9007199254740993').jsonEqual,undefined)
})

test('an incomplete scenario never passes',()=>{
  const r={complete:true,baseline:true,swapped:true,checks:[{phase:'after',pass:true}]}
  assert.equal(verdict(r),'PASS')
  assert.equal(verdict({...r,checks:[]}),'INCONCLUSIVE')
  r.checks[0].pass=false
  assert.equal(verdict(r),'FAIL')
  assert.equal(verdict({...r,issue:'blocked'}),'INCONCLUSIVE')
})

test('generated reports escape selectors, keys, names and warnings',()=>{
  const tag='<script>alert("x")</script>'
  const page=html({status:'INCONCLUSIVE',name:tag,markers:[],checks:[{phase:'before',type:'text',equals:tag,selector:tag,actual:tag}],
    warnings:[tag],storage:[{key:tag,change:'added',before:null,after:null}],screenshots:{},durationMs:1})
  assert.doesNotMatch(page,/<script/i)
  assert.match(page,/&lt;script&gt;/)
  assert.match(page,/default-src 'none'/)
})
