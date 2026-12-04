const NETWORKS = ['testnet', 'mainnet', 'previewnet']
const HEDERA_ID = /^\d+\.\d+\.\d+$/
const TX_HASH = /^0x[0-9a-fA-F]{64}$/

export function isTxHash(value: string): boolean {
  return TX_HASH.test(value)
}

function hederaNetwork(network: string): string {
  if (!NETWORKS.includes(network)) throw new TypeError(`unknown Hedera network: ${network}`)
  return network
}

function hederaId(id: string): string {
  if (!HEDERA_ID.test(id)) throw new TypeError(`not a Hedera ID: ${id}`)
  return id
}

export function hashscanTopic(network: string, topicId: string): string {
  return `https://hashscan.io/${hederaNetwork(network)}/topic/${hederaId(topicId)}`
}

export function hashscanAccount(network: string, accountId: string): string {
  return `https://hashscan.io/${hederaNetwork(network)}/account/${hederaId(accountId)}`
}

export function sepoliaTx(hash: string): string {
  if (!isTxHash(hash)) throw new TypeError(`not an EVM transaction hash: ${hash}`)
  return `https://sepolia.etherscan.io/tx/${hash}`
}
