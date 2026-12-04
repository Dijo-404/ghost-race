const HASHSCAN = 'https://hashscan.io/testnet'
const HEDERA_TX = /^(0\.0\.\d+)@(\d+)\.(\d{1,9})$/

export function hashscanTx(txId: string): string {
  const match = HEDERA_TX.exec(txId)
  if (!match) throw new Error(`Not a Hedera transaction ID: ${txId}`)
  return `${HASHSCAN}/transaction/${match[1]}-${match[2]}-${match[3]}`
}

export function hashscanTopic(topicId: string): string {
  return `${HASHSCAN}/topic/${topicId}`
}

export function sepoliaTx(hash: string): string {
  return `https://sepolia.etherscan.io/tx/${hash}`
}

export function ensApp(name: string): string {
  return `https://app.ens.domains/${name}`
}
