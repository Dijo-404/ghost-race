'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/Button'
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
    <>
      <Button variant="secondary" size="lg" className="w-full" onClick={copy}>
        {LABEL[state]}
      </Button>
      <span role="status" className="sr-only">
        {state === 'idle' ? '' : LABEL[state]}
      </span>
    </>
  )
}
