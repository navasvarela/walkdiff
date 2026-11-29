/** Where the guided review is, as the page's URL names it. */
export const GuideRouteKind = { Brief: "brief", Stop: "stop", Finish: "finish" } as const

export type GuideRoute = { readonly kind: typeof GuideRouteKind.Brief } | { readonly kind: typeof GuideRouteKind.Stop; readonly index: number } | { readonly kind: typeof GuideRouteKind.Finish }

const REVIEW_HASH = "#review"
const FINISH_HASH = "#review/finish"
const STOP_HASH = /^#review\/(\d+)$/

/** The guided view named by the URL, or undefined for the full lists. */
export function guideRouteFromHash(hash: string): GuideRoute | undefined {
  if (hash === "" || hash === REVIEW_HASH) return { kind: GuideRouteKind.Brief }
  if (hash === FINISH_HASH) return { kind: GuideRouteKind.Finish }
  const stop = STOP_HASH.exec(hash)?.[1]
  return stop === undefined ? undefined : { kind: GuideRouteKind.Stop, index: Number(stop) }
}

export function hashForStop(index: number): string {
  return `${REVIEW_HASH}/${index}`
}

export { FINISH_HASH, REVIEW_HASH }
