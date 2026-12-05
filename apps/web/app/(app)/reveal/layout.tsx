import type { ReactNode } from 'react'

export const metadata = { title: 'Reveal' }

export default function RevealLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children
}
