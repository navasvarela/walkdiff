import { describe, expect, it } from "vitest"
import { reviewModelSchema, REVIEW_MODEL_SCHEMA_VERSION } from "../schema.ts"
import type { ReviewModel } from "../schema.ts"
import { buildGuideView, guideRequestSchema, guideViewSchema } from "./view.ts"
import type { GuideView, ReviewedMark } from "./view.ts"

const SHA = "a".repeat(40)

function unit(name: string, before: string, after: string, extra: object = {}): object {
  const snapshot = (text: string): object => ({ startLine: 1, endLine: text.split("\n").length, text, elidesNestedUnits: false })
  return { kind: "function", name, qualifiedName: name, change: { kind: "modified", weight: "semantic", before: snapshot(before), after: snapshot(after) }, facts: null, impact: null, ...extra }
}

const added = (content: string, newLine: number): object => ({ kind: "added", content, newLine })

function file(path: string, units: readonly object[], hunks: readonly object[]): object {
  return {
    diff: { status: "modified", path, additions: 1, deletions: 1, content: { kind: "text", hunks } },
    noise: null,
    syntax: { status: "analyzed", language: "typescript", units, outline: [], calls: [], hasParseErrors: false },
  }
}

const references = [{ path: "src/caller.ts", line: 4, callerQualifiedName: "use", confidence: "exact", touchedByPullRequest: false, snippet: "retry()" }]

function model(retryAfter = "export function retry() {\n  return 5\n}"): ReviewModel {
  return reviewModelSchema.parse({
    schemaVersion: REVIEW_MODEL_SCHEMA_VERSION,
    generatedAt: "2026-11-29T00:00:00.000Z",
    pullRequest: { host: "github", url: "https://github.com/acme/app/pull/7", repositoryWebUrl: "https://github.com/acme/app", number: 7, title: "Cap retries", description: "", author: "dev", baseRef: "main", headRef: "cap", baseSha: SHA, headSha: SHA, mergeBaseSha: SHA },
    files: [
      file("src/retry.ts", [unit("retry", "export function retry() {\n  return 3\n}", retryAfter, { impact: { status: "traced", searchedName: "retry", references, totalReferences: 1 } })], [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, section: "", lines: [added("  return 5", 2)] }]),
      file(".github/workflows/ci.yml", [], [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, section: "", lines: [added("permissions: write-all", 1)] }]),
    ],
    risk: {
      securityLevel: "high",
      findings: [{ ruleId: "secret.token", category: "secret", severity: "high", title: "Possible token", detail: "Rotate it.", location: { path: ".github/workflows/ci.yml", line: 1 }, evidence: "token: ***" }],
      checksRun: [{ name: "Built-in rules", detail: "secrets" }],
      notChecked: [{ check: "Semgrep", reason: "not installed" }],
    },
    ai: { status: "disabled" },
    feedbackUrl: null,
  })
}

function guide(review: ReviewModel, request: object = {}): GuideView {
  return guideViewSchema.parse(buildGuideView(review, guideRequestSchema.parse(request)))
}

function marksOf(view: GuideView, title: string): ReviewedMark[] {
  return view.stops.find((stop) => stop.title === title)?.items ?? []
}

describe("buildGuideView", () => {
  it("gives the brief and the path as the report page words them", () => {
    const view = guide(model())
    expect(view.brief.pathTitle).toBe("2 changes need your attention")
    expect(view.brief.checks).toEqual([{ severity: "high", message: expect.stringContaining(".github/workflows/ci.yml"), stop: 0 }])
    expect(view.notChecked?.title).toBe("1 check didn't run")
    expect(view.stops.map((stop) => [stop.name, stop.change])).toEqual([
      ["ci.yml", "Changed file"],
      ["retry", "Changed"],
    ])
    expect(view.risks.headline).toBe("1 security finding")
    expect(view.risks.sections[0]?.findings[0]).toMatchObject({ path: ".github/workflows/ci.yml", line: 1, evidence: "token: ***" })
  })

  it("shows a stop's change line by line, its callers and where a comment would go", () => {
    const stop = guide(model()).stops.find((candidate) => candidate.title === "retry")
    expect(stop?.code.map((line) => [line.kind, line.oldLine, line.newLine, line.text])).toEqual([
      ["context", 1, 1, "export function retry() {"],
      ["removed", 2, null, "  return 3"],
      ["added", null, 2, "  return 5"],
      ["context", 3, 3, "}"],
    ])
    expect(stop?.callers).toEqual({ summary: "Used in 1 place", references: [{ path: "src/caller.ts", line: 4, snippet: "retry()", untouched: true }] })
    // Only the hunk's own line takes a comment; the rest of the function is outside the diff.
    expect(stop?.code.map((line) => line.commentable)).toEqual([false, false, true, false])
    expect(stop?.commentLine).toBe(2)
    expect(stop?.reasons).toContain("1 place this PR didn't change depends on it")
  })

  it("shows a file without functions as its hunks", () => {
    expect(guide(model()).stops[0]?.code.map((line) => line.kind)).toEqual(["hunk", "added"])
  })

  it("counts progress from what's marked now", () => {
    const first = guide(model())
    const view = guide(model(), { reviewedAtOpen: [], reviewed: marksOf(first, "retry") })
    expect(view.progress).toMatchObject({ path: { reviewed: 1, total: 2 }, resumeAt: 0 })
    expect(view.stops.find((stop) => stop.title === "retry")?.reviewed).toBe(true)
    expect(view.brief.pathTitle).toBe("You've reviewed 1 of 2 on the path")
  })

  it("puts what changed since the reviewer's last look first, with what changed", () => {
    const earlier = marksOf(guide(model()), "retry")
    const view = guide(model("export function retry() {\n  return 9\n}"), { reviewed: earlier })
    const [first] = view.stops
    expect(first?.title).toBe("retry")
    expect(first?.changedSinceReview).toBe(true)
    expect(first?.reasons[0]).toBe("You reviewed an earlier version, and it has changed")
    expect(first?.sinceReview?.filter((line) => line.kind !== "context").map((line) => line.text)).toEqual(["  return 5", "  return 9"])
    expect(view.brief.changedSince?.lead).toBe("This PR has changed since your last review.")
  })

  it("lists every changed file with what can be marked and where it's used", () => {
    const [retry] = guide(model()).files
    expect(retry?.items.map((item) => [item.label, item.change])).toEqual([["retry", expect.any(String)]])
    expect(retry?.impact).toEqual([{ unit: "retry", headline: expect.any(String), references: [expect.objectContaining({ path: "src/caller.ts" })] }])
  })
})
