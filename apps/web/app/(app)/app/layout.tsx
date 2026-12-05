import type { ReactNode } from 'react'

export const metadata = { title: 'Overview' }

export default function AppLayout({ children }: Readonly<{ children: ReactNode }>) {
  return children
}
