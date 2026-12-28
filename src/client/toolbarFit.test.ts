import { describe, expect, it } from 'vitest'
import { computePopoverPosition, computeToolbarFit, type ToolbarMetrics } from './toolbarFit'

describe('computePopoverPosition', () => {
  it('left-aligns below the anchor when the popover fits', () => {
    expect(computePopoverPosition({ left: 100, right: 240, bottom: 41 }, 248, 1200)).toEqual({
      top: 45,
      left: 100,
    })
  })

  it('right-aligns below the anchor when align is "end"', () => {
    expect(
      computePopoverPosition({ left: 1080, right: 1112, bottom: 41 }, 220, 1200, { align: 'end' }),
    ).toEqual({
      top: 45,
      left: 892,
    })
  })

  it('clamps an overflowing popover inside the right viewport margin', () => {
    expect(computePopoverPosition({ left: 255, right: 380, bottom: 41 }, 248, 390)).toEqual({
      top: 45,
      left: 134,
    })
  })

  it('clamps to the left viewport margin when the anchor is scrolled past the left edge or popover is wider than the viewport', () => {
    expect(computePopoverPosition({ left: -40, right: 80, bottom: 41 }, 248, 390)).toEqual({
      top: 45,
      left: 8,
    })
    expect(computePopoverPosition({ left: 100, right: 200, bottom: 41 }, 500, 390)).toEqual({
      top: 45,
      left: 8,
    })
  })
})

const SAMPLE_METRICS: ToolbarMetrics = {
  brandWidth: 96,
  restWidth: 1000,
  gap: 10,
}

describe('computeToolbarFit', () => {
  it('returns "full" when branding and controls fit', () => {
    expect(computeToolbarFit(1106, SAMPLE_METRICS)).toBe('full')
    expect(computeToolbarFit(1400, SAMPLE_METRICS)).toBe('full')
  })

  it('switches straight to "compact" when branding and full-width controls no longer fit', () => {
    expect(computeToolbarFit(1105, SAMPLE_METRICS)).toBe('compact')
    expect(computeToolbarFit(1000, SAMPLE_METRICS)).toBe('compact')
    expect(computeToolbarFit(640, SAMPLE_METRICS)).toBe('compact')
  })

  it('rounds fractional measured widths up so 1px overflows trigger "compact"', () => {
    const fractional: ToolbarMetrics = {
      brandWidth: 96.2,
      restWidth: 1000.1,
      gap: 10,
    }
    // 1000.1 + 96.2 + 10 = 1106.3 -> ceil = 1107
    expect(computeToolbarFit(1106, fractional)).toBe('compact')
    expect(computeToolbarFit(1107, fractional)).toBe('full')
  })

  it('uses only restWidth when brand is hidden (e.g. embed mode or brand: false)', () => {
    const noBrand: ToolbarMetrics = {
      brandWidth: 0,
      restWidth: 800,
      gap: 10,
    }
    expect(computeToolbarFit(800, noBrand)).toBe('full')
    expect(computeToolbarFit(799, noBrand)).toBe('compact')
  })
})
