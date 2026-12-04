// ENS reads on Sepolia for the ghost's name (records listed in docs/spec.md, ENSv2 section).

export type GhostTopics = {
  commits: string
  rounds: string
  ledger: string
}

export async function resolveAddress(_name: string): Promise<string | null> {
  throw new Error('not implemented')
}

export async function getTextRecord(_name: string, _key: string): Promise<string | null> {
  throw new Error('not implemented')
}

export async function getGhostTopics(_name: string): Promise<GhostTopics> {
  throw new Error('not implemented')
}
