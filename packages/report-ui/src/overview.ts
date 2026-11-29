import { ReportTab } from "./tabs.ts"

const RISKS_PREFIX = `#${ReportTab.Risks}/`

/** A link to one section of the Risks overview, such as `#risks/supplyChain`, which a reviewer can share. */
export function overviewHash(section: string): string {
  return `${RISKS_PREFIX}${encodeURIComponent(section)}`
}

/** The section a link points at; undefined for the overview's top or any other tab. */
export function overviewSectionFromHash(hash: string): string | undefined {
  if (!hash.startsWith(RISKS_PREFIX)) return undefined
  const section = decodeURIComponent(hash.slice(RISKS_PREFIX.length))
  return section === "" ? undefined : section
}

/** The id of a section's element, kept apart from other ids on the page. */
export function sectionElementId(section: string): string {
  return `overview-${section}`
}
