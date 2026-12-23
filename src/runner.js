import {chromium} from 'playwright'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {serve} from './server.js'
import {compare, verdict} from './compare.js'

const viewport = {width:960, height:540}
const messages = {
  serve:'Could not load the local builds. Check files, links and size limits.',
  launch:'Chromium could not start. Check the Playwright browser installation and sandbox support.',
  setup:'Could not initialize a disposable browser context.',
  initial:'The old app did not start at the expected URL, ready state and version.',
  seed:'Could not complete the synthetic seed actions.',
  before:'Could not verify the original visible records.',
  after:'Could not verify the upgrade URL, ready state or version.',
  refresh:'Could not reload the upgraded app and verify its version.',
  edit:'Could not complete the declared edit actions.',
  persist:'Could not reload the edited app and verify its version.',
  capture:'Could not capture bounded storage or screenshot evidence.',
}

async function snapshot(page, keys, timeout) {
  return new Map(await page.locator('html').evaluate((_, names) => {
    const data = []
    let size = 0
    for (const name of names) {
      const value = localStorage.getItem(name)
      if ((size += value?.length ?? 0) > 262144) throw new Error('Snapshot too large')
      data.push([name,value])
    }
    return data
  },keys,{timeout}))
}

async function actions(page, steps) {
  for (const step of steps) {
    const node = page.locator('css=' + step.selector)
    await node.waitFor({state:'visible'})
    const safe = await node.evaluate(el => !el.closest('a, [download], label') &&
      !el.matches('input[type=file],input[type=password],input[type=image]'))
    if (!safe) throw new Error('Unsupported control')
    if (step.type === 'fill') await node.fill(step.value)
    else await node.click()
  }
}

// Check every assertion in a phase at the same time, including missing items.
async function checks(page, steps, phase, timeout, once = false) {
  const until = Date.now() + timeout
  let results
  do {
    const evidence = await page.locator('html').evaluate((_, assertions) => {
      const visible = el => el.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
        el.getClientRects().length > 0 && el.offsetWidth > 0 && el.offsetHeight > 0
      return assertions.map(s => {
        const nodes = Array.from(document.querySelectorAll(s.selector)).filter(visible)
        if (s.type === 'count') return {actual:nodes.length, pass:nodes.length === s.equals}
        if (nodes.length !== 1) return {actual:nodes.length ? 'ambiguous' : 'missing',pass:false}
        const text = nodes[0].innerText.trim()
        const pass = 'equals' in s ? text === s.equals : text.includes(s.contains)
        return {actual:pass ? 'matched' : 'different',pass}
      })
    }, steps, {timeout})
    results = steps.map((s,i) => ({phase, ...s, ...evidence[i]}))
    if (once || results.every(s => s.pass)) break
    await delay(65)
  } while (Date.now() < until)
  return results
}

