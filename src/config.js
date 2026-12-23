import fs from 'node:fs'
import path from 'node:path'

function requireThat(ok, field) {
  if (!ok) throw new Error('Invalid or missing ' + field)
}

function shape(obj, keys, field) {
  requireThat(obj && typeof obj === 'object' && !Array.isArray(obj) &&
    Object.keys(obj).every(k => keys.includes(k)), field)
}

const validText = (v, limit = 200) => typeof v === 'string' && v.trim() &&
  v.length <= limit && !/[\u0000-\u001f\u007f]/.test(v)

function selector(value, field) {
  // Simple CSS only. In particular, no Playwright engine prefixes or frame traversal.
  const part = /^(?:[a-zA-Z][\w-]*)?(?:[#.][a-zA-Z_][\w-]*|\[data-testid=(?:"[\w-]+"|'[\w-]+'|[\w-]+)\])*$/
  requireThat(validText(value, 150) && value.split(' ').every(p => p && part.test(p)), field)
}

function steps(list, field, actions = false) {
  requireThat(Array.isArray(list) && list.length && list.length <= 40, field)
  for (const [i, s] of list.entries()) {
    const id = field + '[' + i + ']'
    const kind = s?.type
    const extra = actions ? {click: [], fill: ['value']} : {text: ['equals','contains'], count: ['equals']}
    requireThat(typeof kind === 'string' && Object.hasOwn(extra, kind), id + '.type')
    shape(s, ['type','selector', ...extra[kind]], id)
    selector(s.selector, id + '.selector')
    if (kind === 'fill') requireThat(validText(s.value, 500), id + '.value')
    if (kind === 'count') requireThat(Number.isInteger(s.equals) && s.equals >= 0 && s.equals <= 5000, id + '.equals')
    if (kind === 'text') requireThat(('equals' in s) !== ('contains' in s) &&
      validText(s.equals ?? s.contains, 500), id + '.equals or .contains')
  }
  if (field === 'before' || field === 'after' || field === 'persist') {
    requireThat(list.some(s => s.type === 'text' || s.equals > 0), field + ' positive UI check')
  }
}

export function inside(parent, child) {
  const rel = path.relative(parent, child)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

export function localPath(input) {
  requireThat(validText(input, 1024) && !/^(?:[/\\]{2}|[a-z]:[^/\\])/i.test(input) &&
    !input.replace(/^[a-z]:[/\\]/i,'').includes(':'), 'local filesystem path')
  const full = path.resolve(input)
  let current = path.parse(full).root
  for (const part of full.slice(current.length).split(path.sep)) {
    requireThat(part && !/[. ]$/.test(part) && !/^(con|aux|prn|nul|com\d|lpt\d)(\.|$)/i.test(part), 'path segment')
    current = path.join(current, part)
    const info = fs.lstatSync(current, {throwIfNoEntry:false})
    requireThat(!info?.isSymbolicLink(), 'path (links are not supported)')
  }
  return full
}

export function validate(config, base) {
  shape(config, ['name','old','new','path','ready','version','initial','seed','before',
    'after','storageKeys','timeoutMs','refresh','edit','persist','screenshots'], 'scenario fields')
  const c = {name:'Upgrade test', path:'/', timeoutMs:3000, refresh:false, screenshots:false, ...config}
  requireThat(validText(c.name, 70), 'name')
  for (const key of ['old','new']) {
    requireThat(validText(c[key]) && c[key].split('/').every(v => /^[\w-][\w. -]*$/.test(v)), key + ' folder')
    c[key] = localPath(path.resolve(base, c[key]))
    requireThat(fs.statSync(c[key]).isDirectory(), key + ' folder')
  }
  requireThat(!inside(c.old,c.new) && !inside(c.new,c.old), 'distinct build folders')
  requireThat(validText(c.path) && /^\/(?:[\w-][\w.-]*\/)*[\w.-]*$/.test(c.path) &&
    !c.path.split('/').some(v => v === '..' || v === '.'), 'URL path')
  shape(c.ready, ['selector'], 'ready')
  selector(c.ready.selector, 'ready.selector')
  shape(c.version, ['selector','old','new'], 'version')
  selector(c.version.selector, 'version.selector')
  requireThat(validText(c.version.old,60) && validText(c.version.new,60) &&
    c.version.old.trim() !== c.version.new.trim(), 'distinct version markers')
  requireThat(Number.isInteger(c.timeoutMs) && c.timeoutMs >= 100 && c.timeoutMs <= 10000, 'timeoutMs')
  requireThat(typeof c.refresh === 'boolean' && typeof c.screenshots === 'boolean', 'boolean options')
  const keys = c.storageKeys
  requireThat(Array.isArray(keys) && keys.length && keys.length <= 40 &&
    new Set(keys).size === keys.length && keys.every(k => validText(k,100)), 'storageKeys')
  steps(c.initial,'initial')
  steps(c.seed,'seed',true)
  steps(c.before,'before')
  steps(c.after,'after')
  if (c.initial.some(s => s.type === 'count' && s.equals !== 0))
    throw new Error('Initial counts must describe an empty state')
  if ('edit' in c || 'persist' in c) {
    steps(c.edit,'edit',true)
    steps(c.persist,'persist')
  }
  return c
}

export function readConfig(file) {
  const full = localPath(file)
  const info = fs.statSync(full)
  requireThat(info.isFile() && info.size <= 65536, 'scenario file (64 KiB limit)')
  let config
  try { config = JSON.parse(fs.readFileSync(full,'utf8').replace(/^\uFEFF/, '')) }
  catch { throw new Error('Expected UTF-8 JSON scenario') }
  return validate(config, path.dirname(full))
}

export function outputFolder(dir, config) {
  const dest = localPath(dir)
  if ([config.old, config.new].some(src => inside(src,dest))) throw new Error('Output must be outside both builds')
  fs.mkdirSync(path.dirname(dest), {recursive:true})
  // Atomic, exclusive leaf creation. Never reuse a previous report.
  fs.mkdirSync(dest)
  return dest
}
