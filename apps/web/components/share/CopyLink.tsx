'use client'

import { useState } from 'react'
import { copyText } from './copy'

const LABEL = { idle: 'Copy link', copied: 'Link copied', failed: 'Copy failed' }

export function CopyLink() {
  const [state, setState] = useState<keyof typeof LABEL>('idle')

  async function copy() {
    try {
      await copyText(window.location.href, navigator.clipboard)
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="w-full rounded-md border border-line bg-panel px-4 py-3 text-sm"
    >
      {LABEL[state]}
    </button>
  )
}
