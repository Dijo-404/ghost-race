import { ConnectView } from '@/components/connect/ConnectView'
import { env } from '@/lib/env'

export const metadata = { title: 'Sign in' }

export default function ConnectPage() {
  return <ConnectView configured={Boolean(env.walletConnectProjectId)} />
}
