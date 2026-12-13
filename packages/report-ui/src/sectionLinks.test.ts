import { describe, expect, it } from "vitest"
import { sectionOf } from "./sectionLinks.ts"

describe("sectionOf", () => {
  it.each(["#review", "#review/0", "#review/finish", "#changes", "#risks/checks"])("follows %s within the report", (href) => {
    expect(sectionOf({ href, defaultPrevented: false })).toBe(href)
  })

  it.each([
    ["a click that isn't on a link", { href: null, defaultPrevented: false }],
    ["a link to the host", { href: "https://github.com/acme/app/pull/7#discussion_r1", defaultPrevented: false }],
    ["an empty fragment", { href: "#", defaultPrevented: false }],
    ["a link the page handled itself, to another review", { href: "#review-4", defaultPrevented: true }],
  ])("leaves alone %s", (_what, click) => {
    expect(sectionOf(click)).toBeUndefined()
  })
})
