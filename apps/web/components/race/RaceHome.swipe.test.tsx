// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentRound } from '../../lib/api.types'
import { RaceHome } from './RaceHome'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ROUND: CurrentRound = {
  id: 'r-2026-12-05T10:55Z',
  state: 'entry',
  opensAt: '2026-12-05T10:55:00Z',
  entryClosesAt: '2026-12-05T10:56:00Z',
  closesAt: '2026-12-05T11:00:00Z',
  entryFeeTinybar: '50000000',
  commit: null,
  openQuote: null,
  serverTime: '2026-12-05T10:55:12Z',
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function mount(onPick: (c: string) => void, onSit: () => void) {
  act(() => {
    root.render(
      <RaceHome round={ROUND} samples={null} nowMs={Date.parse('2026-12-05T10:55:12Z')} error={null} pick={{ status: 'idle' }} onPick={onPick} onSit={onSit} />,
    )
  })
  return host.querySelector('button') as HTMLButtonElement
}

function pointer(type: 'pointerdown' | 'pointerup', target: HTMLElement, x: number, y: number) {
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
}

// A drag that ends on UP makes the browser also click UP; that click must not act again.
describe('RaceHome swipe and click', () => {
  it('left swipe opens SIT and the click on UP that follows sends nothing', () => {
    const onPick = vi.fn()
    const onSit = vi.fn()
    const up = mount(onPick, onSit)
    act(() => {
      pointer('pointerdown', up, 200, 300)
      pointer('pointerup', up, 120, 300)
    })
    act(() => up.click())
    expect(onSit).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
  })

  it('up swipe picks UP once, and the click that follows does not pick again', () => {
    const onPick = vi.fn()
    const up = mount(onPick, vi.fn())
    act(() => {
      pointer('pointerdown', up, 200, 300)
      pointer('pointerup', up, 200, 220)
    })
    act(() => up.click())
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith('UP')
  })

  it('a plain tap after a swipe picks again', () => {
    const onPick = vi.fn()
    const up = mount(onPick, vi.fn())
    act(() => {
      pointer('pointerdown', up, 200, 300)
      pointer('pointerup', up, 120, 300)
    })
    act(() => up.click())
    act(() => {
      pointer('pointerdown', up, 200, 300)
      pointer('pointerup', up, 201, 301)
    })
    act(() => up.click())
    expect(onPick).toHaveBeenCalledTimes(1)
    expect(onPick).toHaveBeenCalledWith('UP')
  })

  it('a tap that is too short to be a swipe picks on click', () => {
    const onPick = vi.fn()
    const up = mount(onPick, vi.fn())
    act(() => {
      pointer('pointerdown', up, 200, 300)
      pointer('pointerup', up, 205, 300)
    })
    act(() => up.click())
    expect(onPick).toHaveBeenCalledWith('UP')
  })
})
