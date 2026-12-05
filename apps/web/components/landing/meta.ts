import type { Metadata } from 'next'

const TITLE = 'Ghost Race: race an AI trader sealed on Hedera'
const DESCRIPTION =
  'Ghost Race is a testnet game where an AI trader commits its move as a hash on Hedera before each round opens. Re-check every round in your browser.'

export const landingMetadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: 'Ghost Race' },
}
