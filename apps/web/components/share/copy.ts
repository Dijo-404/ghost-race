import type { Fortune } from '../../lib/api.types'

const HEADLINE_COLOR = { sealed: '#ebe9e3', win: '#3fc283', fail: '#e5544c' }

export function scored(fortune: Fortune): boolean {
  return typeof fortune.outcome?.hit === 'boolean'
}

export function ogCopy(fortune: Fortune): { headline: string; detail: string; color: string } {
  if (fortune.state === 'sealed') {
    return {
      headline: 'Sealed fortune',
      detail: `Cracks open at ${new Date(fortune.deadline).toUTCString()}.`,
      color: HEADLINE_COLOR.sealed,
    }
  }
  if (fortune.state === 'void') {
    return { headline: 'No reveal in time', detail: '', color: HEADLINE_COLOR.fail }
  }
  if (!scored(fortune)) {
    return { headline: 'Revealed, no result yet', detail: fortune.reveal?.plan.text ?? '', color: HEADLINE_COLOR.sealed }
  }
  return {
    headline: fortune.outcome?.hit ? 'Called it' : 'Wrong',
    detail: fortune.reveal?.plan.text ?? '',
    color: fortune.outcome?.hit ? HEADLINE_COLOR.win : HEADLINE_COLOR.fail,
  }
}

export function copyText(text: string, clipboard: Pick<Clipboard, 'writeText'>): Promise<void> {
  return clipboard.writeText(text)
}

export function safeUrl(url: string): string | null {
  return /^https:\/\//.test(url) ? url : null
}

export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i

export function siteOrigin(host: string | null, proto: string | null): string {
  const safeHost = host && HOST.test(host) ? host : 'localhost:3000'
  return `${proto === 'https' ? 'https' : 'http'}://${safeHost}`
}
