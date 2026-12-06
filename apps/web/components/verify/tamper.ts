import type { RevealMessage } from '@ghost/protocol/types'
import type { ConsensusMessage } from '@ghost/protocol/verify'

// Changes exactly one character so the tampered copy keeps the salt's length and format.
export function tamperSalt(salt: string): string {
  if (salt.length === 0) throw new RangeError('salt is empty')
  const first = salt[0] === '0' ? '1' : '0'
  return first + salt.slice(1)
}

export function tamperedReveal(reveal: ConsensusMessage<RevealMessage>): ConsensusMessage<RevealMessage> {
  return { ...reveal, message: { ...reveal.message, salt: tamperSalt(reveal.message.salt) } }
}