export async function run(config, folder, engine = chromium) {
  const start = Date.now()
  let server, browser, context, timer, phase = 'serve', blocked = false, expired = false
  const result = {schema:1, name:config.name, started:new Date().toISOString(),
    viewport, markers:[], checks:[], storage:[], screenshots:{}, warnings:[],
    baseline:false, swapped:false, complete:false, issue:null}
  const warn = text => {
    if (!result.warnings.includes(text) && result.warnings.length < 8) result.warnings.push(text)
  }
  const block = () => { blocked = true }
  const timeout = config.timeoutMs
  try {
    server = await serve(config)
    result.url = server.url
    phase = 'launch'
    browser = await engine.launch({headless:true, chromiumSandbox:true, timeout:15000,
      args:['--disable-extensions','--disable-background-networking',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
    result.browser = browser.version()
    timer = setTimeout(() => { expired = true; browser.close().catch(() => {}) },60000)
    phase = 'setup'
    context = await browser.newContext({viewport, serviceWorkers:'block',acceptDownloads:false,
      permissions:[], reducedMotion:'reduce', locale:'en-US',timezoneId:'UTC'})
    context.setDefaultTimeout(timeout)
    const page = await context.newPage()
    context.on('page',other => { block(); other.close().catch(() => {}) })
    page.on('filechooser',block)
    page.on('download',item => { block(); item.cancel().catch(() => {}) })
    page.on('dialog',dialog => { block(); dialog.dismiss().catch(() => {}) })
    page.on('pageerror',() => warn('The app raised a JavaScript error. Details withheld.'))
    page.on('console',msg => {
      if (msg.type() === 'error') warn('The app logged a console error. Details withheld.')
    })
    await context.exposeBinding('__saveSurvivorBlocked',block)
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', () => window.__saveSurvivorBlocked())
      Object.defineProperty(window,'open',{value:() => {window.__saveSurvivorBlocked(); return null}})
      for (const key of ['RTCPeerConnection','webkitRTCPeerConnection','WebTransport']) {
        Object.defineProperty(window,key,{value:undefined})
      }
    })
    await context.routeWebSocket('**/*', socket => { block(); socket.close().catch(() => {}) })
    await context.route('**/*', async route => {
      const request = route.request()
      const url = new URL(request.url())
      if (url.origin !== server.origin || url.username || url.password ||
          !['GET','HEAD'].includes(request.method()) ||
          (request.isNavigationRequest() && request.url() !== server.url)) {
        block()
        await route.abort('blockedbyclient').catch(() => {})
      } else await route.continue().catch(() => {})
    })
    function guard() {
      if (blocked || expired || page.url() !== server.url || page.isClosed()) throw new Error('Isolation')
    }
    async function load(stage, version) {
      phase = stage
      const response = stage === 'initial' ? await page.goto(server.url) : await page.reload()
      guard()
      if (!response?.ok()) throw new Error('HTTP status')
      await page.locator('css=' + config.ready.selector).waitFor({state:'visible'})
      const marker = page.locator('css=' + config.version.selector)
      await marker.waitFor({state:'visible'})
      const actual = (await marker.innerText()).trim()
      if (actual !== config.version[version]) throw new Error('Wrong version')
      result.markers.push({phase:stage,version:actual,url:page.url()})
    }
    async function check(stage, assertions) {
      phase = stage
      const rows = await checks(page,assertions,stage,timeout)
      guard()
      result.checks.push(...rows)
      return rows.every(r => r.pass)
    }
    async function capture(stage) {
      phase = 'capture'
      const values = await snapshot(page,config.storageKeys,timeout)
      if (config.screenshots) {
        const file = stage + '.png'
        await page.screenshot({path:path.join(folder,file),animations:'disabled',timeout})
        result.screenshots[stage] = file
      }
      guard()
      return values
    }
    await load('initial','old')
    if (!await check('initial',config.initial)) result.issue = 'Initial state did not match the declared empty state.'
    if (!result.issue) {
      const existing = await checks(page,config.before,'before',timeout,true)
      if (existing.every(s => s.pass)) result.issue = 'Baseline already matched before seeding. Check the scenario.'
    }
    if (!result.issue) {
      phase = 'seed'
      await actions(page,config.seed)
      result.baseline = await check('before',config.before)
      if (!result.baseline) result.issue = messages.before
    }
    if (result.baseline) {
      const before = await capture('before')
      server.swap()
      await load('after','new')
      result.swapped = true
      let intact = await check('after',config.after)
      const after = await capture('after')
      result.storage = compare(before,after)
      if (intact && config.refresh) {
        await load('refresh','new')
        intact = await check('refresh',config.after)
      }
      if (intact && config.edit) {
        phase = 'edit'
        await actions(page,config.edit)
        if (await check('edit',config.persist)) {
          await load('persist','new')
          await check('persist',config.persist)
          await capture('persist')
        }
      }
      guard()
      result.complete = true
    }
  } catch {
    result.issue = messages[phase] ?? 'A required check could not run.'
  } finally {
    clearTimeout(timer)
    await context?.close().catch(() => warn('Context cleanup failed.'))
    await browser?.close().catch(() => warn('Browser cleanup failed.'))
    await server?.close()
  }
  if (blocked) result.issue = 'Blocked a disallowed request, navigation, dialog or browser capability.'
  if (expired) result.issue = 'Scenario exceeded the 60 second execution limit.'
  result.durationMs = Date.now() - start
  result.status = verdict(result)
  return result
}
