#!/usr/bin/env node
import path from 'node:path'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {readConfig, outputFolder} from './config.js'
import {run} from './runner.js'
import {writeReport} from './report.js'

const usage = 'savesurvivor run --config <scenario.json> [--out <new directory>]'
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version

async function main([command,...args]) {
  if (command === '--version') return console.log(version)
  if (command === '--help') return console.log(usage + '\nUse only trusted local builds with synthetic data.')
  const options = new Map()
  if (command !== 'run' || args.length % 2) throw new Error(usage)
  for (let i=0;i<args.length;i+=2) {
    if (!['--config','--out'].includes(args[i]) || options.has(args[i]) || args[i+1].startsWith('--'))
      throw new Error(usage)
    options.set(args[i],args[i+1])
  }
  if (!options.has('--config')) throw new Error(usage)
  const config = readConfig(options.get('--config'))
  const folder = outputFolder(options.get('--out') ?? path.join('reports',randomUUID()),config)
  const result = await run(config,folder)
  writeReport(result,folder)
  console.log(`${result.status}  ${result.name}  ${result.checks.filter(c=>c.pass).length}/${result.checks.length} checks passed`)
  if (result.issue) console.error(result.issue)
  console.log(path.join(folder,'index.html'))
  process.exitCode = {PASS:0, FAIL:1, INCONCLUSIVE:2}[result.status]
}

main(process.argv.slice(2)).catch(error => {
  const reason = error.code === 'EEXIST' ? 'Output already exists. Choose a new directory.' :
    error.code ? 'File operation failed (' + error.code + '). Check your paths and permissions.' : error.message
  console.error('INCONCLUSIVE  ' + reason)
  process.exitCode = 2
})
