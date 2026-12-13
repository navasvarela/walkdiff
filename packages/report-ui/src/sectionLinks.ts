/** What a click on a link says about where it should go. */
export interface LinkClick {
  /** The link's own `href`, as written; null for a click that isn't on a link. */
  readonly href: string | null
  /** True when the page already dealt with the click, such as opening another review. */
  readonly defaultPrevented: boolean
}

/** The section of this report a click leads to, such as `#risks/checks`; undefined for any other click. */
export function sectionOf({ href, defaultPrevented }: LinkClick): string | undefined {
  return !defaultPrevented && href !== null && href.startsWith("#") && href.length > 1 ? href : undefined
}

/**
 * Follows the report's links between its sections, for an editor that doesn't. The report moves by
 * changing the address's `#…` part, but VS Code's panels cancel a click on such a link and only
 * look for an element with that id, so every link did nothing there. VS Code ignores clicks made by
 * script, so `element.click()` can't show whether this works: test it with real ones.
 */
export function followSectionLinks(): void {
  // On the document, so the page's own handlers have run and had the chance to take the click.
  document.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest("a") : null
    const section = sectionOf({ href: link?.getAttribute("href") ?? null, defaultPrevented: event.defaultPrevented })
    if (section === undefined) return
    event.preventDefault()
    window.location.hash = section
  })
}
