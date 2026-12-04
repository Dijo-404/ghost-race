import type { Plan } from './types.js'

export function canonicalize(plan: Plan): string {
  throw new Error('not implemented')
}

export function generateSalt(): string {
  throw new Error('not implemented')
}

export async function commitmentOf(plan: Plan, salt: string): Promise<string> {
  throw new Error('not implemented')
}
