import { namesOfChecks } from "../queries.ts"
import { AiReviewStatus, UnitChangeKind, UnitImpactStatus } from "../schema.ts"
import type { AiReview, ChangedUnit, CheckRun } from "../schema.ts"
import { digestAiReview } from "./aiDigest.ts"
import { StopCoverageKind } from "./plan.ts"
import type { LineCoverage, ReviewPlan, ReviewStop } from "./plan.ts"
import { ItemKind } from "./progress.ts"
import type { Progress, RemainingCounts } from "./progress.ts"

/*
 * What the guided review says, in one place, so the report page and editor plugins word it the
 * same. Sentences with a part the page sets apart, such as a bold lead, come as `lead` and `detail`.
 */

export interface LeadAndDetail {
  readonly lead: string
  readonly detail: string
}

const MAX_UNCOVERED_LINES_NAMED = 8

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many
}

/** The brief's main line: what it will take, or how far along the reviewer is. */
export function pathTitle(stops: number, path: Progress): string {
  if (path.reviewed > 0) return `You've reviewed ${path.reviewed} of ${path.total} on the path`
  return stops === 0 ? "No changes need close attention" : `${stops} ${plural(stops, "change needs", "changes need")} your attention`
}

export function briefNote(plan: ReviewPlan): string {
  const lower = plan.lowerPriorityTotal
  return [
    lower > 0 ? `${lower} more ${plural(lower, "is", "are")} lower priority.` : "",
    plan.stops.length === 0 && lower > 0 ? "Nothing stands out, so see everything under All changes." : "",
    plan.sizeNote !== null ? `${plan.sizeNote}. Consider splitting it.` : "",
  ]
    .filter((part) => part !== "")
    .join(" ")
}

export function changedSinceNote(changed: number): LeadAndDetail {
  return { lead: "This PR has changed since your last review.", detail: `${changed} ${plural(changed, "change you reviewed needs", "changes you reviewed need")} another look.` }
}

export function allClearNote(checks: readonly CheckRun[]): LeadAndDetail {
  return { lead: "No security findings or breaking changes.", detail: `Checked with ${namesOfChecks(checks)}. They can miss real problems, so this doesn't mean the change is safe.` }
}

export function offPathNote(findings: number): LeadAndDetail {
  return { lead: `${findings} ${plural(findings, "finding isn't", "findings aren't")} on the path,`, detail: `usually because ${plural(findings, "it's", "they're")} in a test or skippable file.` }
}

export function notCheckedTitle(checks: number): string {
  return checks === 1 ? "1 check didn't run" : `${checks} checks didn't run`
}

export const NOT_CHECKED_LEDE = "Walkdiff can't tell you anything about these, so a clean result here doesn't cover them."

/** What the path leaves out, for "How Walkdiff chose what to highlight". */
export function leftOutLines(plan: ReviewPlan): string[] {
  const left = plan.lowerPriority
  return [
    plan.pastTheLimit > 0 ? `${plan.pastTheLimit} past the path's length limit. They earned a place, but have no findings.` : "",
    left.otherCode > 0 ? `${left.otherCode} other edits to existing code, with no signal above.` : "",
    left.newCode > 0 ? `${left.newCode} new functions or types that nothing else uses yet.` : "",
    left.quiet > 0 ? `${left.quiet} changes to formatting, comments, names or location only.` : "",
    left.testFiles > 0 ? `${left.testFiles} test files.` : "",
    left.otherFiles > 0 ? `${left.otherFiles} other files, such as docs or config.` : "",
  ].filter((line) => line !== "")
}

export const PATH_INTRO = "A change goes on the path for any of these, and the order follows the same list:"
export const PATH_MISSES: LeadAndDetail = {
  lead: "What this can miss:",
  detail: "these are signals, and Walkdiff doesn't understand what the code is for. A wrong calculation in code nothing else uses would rank low, so if you know a change is delicate, look at it under All changes.",
}

/** The AI review's line on the brief; undefined when there was none to report. */
export function aiBriefNote(ai: AiReview): string | undefined {
  if (ai.status === AiReviewStatus.Unavailable) return `It didn't run: ${ai.reason}.`
  const digest = digestAiReview(ai)
  if (digest === undefined) return undefined
  return `${digest.mismatches.length} ${plural(digest.mismatches.length, "difference", "differences")} from the description, ${digest.questions.length} ${plural(digest.questions.length, "question", "questions")} to answer.`
}

