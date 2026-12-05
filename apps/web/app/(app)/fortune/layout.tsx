import type { ReactNode } from 'react'

export const metadata = { title: 'Fortune' }

export default function FortuneLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children
}
