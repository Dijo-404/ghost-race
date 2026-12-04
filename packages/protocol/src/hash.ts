import type { Plan } from './types.js'

function number(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e15) throw new RangeError(`number out of range: ${n}`)
  const s = String(n)
  const dot = s.indexOf('.')
  if (s.includes('e') || (dot >= 0 && s.length - dot - 1 > 4)) throw new RangeError(`number not plain decimal: ${s}`)
  return s
}

function serialize(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number') return number(value)
  if (Array.isArray(value)) return `[${value.map(serialize).join(',')}]`
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
    return `{${keys.map((k) => `${JSON.stringify(k)}:${serialize(obj[k])}`).join(',')}}`
  }
  throw new TypeError(`unsupported value type: ${typeof value}`)
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function canonicalize(plan: Plan): string {
  return serialize(plan)
}

export function generateSalt(): string {
  return hex(globalThis.crypto.getRandomValues(new Uint8Array(32)))
}

export async function commitmentOf(plan: Plan, salt: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${canonicalize(plan)}|${salt}`)
  return hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)))
}
