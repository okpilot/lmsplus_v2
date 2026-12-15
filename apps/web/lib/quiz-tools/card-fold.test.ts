import { describe, expect, it } from 'vitest'
import { defaultCardPos, foldAnchor, foldedTop } from './card-fold'

describe('foldAnchor', () => {
  it('anchors the top edge when the card centre is in the upper half', () => {
    expect(foldAnchor({ top: 100, height: 200, containerH: 600 })).toEqual({
      anchor: 'top',
      edge: 100,
    })
  })

  it('anchors the bottom edge when the card centre is in the lower half', () => {
    expect(foldAnchor({ top: 380, height: 200, containerH: 600 })).toEqual({
      anchor: 'bottom',
      edge: 580,
    })
  })

  it('anchors the bottom edge of a tall card whose top is above the midline but whose centre is below', () => {
    expect(foldAnchor({ top: 364, height: 420, containerH: 800 })).toEqual({
      anchor: 'bottom',
      edge: 784,
    })
  })

  it('folds a full-height card to the bottom and restores it to the top', () => {
    const fold = foldAnchor({ top: 0, height: 600, containerH: 600 })
    expect(fold).toEqual({ anchor: 'bottom', edge: 600 })
    expect(foldedTop({ fold, height: 40, containerH: 600 })).toBe(560)
    const back = foldAnchor({ top: 560, height: 40, containerH: 600 })
    expect(foldedTop({ fold: back, height: 600, containerH: 600 })).toBe(0)
  })
})

describe('foldedTop', () => {
  it('keeps the top edge when anchored to the top', () => {
    expect(foldedTop({ fold: { anchor: 'top', edge: 100 }, height: 40, containerH: 600 })).toBe(100)
  })

  it('keeps the bottom edge when anchored to the bottom', () => {
    expect(foldedTop({ fold: { anchor: 'bottom', edge: 580 }, height: 40, containerH: 600 })).toBe(
      540,
    )
  })

  it('clamps a restored card that would grow past the bottom back inside', () => {
    expect(foldedTop({ fold: { anchor: 'top', edge: 560 }, height: 200, containerH: 600 })).toBe(
      400,
    )
  })

  it('clamps a restored card that would grow above the top back to zero', () => {
    expect(foldedTop({ fold: { anchor: 'bottom', edge: 50 }, height: 200, containerH: 600 })).toBe(
      0,
    )
  })
})

describe('defaultCardPos', () => {
  it('places the card at the bottom-right with a 16 px margin', () => {
    expect(
      defaultCardPos({
        container: { w: 800, h: 600 },
        size: { w: 300, h: 200 },
        margin: 16,
      }),
    ).toEqual({ x: 484, y: 384 })
  })

  it('stays inside a container smaller than the card', () => {
    expect(
      defaultCardPos({ container: { w: 200, h: 100 }, size: { w: 300, h: 200 }, margin: 16 }),
    ).toEqual({ x: 0, y: 0 })
  })
})
