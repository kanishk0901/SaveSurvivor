import {createServer} from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import {localPath} from './config.js'

const mime = new Map(Object.entries({
  '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'text/javascript',
  '.mjs':'text/javascript', '.json':'application/json', '.svg':'image/svg+xml',
  '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp',
  '.gif':'image/gif', '.ico':'image/x-icon', '.woff':'font/woff', '.woff2':'font/woff2',
  '.txt':'text/plain', '.wasm':'application/wasm'
}))

function build(root) {
  const assets = new Map()
  let bytes = 0, entries = 0
  function walk(folder, prefix) {
    for (const item of fs.readdirSync(folder, {withFileTypes:true})) {
      if (++entries > 2000 || prefix.length > 512) throw new Error('Build tree exceeds limits')
      if (item.isSymbolicLink()) throw new Error('Build contains a link')
      if (item.name.startsWith('.') || item.name === 'node_modules') continue
      const full = path.join(folder,item.name)
      const url = prefix + item.name
      if (item.isDirectory()) { walk(full,url + '/'); continue }
      const type = mime.get(path.extname(item.name).toLowerCase())
      if (!type) continue
      const info = fs.lstatSync(full)
      if (!info.isFile() || info.nlink > 1) throw new Error('Expected ordinary unlinked files')
      if (info.size > 8*1024*1024 || (bytes += info.size) > 32*1024*1024)
        throw new Error('Build exceeds 8 MiB per file or 32 MiB total')
      assets.set(url, {type, body:fs.readFileSync(full)})
    }
  }
  walk(localPath(root), '/')
  return assets
}

const policy = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "connect-src 'self'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; object-src 'none'; " +
  "worker-src 'none'; form-action 'self'; img-src 'self' data:; font-src 'self' data:"

export async function serve(config) {
  const old = build(config.old), next = build(config.new)
  let current = old
  const server = createServer((req,res) => {
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Content-Security-Policy',policy)
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), usb=(), display-capture=()')
    res.setHeader('X-DNS-Prefetch-Control','off')
    const reject = code => { res.writeHead(code); res.end() }
    if (req.headers.host !== server.address().address + ':' + server.address().port) return reject(403)
    if (!['GET','HEAD'].includes(req.method)) return reject(405)
    let key
    try { key = decodeURIComponent(req.url.split('?')[0]) } catch { return reject(400) }
    if (!key.startsWith('/') || /[\\:\0]|\/\//.test(key) || key.split('/').some(p => p.startsWith('.'))) return reject(400)
    if (key.endsWith('/')) key += 'index.html'
    const asset = current.get(key)
    if (!asset) return reject(404)
    res.writeHead(200, {'Content-Type':asset.type, 'Content-Length':asset.body.length})
    res.end(req.method === 'HEAD' ? undefined : asset.body)
  })
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const origin = 'http://127.0.0.1:' + server.address().port
  return {origin, url:origin + config.path, swap(){ current = next },
    close:() => new Promise(resolve => {server.close(resolve); server.closeAllConnections()})}
}
