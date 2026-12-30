export interface RoutePoint {
  x: number
  y: number
}

export interface RouteRect {
  cx: number
  cy: number
  hw: number
  hh: number
}

export interface ConnectionRoute {
  points: readonly [RoutePoint, RoutePoint]
  sourceFace: RouteFace
  targetFace: RouteFace
}

export interface RoutableConnection {
  id: string
  source: string
  target: string
  hasReverse?: boolean
}

export interface ConnectionRoutingOptions {
  separateCrowdedConnections?: boolean
}

export type RouteStyle = 'straight' | 'sinusoid'
export type RouteFace = 'top' | 'right' | 'bottom' | 'left'

interface Attachment {
  source: RoutePoint
  target: RoutePoint
  sourceFace: RouteFace
  targetFace: RouteFace
}

type AttachmentMap = Map<string, Attachment>

export const ROUTE_CLEARANCE = 10
export const SOURCE_ATTACHMENT_MAX_DRIFT = 24
const ENDPOINT_MARGIN = 10
const EPS = 1e-6

const add = (a: RoutePoint, b: RoutePoint): RoutePoint => ({ x: a.x + b.x, y: a.y + b.y })
const sub = (a: RoutePoint, b: RoutePoint): RoutePoint => ({ x: a.x - b.x, y: a.y - b.y })
const mul = (p: RoutePoint, n: number): RoutePoint => ({ x: p.x * n, y: p.y * n })
const dot = (a: RoutePoint, b: RoutePoint): number => a.x * b.x + a.y * b.y
const length = (p: RoutePoint): number => Math.hypot(p.x, p.y)
const lerp = (a: RoutePoint, b: RoutePoint, t: number): RoutePoint => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const isHorizontalFace = (face: RouteFace): boolean => face === 'top' || face === 'bottom'
const faceCoordinate = (point: RoutePoint, face: RouteFace): number => isHorizontalFace(face) ? point.x : point.y
const withFaceCoordinate = (point: RoutePoint, face: RouteFace, value: number): RoutePoint =>
  isHorizontalFace(face) ? { x: value, y: point.y } : { x: point.x, y: value }
const faceBounds = (rect: RouteRect, face: RouteFace): [number, number] => {
  const center = isHorizontalFace(face) ? rect.cx : rect.cy
  const half = isHorizontalFace(face) ? rect.hw : rect.hh
  const inset = Math.min(ENDPOINT_MARGIN, half)
  return [center - half + inset, center + half - inset]
}
function addToGroup<K, V>(groups: Map<K, V[]>, key: K, value: V) {
  const group = groups.get(key)
  if (group) group.push(value)
  else groups.set(key, [value])
}

function borderPoint(rect: RouteRect, toward: RoutePoint): RoutePoint {
  const dx = toward.x - rect.cx
  const dy = toward.y - rect.cy
  if (Math.abs(dx) < EPS && Math.abs(dy) < EPS) return { x: rect.cx, y: rect.cy }
  const scale = Math.min(
    Math.abs(dx) < EPS ? Infinity : rect.hw / Math.abs(dx),
    Math.abs(dy) < EPS ? Infinity : rect.hh / Math.abs(dy),
  )
  return { x: rect.cx + dx * scale, y: rect.cy + dy * scale }
}

