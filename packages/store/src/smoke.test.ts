import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createPool } from './index.js'

const root = new URL('../', import.meta.url)
const schema = readFileSync(new URL('schema.sql', root), 'utf8')
const typesSource = readFileSync(new URL('src/types.ts', root), 'utf8')

describe('store', () => {
  it('exports createPool as a function', () => {
    expect(createPool).toBeTypeOf('function')
  })

  it('has a Row type for every table in schema.sql', () => {
    const tables = [...schema.matchAll(/create table if not exists (\w+)/g)].flatMap((m) => (m[1] ? [m[1]] : []))
    expect(tables.length).toBeGreaterThan(0)
    for (const table of tables) {
      const name = `${table.split('_').map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`).join('')}Row`
      expect(typesSource, `missing interface ${name}`).toMatch(new RegExp(`export interface ${name} `))
    }
  })
})
