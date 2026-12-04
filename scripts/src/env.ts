import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function loadEnvFile(path: string): boolean {
  if (!existsSync(path)) return false
  process.loadEnvFile(path)
  return true
}

loadEnvFile(resolve(dirname(fileURLToPath(import.meta.url)), '../../.env'))

export function need(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`Missing ${name}. Set it in the repo-root .env (copy .env.example and fill in the value).`)
  }
  return value
}

export function opt(name: string, fallback: string): string {
  const value = process.env[name]
  return value === undefined || value === '' ? fallback : value
}
