/** Responsive layout tier for the top toolbar, ordered from widest to narrowest. */
export type ToolbarFit = 'full' | 'compact'

/** Unshrunk horizontal widths (in px) measured for the toolbar's current contents. */
export interface ToolbarMetrics {
  /** Width of the branding link (logo + gap + wordmark). */
  brandWidth: number
  /** Width of all remaining items (controls, buttons, and flex gaps including spacer gaps). */
  restWidth: number
  /** Flex gap between toolbar items. */
  gap: number
}

/**
 * Chooses the widest toolbar tier whose unshrunk items fit inside `availableWidth`.
 *
 * Cascade:
 * 1. `full`: logo + wordmark + full-width controls + buttons
 * 2. `compact`: logo + wordmark stay visible; control labels hidden; Search, Perspective, and Flow can shrink
 */
export function computeToolbarFit(availableWidth: number, metrics: ToolbarMetrics): ToolbarFit {
  const { brandWidth, restWidth, gap } = metrics
  const requiredWidth = restWidth + (brandWidth > 0 ? brandWidth + gap : 0)
  return availableWidth >= Math.ceil(requiredWidth) ? 'full' : 'compact'
}

/**
 * Horizontal offset (≤ 0) that pulls a left-aligned popover back inside the viewport when its right
 * edge would overflow, without pushing its left edge past `margin`.
 */
export function popoverOverflowShift(
  rect: { left: number; right: number },
  viewportWidth: number,
  margin = 8,
): number {
  const overflow = rect.right - (viewportWidth - margin)
  if (overflow <= 0) return 0
  return -Math.max(0, Math.min(overflow, rect.left - margin))
}

/** Returns the toolbar's inner content width available to flex items. */
export function getToolbarAvailableWidth(toolbar: HTMLElement): number {
  const style = getComputedStyle(toolbar)
  const paddingX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0)
  return Math.max(0, toolbar.clientWidth - paddingX)
}

/**
 * Measures the unshrunk natural widths of the toolbar's branding and remaining items.
 * Temporarily switches `data-fit` to `'full'` during synchronous layout measurement so
 * hidden or shrunk items report their full intrinsic sizes without painting an intermediate frame.
 */
export function measureToolbarMetrics(toolbar: HTMLElement): ToolbarMetrics | null {
  const prevFit = toolbar.dataset.fit
  toolbar.dataset.fit = 'full'
  try {
    const brandEl = toolbar.querySelector<HTMLElement>('.app-brand')
    const brandLink = toolbar.querySelector<HTMLElement>('.app-brand-link')
    const brandVisible = !!brandEl && !!brandLink && getComputedStyle(brandEl).display !== 'none'

    const style = getComputedStyle(toolbar)
    const gap = parseFloat(style.columnGap || style.gap) || 0
    const brandWidth = brandVisible ? brandLink.getBoundingClientRect().width : 0

    let restItemsWidth = 0
    let restItemCount = 0
    let spacerVisible = false
    for (const child of Array.from(toolbar.children)) {
      if (!(child instanceof HTMLElement)) continue
      if (child.classList.contains('app-brand')) continue
      if (child.classList.contains('spacer')) {
        if (getComputedStyle(child).display !== 'none') spacerVisible = true
        continue
      }
      if (getComputedStyle(child).display === 'none') continue
      restItemsWidth += child.getBoundingClientRect().width
      restItemCount += 1
    }

    // A visible `.spacer` adds one extra flex gap even at 0px; when hidden (e.g. embed mode), count only gaps between items.
    const restGapCount = spacerVisible ? restItemCount : Math.max(0, restItemCount - 1)
    const restWidth = restItemsWidth + restGapCount * gap
    return { brandWidth, restWidth, gap }
  } finally {
    if (prevFit === undefined) delete toolbar.dataset.fit
    else toolbar.dataset.fit = prevFit
  }
}