function faceOf(rect: RouteRect, p: RoutePoint): RouteFace {
  const dx = (p.x - rect.cx) / (rect.hw || 1)
  const dy = (p.y - rect.cy) / (rect.hh || 1)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

function endpointSlotKey(edge: RoutableConnection, end: 'source' | 'target'): string {
  if (!edge.hasReverse) return `edge:${edge.id}:${end}`
  const pairKey = edge.source < edge.target ? `${edge.source}\0${edge.target}` : `${edge.target}\0${edge.source}`
  return `pair:${pairKey}`
}

function fanAttachments(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  separateCrowdedConnections: boolean,
): AttachmentMap {
  type Endpoint = {
    edgeId: string
    end: 'source' | 'target'
    point: RoutePoint
    other: RoutePoint
    face: RouteFace
    slotKey: string
  }
  const endpoints = new Map<string, Endpoint[]>()
  const out: AttachmentMap = new Map()
  for (const edge of edges) {
    const sr = rects.get(edge.source)
    const tr = rects.get(edge.target)
    if (!sr || !tr) continue
    const sc = { x: sr.cx, y: sr.cy }
    const tc = { x: tr.cx, y: tr.cy }
    const source = borderPoint(sr, tc)
    const target = borderPoint(tr, sc)
    const sourceFace = faceOf(sr, source)
    const targetFace = faceOf(tr, target)
    out.set(edge.id, { source, target, sourceFace, targetFace })
    if (!separateCrowdedConnections) continue
    for (const [nodeId, end, point, other, face] of [
      [edge.source, 'source', source, tc, sourceFace],
      [edge.target, 'target', target, sc, targetFace],
    ] as const) {
      const key = `${nodeId}\0${face}`
      addToGroup(endpoints, key, {
        edgeId: edge.id,
        end,
        point,
        other,
        face,
        slotKey: endpointSlotKey(edge, end),
      })
    }
  }
  if (!separateCrowdedConnections) return out

  for (const [key, list] of endpoints) {
    if (list.length < 2) continue
    const nodeId = key.slice(0, key.indexOf('\0'))
    const rect = rects.get(nodeId)
    if (!rect) continue
    const horizontal = isHorizontalFace(list[0].face)
    const slotGroups = new Map<string, Endpoint[]>()
    for (const item of list) addToGroup(slotGroups, item.slotKey, item)
    const slots = [...slotGroups.entries()].map(([slotKey, members]) => ({
      slotKey,
      members,
      point: members[0].point,
      other: members[0].other,
    }))
    if (slots.length < 2) continue
    slots.sort((a, b) => {
      const natural = (horizontal ? a.point.x - b.point.x : a.point.y - b.point.y)
      if (Math.abs(natural) > EPS) return natural
      const geometric = horizontal ? a.other.x - b.other.x : a.other.y - b.other.y
      return Math.abs(geometric) > EPS ? geometric : a.slotKey.localeCompare(b.slotKey)
    })
    const [lo, hi] = faceBounds(rect, list[0].face)
    const natural = slots.map((item) => faceCoordinate(item.point, list[0].face))
    for (let start = 0; start < slots.length;) {
      let end = start + 1
      while (end < slots.length && natural[end] - natural[end - 1] < ROUTE_CLEARANCE - EPS) end++
      if (end - start > 1) {
        const count = end - start
        const span = (count - 1) * ROUTE_CLEARANCE
        const center = natural.slice(start, end).reduce((sum, value) => sum + value, 0) / count
        const first = span <= hi - lo ? clamp(center - span / 2, lo, hi - span) : lo
        for (let i = start; i < end; i++) {
          const value = count === 1
            ? center
            : span <= hi - lo
              ? first + (i - start) * ROUTE_CLEARANCE
              : lo + ((hi - lo) * (i - start)) / (count - 1)
          for (const item of slots[i].members) {
            const pair = out.get(item.edgeId)
            if (!pair) continue
            pair[item.end] = withFaceCoordinate(item.point, item.face, value)
          }
        }
      }
      start = end
    }
  }
  return out
}

/**
 * Coordinates source/target shifts when both attachments slide on parallel faces. This preserves the
 * center-directed connector angle whenever both faces have room, while retaining crowded-face clearance.
 */
function harmonizeAttachmentOffsets(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  attachments: AttachmentMap,
) {
  const endpoint = (edge: RoutableConnection, end: 'source' | 'target') => {
    const pair = attachments.get(edge.id)!
    const nodeId = end === 'source' ? edge.source : edge.target
    const otherId = end === 'source' ? edge.target : edge.source
    const face = end === 'source' ? pair.sourceFace : pair.targetFace
    const point = end === 'source' ? pair.source : pair.target
    const rect = rects.get(nodeId)!
    const other = rects.get(otherId)!
    const natural = borderPoint(rect, { x: other.cx, y: other.cy })
    return { pair, edge, nodeId, face, point, natural, rect, slotKey: endpointSlotKey(edge, end), end }
  }
  const allEndpoints = edges.flatMap((edge) => [
    { edge, end: 'source' as const },
    { edge, end: 'target' as const },
  ])
  const bounds = (state: ReturnType<typeof endpoint>): [number, number] => {
    let [lo, hi] = faceBounds(state.rect, state.face)
    if (state.end === 'source' && !state.edge.hasReverse) {
      const natural = faceCoordinate(state.natural, state.face)
      lo = Math.max(lo, natural - SOURCE_ATTACHMENT_MAX_DRIFT)
      hi = Math.min(hi, natural + SOURCE_ATTACHMENT_MAX_DRIFT)
    }
    return [lo, hi]
  }
  const crowdingPenalty = (state: ReturnType<typeof endpoint>, value: number) => {
    let penalty = 0
    for (const candidate of allEndpoints) {
      const other = endpoint(candidate.edge, candidate.end)
      if (other.nodeId !== state.nodeId || other.face !== state.face || other.slotKey === state.slotKey) continue
      penalty += Math.max(0, ROUTE_CLEARANCE - Math.abs(value - faceCoordinate(other.point, other.face)))
    }
    return penalty
  }
  const setCoordinate = (state: ReturnType<typeof endpoint>, value: number) => {
    state.pair[state.end] = withFaceCoordinate(state.point, state.face, value)
  }

  for (const edge of [...edges].sort((a, b) => a.id.localeCompare(b.id))) {
    if (edge.hasReverse || !attachments.has(edge.id)) continue
    const source = endpoint(edge, 'source')
    const target = endpoint(edge, 'target')
    if (isHorizontalFace(source.face) !== isHorizontalFace(target.face)) continue
    const sourceNatural = faceCoordinate(source.natural, source.face)
    const targetNatural = faceCoordinate(target.natural, target.face)
    const sourceDelta = faceCoordinate(source.point, source.face) - sourceNatural
    const targetDelta = faceCoordinate(target.point, target.face) - targetNatural
    if (Math.abs(sourceDelta - targetDelta) <= EPS) continue

    const [sourceLo, sourceHi] = bounds(source)
    const [targetLo, targetHi] = bounds(target)
    const deltaLo = Math.max(sourceLo - sourceNatural, targetLo - targetNatural)
    const deltaHi = Math.min(sourceHi - sourceNatural, targetHi - targetNatural)
    if (deltaLo > deltaHi + EPS) continue
    const candidates = [...new Set([
      clamp(0, deltaLo, deltaHi),
      clamp(sourceDelta, deltaLo, deltaHi),
      clamp(targetDelta, deltaLo, deltaHi),
      clamp((sourceDelta + targetDelta) / 2, deltaLo, deltaHi),
      deltaLo,
      deltaHi,
    ])]
      .sort((a, b) => {
        const penaltyA =
          crowdingPenalty(source, sourceNatural + a) +
          crowdingPenalty(target, targetNatural + a)
        const penaltyB =
          crowdingPenalty(source, sourceNatural + b) +
          crowdingPenalty(target, targetNatural + b)
        if (Math.abs(penaltyA - penaltyB) > EPS) return penaltyA - penaltyB
        const movementA = Math.abs(a - sourceDelta) + Math.abs(a - targetDelta)
        const movementB = Math.abs(b - sourceDelta) + Math.abs(b - targetDelta)
        return movementA - movementB || Math.abs(a) - Math.abs(b)
      })
    const delta = candidates[0]
    const currentPenalty =
      crowdingPenalty(source, faceCoordinate(source.point, source.face)) +
      crowdingPenalty(target, faceCoordinate(target.point, target.face))
    const currentScore = currentPenalty + Math.abs(sourceDelta - targetDelta)
    const candidatePenalty =
      crowdingPenalty(source, sourceNatural + delta) +
      crowdingPenalty(target, targetNatural + delta)
    if (candidatePenalty >= currentScore - EPS) continue
    setCoordinate(source, sourceNatural + delta)
    setCoordinate(target, targetNatural + delta)
  }

  // Mixed-face connections cannot share a tangent offset; still keep their outgoing attachment centered.
  for (const edge of edges) {
    if (edge.hasReverse || !attachments.has(edge.id)) continue
    const source = endpoint(edge, 'source')
    const [lo, hi] = bounds(source)
    setCoordinate(source, clamp(faceCoordinate(source.point, source.face), lo, hi))
  }
}

function segmentsProperlyIntersect(
  a: RoutePoint,
  b: RoutePoint,
  c: RoutePoint,
  d: RoutePoint,
): boolean {
  const orientation = (p: RoutePoint, q: RoutePoint, r: RoutePoint) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  return (
    orientation(a, b, c) * orientation(a, b, d) < -EPS &&
    orientation(c, d, a) * orientation(c, d, b) < -EPS
  )
}

function pointToSegmentDistance(point: RoutePoint, a: RoutePoint, b: RoutePoint): number {
  const ab = sub(b, a)
  const denominator = dot(ab, ab)
  const t = denominator <= EPS ? 0 : clamp(dot(sub(point, a), ab) / denominator, 0, 1)
  return length(sub(point, add(a, mul(ab, t))))
}

function segmentDistance(a: RoutePoint, b: RoutePoint, c: RoutePoint, d: RoutePoint): number {
  if (segmentsProperlyIntersect(a, b, c, d)) return 0
  return Math.min(
    pointToSegmentDistance(a, c, d),
    pointToSegmentDistance(b, c, d),
    pointToSegmentDistance(c, a, b),
    pointToSegmentDistance(d, a, b),
  )
}

function attachmentPairCount(
  edges: readonly RoutableConnection[],
  attachments: ReadonlyMap<string, Attachment>,
  conflicts: (a: Attachment, b: Attachment) => boolean,
): number {
  let count = 0
  for (let i = 0; i < edges.length; i++) {
    const a = attachments.get(edges[i].id)
    if (!a) continue
    for (let j = i + 1; j < edges.length; j++) {
      const b = attachments.get(edges[j].id)
      if (b && conflicts(a, b)) count++
    }
  }
  return count
}

const attachmentCrossingCount = (edges: readonly RoutableConnection[], attachments: AttachmentMap): number =>
  attachmentPairCount(
    edges,
    attachments,
    (a, b) => segmentsProperlyIntersect(a.source, a.target, b.source, b.target),
  )

const attachmentConflictCount = (
  edges: readonly RoutableConnection[],
  attachments: AttachmentMap,
): number =>
  attachmentPairCount(
    edges,
    attachments,
    (a, b) => segmentDistance(a.source, a.target, b.source, b.target) < ROUTE_CLEARANCE - EPS,
  )

/**
 * Final hard invariant for each source face: preserve the angular order of outgoing attachments,
 * then contract the source fan only as far as necessary to eliminate crossings caused by targets at
 * different distances. This intentionally takes priority over other clearance.
 */
function orderOutgoingAttachments(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  attachments: AttachmentMap,
) {
  const groups = new Map<string, RoutableConnection[]>()
  for (const edge of edges) {
    const pair = attachments.get(edge.id)
    if (!pair) continue
    const key = `${edge.source}\0${pair.sourceFace}`
    addToGroup(groups, key, edge)
  }
  for (const [key, group] of groups) {
    if (group.length < 2) continue
    const sourceId = key.slice(0, key.indexOf('\0'))
    const sourceRect = rects.get(sourceId)
    if (!sourceRect) continue
    const face = attachments.get(group[0].id)!.sourceFace
    const isHorizontal = isHorizontalFace(face)
    group.sort((a, b) => {
      const ar = rects.get(a.target)!
      const br = rects.get(b.target)!
      const aNatural = borderPoint(sourceRect, { x: ar.cx, y: ar.cy })
      const bNatural = borderPoint(sourceRect, { x: br.cx, y: br.cy })
      const geometric = isHorizontal ? aNatural.x - bNatural.x : aNatural.y - bNatural.y
      return Math.abs(geometric) > EPS ? geometric : a.id.localeCompare(b.id)
    })
    const center = isHorizontal ? sourceRect.cx : sourceRect.cy
    const [faceLo, faceHi] = faceBounds(sourceRect, face)
    const lo = Math.max(faceLo, center - SOURCE_ATTACHMENT_MAX_DRIFT)
    const hi = Math.min(faceHi, center + SOURCE_ATTACHMENT_MAX_DRIFT)
    const gap = group.length <= 1 ? 0 : Math.min(ROUTE_CLEARANCE, (hi - lo) / (group.length - 1))
    const values = group.map((edge) => {
      const point = attachments.get(edge.id)!.source
      return clamp(faceCoordinate(point, face), lo, hi)
    })
    for (let i = 1; i < values.length; i++) values[i] = Math.max(values[i], values[i - 1] + gap)
    if (values[values.length - 1] > hi) {
      const shift = values[values.length - 1] - hi
      for (let i = 0; i < values.length; i++) values[i] -= shift
    }
    for (let i = values.length - 2; i >= 0; i--) values[i] = Math.min(values[i], values[i + 1] - gap)
    if (values[0] < lo) {
      const shift = lo - values[0]
      for (let i = 0; i < values.length; i++) values[i] += shift
    }
    if (values[0] < lo - EPS || values[values.length - 1] > hi + EPS) {
      for (let i = 0; i < values.length; i++) {
        values[i] = lo + ((hi - lo) * i) / (values.length - 1)
      }
    }
    for (let i = 0; i < group.length; i++) {
      const pair = attachments.get(group[i].id)!
      pair.source = withFaceCoordinate(pair.source, face, values[i])
    }

    if (attachmentCrossingCount(group, attachments) === 0) continue

    const original = group.map((edge) => attachments.get(edge.id)!.source)
    for (let step = 63; step >= 0; step--) {
      const scale = step / 64
      for (let i = 0; i < group.length; i++) {
        const pair = attachments.get(group[i].id)!
        const value = center + (faceCoordinate(original[i], face) - center) * scale
        pair.source = withFaceCoordinate(original[i], face, value)
      }
      if (attachmentCrossingCount(group, attachments) === 0) break
    }
  }
}

function attachmentOnFace(source: RoutePoint, target: RouteRect, face: RouteFace): RoutePoint | undefined {
  const left = target.cx - target.hw
  const right = target.cx + target.hw
  const top = target.cy - target.hh
  const bottom = target.cy + target.hh
  const [xLo, xHi] = faceBounds(target, 'top')
  const [yLo, yHi] = faceBounds(target, 'left')
  const dx = target.cx - source.x
  const dy = target.cy - source.y
  if (face === 'top' || face === 'bottom') {
    const y = face === 'top' ? top : bottom
    if ((face === 'top' && source.y > top + EPS) || (face === 'bottom' && source.y < bottom - EPS)) return undefined
    const t = Math.abs(dy) < EPS ? 0 : (y - source.y) / dy
    return { x: clamp(source.x + dx * t, xLo, xHi), y }
  }
  const x = face === 'left' ? left : right
  if ((face === 'left' && source.x > left + EPS) || (face === 'right' && source.x < right - EPS)) return undefined
  const t = Math.abs(dx) < EPS ? 0 : (x - source.x) / dx
  return { x, y: clamp(source.y + dy * t, yLo, yHi) }
}

function activeConnectionGroups(edges: readonly RoutableConnection[], attachments: AttachmentMap) {
  const usable = edges.filter((edge) => !edge.hasReverse && attachments.has(edge.id))
  const byTarget = new Map<string, RoutableConnection[]>()
  const bySource = new Map<string, RoutableConnection[]>()
  for (const edge of usable) {
    addToGroup(byTarget, edge.target, edge)
    addToGroup(bySource, edge.source, edge)
  }
  return { usable, byTarget, bySource }
}

function hasTargetClearance(
  edge: RoutableConnection,
  point: RoutePoint,
  face: RouteFace,
  byTarget: ReadonlyMap<string, readonly RoutableConnection[]>,
  attachments: AttachmentMap,
): boolean {
  return (byTarget.get(edge.target) ?? []).every((other) => {
    if (other.id === edge.id) return true
    const pair = attachments.get(other.id)!
    return pair.targetFace !== face || length(sub(point, pair.target)) >= ROUTE_CLEARANCE - EPS
  })
}

/**
 * Restores the center-directed angle after outgoing ordering has moved a source attachment. Only the
 * target moves, and only when matching the source offset preserves endpoint clearance and does not
 * worsen crossings or near-intersections.
 */
function alignTargetsToFinalSources(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  attachments: AttachmentMap,
) {
  const { usable, byTarget, bySource } = activeConnectionGroups(edges, attachments)
  for (const edge of [...usable].sort((a, b) => a.id.localeCompare(b.id))) {
    const pair = attachments.get(edge.id)!
    if (isHorizontalFace(pair.sourceFace) !== isHorizontalFace(pair.targetFace)) continue
    const sourceRect = rects.get(edge.source)
    const targetRect = rects.get(edge.target)
    if (!sourceRect || !targetRect) continue
    const naturalSource = borderPoint(sourceRect, { x: targetRect.cx, y: targetRect.cy })
    const naturalTarget = borderPoint(targetRect, { x: sourceRect.cx, y: sourceRect.cy })
    const sourceDelta = faceCoordinate(pair.source, pair.sourceFace) - faceCoordinate(naturalSource, pair.sourceFace)
    const [targetLo, targetHi] = faceBounds(targetRect, pair.targetFace)
    const desired = clamp(
      faceCoordinate(naturalTarget, pair.targetFace) + sourceDelta,
      targetLo,
      targetHi,
    )
    const current = faceCoordinate(pair.target, pair.targetFace)
    if (Math.abs(desired - current) <= EPS) continue
    const candidate = withFaceCoordinate(pair.target, pair.targetFace, desired)
    const targetGroup = byTarget.get(edge.target) ?? []
    if (!hasTargetClearance(edge, candidate, pair.targetFace, byTarget, attachments)) continue
    const sourceGroup = bySource.get(edge.source) ?? []
    const targetConflictsBefore = attachmentConflictCount(targetGroup, attachments)
    const sourceCrossingsBefore = attachmentCrossingCount(sourceGroup, attachments)
    const oldTarget = pair.target
    pair.target = candidate
    const worsensTarget = attachmentConflictCount(targetGroup, attachments) > targetConflictsBefore
    const worsensSource = attachmentCrossingCount(sourceGroup, attachments) > sourceCrossingsBefore
    if (worsensTarget || worsensSource) pair.target = oldTarget
  }
}

/**
 * Moves an incoming attachment to another externally reachable target face when that removes a
 * crossing. Source attachments are never changed, and candidates that would cross another
 * connection from the same source are rejected.
 */
function avoidIncomingIntersections(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  attachments: AttachmentMap,
) {
  const { byTarget, bySource } = activeConnectionGroups(edges, attachments)
  const angleChange = (source: RoutePoint, before: RoutePoint, after: RoutePoint) => {
    const angle = (point: RoutePoint) => Math.atan2(point.y - source.y, point.x - source.x)
    const delta = Math.abs(angle(after) - angle(before))
    return Math.min(delta, Math.PI * 2 - delta)
  }

  for (const [targetId, group] of byTarget) {
    if (group.length < 2) continue
    const targetRect = rects.get(targetId)
    if (!targetRect) continue
    for (let pass = 0; pass < group.length && attachmentConflictCount(group, attachments) > 0; pass++) {
      const beforeCount = attachmentConflictCount(group, attachments)
      let best:
        | { edge: RoutableConnection; point: RoutePoint; face: RouteFace; count: number; angle: number }
        | undefined
      for (const edge of group) {
        const pair = attachments.get(edge.id)!
        for (const face of ['top', 'right', 'bottom', 'left'] as const) {
          const ideal = attachmentOnFace(pair.source, targetRect, face)
          if (!ideal) continue
          const [lo, hi] = faceBounds(targetRect, face)
          for (const offset of [0, -ROUTE_CLEARANCE, ROUTE_CLEARANCE, -2 * ROUTE_CLEARANCE, 2 * ROUTE_CLEARANCE]) {
            const candidate = withFaceCoordinate(
              ideal,
              face,
              clamp(faceCoordinate(ideal, face) + offset, lo, hi),
            )
            if (!hasTargetClearance(edge, candidate, face, byTarget, attachments)) continue
            const oldTarget = pair.target
            const oldFace = pair.targetFace
            pair.target = candidate
            pair.targetFace = face
            const count = attachmentConflictCount(group, attachments)
            const outgoingCrosses = attachmentCrossingCount(bySource.get(edge.source) ?? [], attachments) > 0
            pair.target = oldTarget
            pair.targetFace = oldFace
            if (outgoingCrosses || count >= beforeCount) continue
            const angle = angleChange(pair.source, oldTarget, candidate)
            if (!best || count < best.count || (count === best.count && angle < best.angle - EPS)) {
              best = { edge, point: candidate, face, count, angle }
            }
          }
        }
      }
      if (!best) break
      const pair = attachments.get(best.edge.id)!
      pair.target = best.point
      pair.targetFace = best.face
    }
  }
}

/** Original bidirectional geometry: each direction sits 14px on its own side of the centerline. */
function bidirectionalEndpoints(source: RouteRect, target: RouteRect): [RoutePoint, RoutePoint] {
  const len = Math.hypot(target.cx - source.cx, target.cy - source.cy) || 1
  const dx = (target.cx - source.cx) / len
  const dy = (target.cy - source.cy) / len
  const px = -dy * 14
  const py = dx * 14
  const exit = (rect: RouteRect, ux: number, uy: number) => {
    const axis = (offset: number, direction: number, half: number) =>
      direction === 0 ? Infinity : ((direction > 0 ? half : -half) - offset) / direction
    return Math.min(axis(px, ux, rect.hw), axis(py, uy, rect.hh))
  }
  const sourceExit = exit(source, dx, dy)
  const targetExit = exit(target, -dx, -dy)
  return [
    { x: source.cx + px + dx * sourceExit, y: source.cy + py + dy * sourceExit },
    { x: target.cx + px - dx * targetExit, y: target.cy + py - dy * targetExit },
  ]
}

/**
 * Fans only crowded same-face endpoint attachments. Connector geometry remains a direct straight line
 * or the original single sinusoid between the two resulting attachment points.
 */
export function routeConnections(
  edges: readonly RoutableConnection[],
  rects: ReadonlyMap<string, RouteRect>,
  { separateCrowdedConnections = true }: ConnectionRoutingOptions = {},
): Map<string, ConnectionRoute> {
  const attachments = fanAttachments(edges, rects, separateCrowdedConnections)
  if (separateCrowdedConnections) {
    harmonizeAttachmentOffsets(edges, rects, attachments)
    orderOutgoingAttachments(edges, rects, attachments)
    alignTargetsToFinalSources(edges, rects, attachments)
    avoidIncomingIntersections(edges, rects, attachments)
  }
  const result = new Map<string, ConnectionRoute>()
  for (const edge of edges) {
    const pair = attachments.get(edge.id)
    if (!pair) continue
    let source = pair.source
    let target = pair.target
    if (edge.hasReverse) {
      const sourceRect = rects.get(edge.source)!
      const targetRect = rects.get(edge.target)!
      const naturalSource = borderPoint(sourceRect, { x: targetRect.cx, y: targetRect.cy })
      const naturalTarget = borderPoint(targetRect, { x: sourceRect.cx, y: sourceRect.cy })
      const [oldSource, oldTarget] = bidirectionalEndpoints(sourceRect, targetRect)
      source = add(oldSource, sub(pair.source, naturalSource))
      target = add(oldTarget, sub(pair.target, naturalTarget))
    }
    result.set(edge.id, {
      points: [source, target],
      sourceFace: pair.sourceFace,
      targetFace: pair.targetFace,
    })
  }
  return result
}

function sinusoidControls(route: ConnectionRoute): [RoutePoint, RoutePoint] {
  const [a, b] = route.points
  const mx = (a.x + b.x) / 2
  const my = (a.y + b.y) / 2
  const horizontal = (face: RouteFace) => face === 'left' || face === 'right'
  return [
    horizontal(route.sourceFace) ? { x: mx, y: a.y } : { x: a.x, y: my },
    horizontal(route.targetFace) ? { x: mx, y: b.y } : { x: b.x, y: my },
  ]
}

export function routePath(route: ConnectionRoute, style: RouteStyle): string {
  const [a, b] = route.points
  if (style === 'straight') return `M${a.x},${a.y} L${b.x},${b.y}`
  const [c1, c2] = sinusoidControls(route)
  return `M${a.x},${a.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${b.x},${b.y}`
}

function cubic(p0: RoutePoint, c1: RoutePoint, c2: RoutePoint, p1: RoutePoint, t: number): RoutePoint {
  const u = 1 - t
  return {
    x: u ** 3 * p0.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * p1.x,
    y: u ** 3 * p0.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * p1.y,
  }
}

function routeSamples(route: ConnectionRoute, style: RouteStyle): RoutePoint[] {
  if (style === 'straight') return [...route.points]
  const [a, b] = route.points
  const [c1, c2] = sinusoidControls(route)
  const samples: RoutePoint[] = [a]
  for (let step = 1; step <= 16; step++) samples.push(cubic(a, c1, c2, b, step / 16))
  return samples
}

function sampleLengths(points: readonly RoutePoint[]): { lengths: number[]; total: number } {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + length(sub(points[i], points[i - 1])))
  return { lengths, total: lengths[lengths.length - 1] ?? 0 }
}