/** Why a stop with no particular reason is still on the path. */
export function noReasonNote(stop: ReviewStop): string {
  return stop.unit?.change.kind === UnitChangeKind.Added ? "It's new code, included so the path has somewhere to start. Nothing specific stands out." : "It changes existing code, though nothing specific stands out."
}

/** "Used in 3 places", or that callers weren't traced; undefined when there's nothing to say. */
export function callersSummary(unit: ChangedUnit): string | undefined {
  const impact = unit.impact
  if (impact === null || (impact.status === UnitImpactStatus.Traced && impact.totalReferences === 0)) return undefined
  return impact.status === UnitImpactStatus.Traced ? `Used in ${impact.totalReferences} ${plural(impact.totalReferences, "place", "places")}` : "Callers weren't traced"
}

export function coverageSentences(coverage: LineCoverage, source: string | undefined): { readonly lead: string; readonly uncovered: string; readonly note: string; readonly isFull: boolean } {
  const covered = coverage.coveredLines.length
  const total = covered + coverage.uncoveredLines.length
  const named = coverage.uncoveredLines.slice(0, MAX_UNCOVERED_LINES_NAMED).join(", ")
  const more = coverage.uncoveredLines.length - MAX_UNCOVERED_LINES_NAMED
  return {
    lead: `${covered} of ${total} changed ${plural(total, "line", "lines")} ran in tests.`,
    uncovered: covered < total ? `Didn't run: ${plural(coverage.uncoveredLines.length, "line", "lines")} ${more > 0 ? `${named} and ${more} more` : named}.` : "",
    note: `From ${source}. Running a line doesn't prove its behaviour was checked.`,
    isFull: covered === total,
  }
}

export function fileNotInCoverageNote(source: string | undefined): LeadAndDetail {
  return { lead: "Its file isn't in the coverage report.", detail: `Most tools list only the files tests load, so no test may have loaded it. Or ${source ?? "the report"} covers only part of the code.` }
}

export function noLineDataNote(source: string): string {
  return `${source} has no line data for this change.`
}

export const NO_RELATED_TESTS = "No changed test mentions this. That doesn't mean it's untested."
export const RELATED_TESTS_LEAD = "Changed tests that mention it:"
export const RELATED_TESTS_CAVEAT = "This is a hint, not proof that it's tested."

/** Everything known about whether a stop's change is tested, strongest evidence first, as plain lines. */
export function testEvidenceLines(stop: ReviewStop, source: string | undefined): string[] {
  const lines: string[] = []
  if (stop.coverage?.kind === StopCoverageKind.Lines) {
    const sentences = coverageSentences(stop.coverage, source)
    lines.push([sentences.lead, sentences.uncovered, sentences.note].filter((part) => part !== "").join(" "))
  } else if (stop.coverage?.kind === StopCoverageKind.FileNotInReport) {
    const note = fileNotInCoverageNote(source)
    lines.push(`${note.lead} ${note.detail}`)
  } else if (source !== undefined) {
    lines.push(noLineDataNote(source))
  }
  lines.push(stop.relatedTests.length === 0 ? NO_RELATED_TESTS : `${RELATED_TESTS_LEAD} ${stop.relatedTests.join(", ")}. ${RELATED_TESTS_CAVEAT}`)
  return lines
}

export function finishTitle(path: Progress, overall: Progress): string {
  if (overall.total > 0 && overall.reviewed === overall.total) return "You've reviewed every change"
  if (path.total === 0) return "Nothing here needed a close look"
  return path.reviewed === path.total ? "You've finished the review path" : `${path.reviewed} of ${path.total} reviewed on the path`
}

export function finishLede(overall: Progress): string {
  return `${overall.reviewed} of ${overall.total} changes reviewed overall. The decision is yours: Walkdiff only points at what to look at.`
}

/** What's still unreviewed off the path, one line per kind. */
export function remainingLines(counts: RemainingCounts): string[] {
  const line = (count: number, one: string, many: string): string[] => (count === 0 ? [] : [`${count} ${plural(count, one, many)}`])
  return [
    ...line(counts[ItemKind.ChangedCode], "other code change", "other code changes"),
    ...line(counts[ItemKind.NewCode], "new function or type", "new functions or types"),
    ...line(counts[ItemKind.Test], "test change", "test changes"),
    ...line(counts[ItemKind.File], "other file, such as docs or config", "other files, such as docs or config"),
  ]
}
