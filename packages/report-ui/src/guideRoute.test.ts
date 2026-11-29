import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { GuideRouteKind, guideRouteFromHash } from "./guideRoute.ts"

describe("guideRouteFromHash", () => {
  it.each([
    ["", { kind: GuideRouteKind.Brief }],
    ["#review", { kind: GuideRouteKind.Brief }],
    ["#review/3", { kind: GuideRouteKind.Stop, index: 3 }],
    ["#review/finish", { kind: GuideRouteKind.Finish }],
    ["#changes", undefined],
    ["#risks", undefined],
  ])("reads %j", (hash, route) => {
    expect(guideRouteFromHash(hash)).toEqual(route)
  })
})

describe("the stylesheet", () => {
  // An unbalanced brace leaves no build error: every later rule silently nests inside the open one.
  it("closes every rule", () => {
    const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8")
    expect(css.split("{").length).toBe(css.split("}").length)
  })
})