export function routePoint(route: ConnectionRoute, style: RouteStyle, t: number): RoutePoint {
  const points = routeSamples(route, style)
  if (points.length === 0) return { x: 0, y: 0 }
  const { lengths, total } = sampleLengths(points)
  if (total <= EPS) return points[0]
  const wanted = clamp(t, 0, 1) * total
  let i = 1
  while (i < lengths.length && lengths[i] < wanted) i++
  if (i >= points.length) return points[points.length - 1]
  const span = lengths[i] - lengths[i - 1]
  return lerp(points[i - 1], points[i], span <= EPS ? 0 : (wanted - lengths[i - 1]) / span)
}

export function nearestRoutePoint(
  route: ConnectionRoute,
  style: RouteStyle,
  point: RoutePoint,
): { point: RoutePoint; t: number; distance: number } {
  const points = routeSamples(route, style)
  const { lengths, total } = sampleLengths(points)
  let bestPoint = points[0] ?? { x: 0, y: 0 }
  let bestDistance = Infinity
  let bestLength = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const ab = sub(b, a)
    const lenSq = dot(ab, ab)
    const local = lenSq <= EPS ? 0 : clamp(dot(sub(point, a), ab) / lenSq, 0, 1)
    const candidate = add(a, mul(ab, local))
    const distance = length(sub(point, candidate))
    if (distance < bestDistance) {
      bestDistance = distance
      bestPoint = candidate
      bestLength = lengths[i - 1] + Math.sqrt(lenSq) * local
    }
  }
  return { point: bestPoint, t: total <= EPS ? 0 : bestLength / total, distance: bestDistance }
}

export function routeLength(route: ConnectionRoute, style: RouteStyle): number {
  return sampleLengths(routeSamples(route, style)).total
}

export interface RoutePickCandidate {
  id: string
  route: ConnectionRoute
  style: RouteStyle
}

/** Picks the closest eligible path; an exact tie returns the browser-targeted (topmost) path. */
export function pickNearestRoute(
  candidates: readonly RoutePickCandidate[],
  point: RoutePoint,
  targetedId: string,
  radius = ROUTE_CLEARANCE,
  highlightedId?: string,
): string {
  if (highlightedId && candidates.some((candidate) => candidate.id === highlightedId)) return highlightedId
  const near = candidates
    .map((candidate) => ({
      id: candidate.id,
      distance: nearestRoutePoint(candidate.route, candidate.style, point).distance,
    }))
    .filter((candidate) => candidate.distance <= radius || candidate.id === targetedId)
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
  const closest = near[0]
  if (!closest) return targetedId
  const targeted = near.find((candidate) => candidate.id === targetedId)
  return targeted && targeted.distance <= closest.distance + 1e-3 ? targetedId : closest.id
}
