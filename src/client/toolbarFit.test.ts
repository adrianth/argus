import { describe, expect, it } from 'vitest'
import { computeToolbarFit, type ToolbarMetrics } from './toolbarFit'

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
