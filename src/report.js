import fs from 'node:fs'
import path from 'node:path'

const css = fs.readFileSync(new URL('./report.css',import.meta.url),'utf8')
export const escape = value => String(value).replace(/[&<>"']/g,
  char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])
const names = {initial:'Empty state',before:'Before upgrade',after:'After upgrade',
  refresh:'Refresh',edit:'After edit',persist:'Saved edit'}
const titles = {PASS:'All visible checks passed',FAIL:'Visible data changed',INCONCLUSIVE:'Upgrade unverified'}

function table(headings, rows) {
  return `<div class="scroll"><table><thead><tr>${headings.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>`
}

function assertions(r) {
  return Object.entries(names).map(([phase,name]) => {
    const rows = r.checks.filter(s => s.phase === phase)
    if (!rows.length) return ''
    const passed = rows.filter(s => s.pass).length
    const status = passed === rows.length ? 'ok' : 'bad'
    return `<details ${status === 'bad'||phase==='after'?'open':''}><summary>${name}
      <span class="${status}">${passed} / ${rows.length} passed</span></summary>
      ${table(['Element','Expected','Observed','Result'],rows.map(s => `<tr>
      <td><code>${escape(s.selector)}</code></td><td>${s.type==='count'?'Visible count':s.contains?'Contains':'Text equals'} · ${escape(s.equals ?? s.contains)}</td>
      <td>${escape(s.actual)}</td><td class="${s.pass?'ok':'bad'}">${s.pass?'Pass':'Miss'}</td></tr>`))}
      ${phase==='persist' && r.screenshots.persist ? '<a class="detail" href="persist.png">View the saved edit ↗</a>':''}</details>`
  }).join('')
}

function storage(r) {
  const value = v => v === null ? 'Absent' :
    `${v.length} units <code title="${escape(v.sha256)}">${escape(v.sha256.slice(0,9))}…</code>`
  if (!r.storage.length) return ''
  return `<section><h2>Local storage</h2><p>Changes in keys are diagnostic. Lengths use UTF-16 code units. Values are withheld.</p>
    <div class="panel">${table(['Key','Before','After','Change'],r.storage.map(row => `<tr>
    <td><code>${escape(row.key)}</code></td><td>${value(row.before)}</td><td>${value(row.after)}</td>
    <td>${escape(row.change)}${row.jsonEqual ? ' · same JSON' : row.jsonChanges ? ' · '+row.jsonChanges+(row.jsonChanges===100?'+':'')+' differences':''}</td></tr>`))}</div></section>`
}

export function html(r) {
  const count = phase => r.checks.find(s=>s.phase===phase && s.type==='count')
  const a = count('before'), b = count('after')
  const pair = a && b && a.selector === b.selector
  const failed = r.checks.filter(c=>!c.pass).length
  const message = r.issue || (failed ? `${failed} of ${r.checks.length} checks missed their expected result.` :
    `${r.checks.length} checks passed across ${new Set(r.checks.map(c=>c.phase)).size} stages.`)
  const figures = ['before','after'].map((phase,i)=>{
    if (!r.screenshots[phase]) return ''
    const version = r.markers.find(m=>m.phase===(i?'after':'initial'))?.version
    return `<figure><figcaption>${names[phase]} <span>v${escape(version)}</span>
      ${count(phase)?`<b>${count(phase).actual} visible</b>`:''}</figcaption>
      <a href="${phase}.png"><img width="960" height="540" alt="${names[phase]} screenshot" src="${phase}.png"></a></figure>`
  }).join('')
  const tone = r.status==='PASS'?'pass':r.status==='FAIL'?'fail':'unknown'
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self' file:; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(r.status)} · ${escape(r.name)} | SaveSurvivor</title><style>${css}</style></head>
  <body class="${tone}"><header><div class="wrap">
    <span class="brand"><svg width="30" height="32" viewBox="0 0 30 32" aria-hidden="true">
    <path fill="#68e1c2" d="M15 1 28 6v9c0 7-7 13-13 16C9 28 2 22 2 15V6Z"/>
    <path stroke="#102d36" fill="none" stroke-width="3" stroke-linejoin="round" d="m8 15 5 5 9-10"/></svg>SaveSurvivor</span>
    <a href="result.json">View JSON ↗</a></div></header>
  <main class="wrap"><section class="hero"><div><div class="meta"><strong>${escape(r.status)}</strong> ${escape(r.name)}</div>
  <h1>${titles[r.status]}</h1><p>${escape(message)}</p></div>
  ${pair?`<div class="number"><span>Visible count</span>${a.actual} <i>→</i> <b>${b.actual}</b></div>`:''}</section>
  ${r.warnings.map(w=>`<p class="notice">${escape(w)}</p>`).join('')}
  ${figures?`<div class="shots">${figures}</div>`:''}
  ${r.checks.length?`<section><h2>Visible checks</h2><div class="panel">${assertions(r)}</div></section>`:''}
  ${storage(r)}
  <section><h2>Run details</h2><div class="panel details">
  <div><small>Version markers</small>${r.markers.map(m=>escape(m.version)).join(' → ') || 'Unverified'}</div>
  <div><small>Local URL</small>${escape(r.url || 'Unavailable')}</div>
  <div><small>Chromium</small>${escape(r.browser || 'Unavailable')}</div>
  <div><small>Duration</small>${(r.durationMs/1000).toFixed(2)} s</div></div></section>
  <footer>${escape(r.started)} · Synthetic scenario · Only declared checks are evaluated.</footer>
  </main></body></html>`
}

export function writeReport(result, folder) {
  for (const [file,content] of [['result.json',JSON.stringify(result,null,2)+'\n'],['index.html',html(result)]]) {
    if (Buffer.byteLength(content) > 1024*1024) throw new Error('Report exceeds size limit')
    fs.writeFileSync(path.join(folder,file),content,{flag:'wx'})
  }
}
