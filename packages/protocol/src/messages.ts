import type { Message } from './types.js'

export type ParseResult = { ok: true; message: Message } | { ok: false; reason: string }

export function parseMessage(bytes: Uint8Array): ParseResult {
  throw new Error('not implemented')
}

export function encodeMessage(message: Message): Uint8Array {
  throw new Error('not implemented')
}
