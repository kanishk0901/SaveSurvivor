import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'

function describe(value) {
  if (value === null) return null
  return {length:value.length, sha256:createHash('sha256').update(value,'utf16le').digest('hex')}
}

// Do not expose values or nested field names. Compare arrays in order.
function changes(a, b, depth = 0) {
  if (depth > 50) throw new Error('JSON depth limit')
  if (a === b) return 0
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return 1
  let count = 0
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    count += !Object.hasOwn(a,key) || !Object.hasOwn(b,key) ? 1 : changes(a[key],b[key],depth+1)
    if (count >= 100) return 100
  }
  return count
}

export function compare(before, after) {
  return [...new Set([...before.keys(), ...after.keys()])].sort().map(key => {
    const a = before.get(key) ?? null, b = after.get(key) ?? null
    const row = {key, before:describe(a), after:describe(b),
      change:a === b ? 'unchanged' : a === null ? 'added' : b === null ? 'removed' : 'changed'}
    if (a !== null && b !== null && a !== b) {
      try {
        const parse = text => JSON.parse(text, (_, v) => {
          if (typeof v === 'number' && !Number.isSafeInteger(v)) throw new Error('Use raw comparison')
          return v
        })
        const left = parse(a), right = parse(b)
        row.jsonChanges = changes(left,right)
        row.jsonEqual = isDeepStrictEqual(left,right)
      } catch { /* Text or deeply nested values use the raw comparison. */ }
    }
    return row
  })
}

export function verdict(result) {
  if (result.issue || !result.complete || !result.baseline || !result.swapped ||
      !result.checks.some(c => c.phase === 'after')) return 'INCONCLUSIVE'
  return result.checks.every(c => c.pass) ? 'PASS' : 'FAIL'
}
