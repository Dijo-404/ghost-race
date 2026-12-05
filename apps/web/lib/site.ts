// Testnet IDs for the footer. Unset values render as "Not set" rather than a made-up ID.
const REPO = 'https://github.com/Dijo-404/ghost-race'
const HASHSCAN = 'https://hashscan.io/testnet'

export const siteLinks = {
  repo: REPO,
  docs: `${REPO}/tree/main/docs`,
  architecture: `${REPO}/blob/main/docs/architecture.md`,
  contracts: `${REPO}/tree/main/docs/contracts`,
}

export type SiteIds = {
  commits: string
  rounds: string
  ledger: string
  ghostAccount: string
}

export function siteIds(): SiteIds {
  return {
    commits: process.env.NEXT_PUBLIC_TOPIC_COMMITS || '',
    rounds: process.env.NEXT_PUBLIC_TOPIC_ROUNDS || '',
    ledger: process.env.NEXT_PUBLIC_TOPIC_LEDGER || '',
    ghostAccount: process.env.NEXT_PUBLIC_GHOST_ACCOUNT_ID || '',
  }
}

export function hashscanAccount(accountId: string): string {
  return `${HASHSCAN}/account/${accountId}`
}
