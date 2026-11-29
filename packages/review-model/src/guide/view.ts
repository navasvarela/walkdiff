import { z } from "zod"
import { CheckOutcome, summarizeChecks } from "../checkSummary.ts"
import { changedUnitsOf, isBehaviourChange, namesOfChecks, securitySummary, untouchedReferences } from "../queries.ts"
import { commentableLines, previousPathOf } from "../diffLines.ts"
import { AiReviewStatus, DiffLineKind, FileContentKind, IntentVerdict, isHostedPullRequest, RiskSeverity, UnitKind, unitSnapshotSchema } from "../schema.ts"
import type { ChangedFile, ChangedUnit, Citation, ReviewModel, Risk, UnitSnapshot } from "../schema.ts"
import { digestAiReview, aiNotesForStop } from "./aiDigest.ts"
import { alignLines, foldUnchangedRuns } from "./alignLines.ts"
import { impactHeadline } from "./impactHeadline.ts"
import { dimensionSections, KIND_LABELS, kindSummary } from "./overview.ts"
import { changeSummary, MODULE_SCOPE_TITLE, PATH_RULES } from "./plan.ts"
import type { ReviewPlan, ReviewStop } from "./plan.ts"
import { changedSinceReview, firstAddedLine, isItemReviewed, isReviewed, itemsOfFile, nextUnreviewedStop, overallProgress, pathProgress, remainingOffPath, reviewPlanFor, stopItems } from "./progress.ts"
import type { ReviewItem, ReviewState } from "./progress.ts"
import { changeLabel, factPhrases } from "./unitChange.ts"
import { aiBriefNote, allClearNote, briefNote, callersSummary, changedSinceNote, finishLede, finishTitle, leftOutLines, noReasonNote, NOT_CHECKED_LEDE, notCheckedTitle, offPathNote, PATH_INTRO, PATH_MISSES, pathTitle, remainingLines, testEvidenceLines } from "./wording.ts"

/*
 * The guided review as data, for clients that can't run the report page, such as the Neovim plugin.
 * It carries the same path, wording and findings the page shows, worked out by the same code, so
 * a client only lays it out.
 */

const lineNumber = z.number().int().positive()
const count = z.number().int().nonnegative()
const leadAndDetailSchema = z.object({ lead: z.string(), detail: z.string() })

/** A reviewer's mark on an item: its id and the version they saw, with its text where it had one. */
export const reviewedMarkSchema = z.object({ id: z.string().min(1), fingerprint: z.string().min(1), snapshot: unitSnapshotSchema.nullable().default(null) })
export type ReviewedMark = z.infer<typeof reviewedMarkSchema>

/**
 * What a client asks with: what the reviewer had marked when they opened the review, which decides
 * the path's order (changes since then come first, and stay put while they work), and what they've
 * marked now, for progress. Without `reviewedAtOpen`, `reviewed` is used for both.
 */
export const guideRequestSchema = z.object({ reviewedAtOpen: z.array(reviewedMarkSchema).optional(), reviewed: z.array(reviewedMarkSchema).default([]) })
export type GuideRequest = z.infer<typeof guideRequestSchema>

export const GuideLineKind = { Context: "context", Added: "added", Removed: "removed", Hunk: "hunk", Elided: "elided" } as const
export type GuideLineKind = (typeof GuideLineKind)[keyof typeof GuideLineKind]

/** `commentable` marks lines inside the diff's hunks, the only ones a host takes a comment on. */
const guideLineSchema = z.object({ kind: z.enum(GuideLineKind), text: z.string(), oldLine: lineNumber.nullable(), newLine: lineNumber.nullable(), commentable: z.boolean() })
export type GuideLine = z.infer<typeof guideLineSchema>

const guideFindingSchema = z.object({ severity: z.enum(RiskSeverity), title: z.string(), detail: z.string(), path: z.string().nullable(), line: lineNumber.nullable(), evidence: z.string().nullable() })
export type GuideFinding = z.infer<typeof guideFindingSchema>

const itemSchema = reviewedMarkSchema
const referenceSchema = z.object({ path: z.string(), line: lineNumber, snippet: z.string(), untouched: z.boolean() })
const callersSchema = z.object({ summary: z.string(), references: z.array(referenceSchema) })

const guideStopSchema = z.object({
  title: z.string(),
  /** Short name for the path's list: the function, or a file's name. */
  name: z.string(),
  path: z.string(),
  previousPath: z.string(),
  change: z.string(),
  reasons: z.array(z.string()),
  facts: z.array(z.string()),
  reviewed: z.boolean(),
  /** The reviewer marked an earlier version. */
  changedSinceReview: z.boolean(),
  items: z.array(itemSchema),
  /** Where a comment on the whole stop goes: its first added line, or none for the review's text. */
  commentLine: lineNumber.nullable(),
  code: z.array(guideLineSchema),
  /** What changed since the version the reviewer marked, when it's still known. */
  sinceReview: z.array(guideLineSchema).nullable(),
  aiNotes: z.array(z.object({ title: z.string(), detail: z.string() })),
  findings: z.array(guideFindingSchema),
  callers: callersSchema.nullable(),
  evidence: z.array(z.string()),
})
export type GuideStop = z.infer<typeof guideStopSchema>

const progressSchema = z.object({ reviewed: count, total: count })

export const guideViewSchema = z.object({
  url: z.url().nullable(),
  headSha: z.string(),
  title: z.string(),
  author: z.string(),
  headRef: z.string(),
  baseRef: z.string(),
  brief: z.object({
    pathTitle: z.string(),
    note: z.string(),
    changedSince: leadAndDetailSchema.nullable(),
    checks: z.array(z.object({ severity: z.enum(RiskSeverity), message: z.string(), stop: count.nullable() })),
    moreChecks: count,
    allClear: leadAndDetailSchema.nullable(),
    offPath: leadAndDetailSchema.nullable(),
    stats: z.object({ toReview: count, lowerPriority: count, files: count, additions: count, deletions: count }),
    glance: z.array(z.object({ id: z.string(), label: z.string(), worst: z.enum(RiskSeverity), count })),
    ai: z.string().nullable(),
    why: z.object({ intro: z.string(), rules: z.array(z.string()), leftOut: z.array(z.string()), misses: leadAndDetailSchema }),
  }),
  notChecked: z.object({ title: z.string(), lede: z.string(), checks: z.array(z.object({ check: z.string(), reason: z.string() })) }).nullable(),
  progress: z.object({ path: progressSchema, overall: progressSchema, resumeAt: count.nullable() }),
  stops: z.array(guideStopSchema),
  finish: z.object({ title: z.string(), lede: z.string(), remaining: z.array(z.string()) }),
  risks: z.object({
    headline: z.string(),
    also: z.string(),
    sections: z.array(z.object({ id: z.string(), label: z.string(), kind: z.string(), advice: z.string(), worst: z.enum(RiskSeverity), findings: z.array(guideFindingSchema) })),
    checks: z.array(z.object({ name: z.string(), outcome: z.enum(CheckOutcome), detail: z.string(), issues: count })),
  }),
  /** Every changed file, for marking and reading changes off the path, with where they're used. */
  files: z.array(
    z.object({
      path: z.string(),
      previousPath: z.string(),
      status: z.string(),
      additions: count,
      deletions: count,
      noise: z.string().nullable(),
      items: z.array(itemSchema.extend({ label: z.string(), change: z.string().nullable(), reviewed: z.boolean(), changedSinceReview: z.boolean() })),
      impact: z.array(z.object({ unit: z.string(), headline: z.string(), references: z.array(referenceSchema) })),
    }),
  ),
  ai: z.object({
    note: z.string().nullable(),
    chapters: z.array(z.object({ title: z.string(), summary: z.string() })),
    differences: z.array(z.object({ claim: z.string(), verdict: z.enum(IntentVerdict), explanation: z.string(), places: z.array(z.string()) })),
    matches: z.array(z.object({ claim: z.string(), verdict: z.enum(IntentVerdict), explanation: z.string(), places: z.array(z.string()) })),
    questions: z.array(z.object({ question: z.string(), why: z.string(), places: z.array(z.string()) })),
  }),
})
export type GuideView = z.infer<typeof guideViewSchema>

/** The guided review of a report for a reviewer with these marks. */
export function buildGuideView(review: ReviewModel, request: GuideRequest): GuideView {
  const atOpen = stateFrom(request.reviewedAtOpen ?? request.reviewed)
  const state = stateFrom(request.reviewed)
  const changed = changedSinceReview(review.files, atOpen)
  const plan = reviewPlanFor(review, changed)
  const path = pathProgress(plan, state)
  const overall = overallProgress(review.files, state)
  const { pullRequest } = review
  return {
    url: isHostedPullRequest(pullRequest) ? pullRequest.url : null,
    headSha: pullRequest.headSha,
    title: pullRequest.title,
    author: pullRequest.author,
    headRef: pullRequest.headRef,
    baseRef: pullRequest.baseRef,
    brief: briefOf(review, plan, changed.length, path),
    notChecked: review.risk.notChecked.length === 0 ? null : { title: notCheckedTitle(review.risk.notChecked.length), lede: NOT_CHECKED_LEDE, checks: review.risk.notChecked.map(({ check, reason }) => ({ check, reason })) },
    progress: { path, overall, resumeAt: nextUnreviewedStop(plan, state) ?? null },
    stops: plan.stops.map((stop) => stopOf(review, stop, state, atOpen)),
    finish: { title: finishTitle(path, overall), lede: finishLede(overall), remaining: remainingLines(remainingOffPath(review.files, plan, state)) },
    risks: risksOf(review),
    files: review.files.map((file) => fileOf(file, state)),
    ai: aiOf(review),
  }
}

function stateFrom(marks: readonly ReviewedMark[]): ReviewState {
  return { reviewed: new Map(marks.map((mark) => [mark.id, { fingerprint: mark.fingerprint, snapshot: mark.snapshot }])), comments: new Map() }
}

function briefOf(review: ReviewModel, plan: ReviewPlan, changed: number, path: { readonly reviewed: number; readonly total: number }): GuideView["brief"] {
  const { files, risk } = review
  return {
    pathTitle: pathTitle(plan.stops.length, path),
    note: briefNote(plan),
    changedSince: changed === 0 ? null : changedSinceNote(changed),
    checks: plan.checks.map((check) => ({ severity: check.severity, message: check.message, stop: check.stopIndex ?? null })),
    moreChecks: plan.moreChecks,
    allClear: plan.checks.length === 0 ? allClearNote(risk.checksRun) : null,
    offPath: plan.findingsOffPath === 0 ? null : offPathNote(plan.findingsOffPath),
    stats: {
      toReview: plan.stops.length,
      lowerPriority: plan.lowerPriorityTotal,
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.diff.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.diff.deletions, 0),
    },
    glance: dimensionSections(risk).map((section) => ({ id: section.dimension.id, label: section.dimension.label, worst: section.worst, count: section.findings.length })),
    ai: aiBriefNote(review.ai) ?? null,
    why: { intro: PATH_INTRO, rules: [...PATH_RULES], leftOut: leftOutLines(plan), misses: PATH_MISSES },
  }
}

function stopOf(review: ReviewModel, stop: ReviewStop, state: ReviewState, atOpen: ReviewState): GuideStop {
  const items = stopItems(stop)
  const first = items.at(0)
  const earlier = first === undefined ? undefined : atOpen.reviewed.get(first.id)
  const wasChanged = first !== undefined && earlier !== undefined && earlier.fingerprint !== first.fingerprint
  const reviewed = isReviewed(items, state)
  return {
    title: stop.title,
    name: stop.unit === null ? fileName(stop.file.diff.path) : stop.title,
    path: stop.file.diff.path,
    previousPath: previousPathOf(stop.file.diff),
    change: changeSummary(stop),
    reasons: stop.reasons.length > 0 ? [...stop.reasons] : [noReasonNote(stop)],
    facts: stop.unit === null || stop.unit.facts === null ? [] : factPhrases(stop.unit.facts),
    reviewed,
    changedSinceReview: !reviewed && items.some((item) => state.reviewed.has(item.id)),
    items: items.map(markOf),
    commentLine: first === undefined ? null : firstAddedLine(first),
    code: withCommentable(stop.file, stop.unit === null ? hunkLines(stop.file) : unitLines(stop.unit)),
    // Against the version seen before, not the PR's diff, so nothing there takes a comment.
    sinceReview: wasChanged && earlier.snapshot !== null && first.snapshot !== null ? versionLines(earlier.snapshot, first.snapshot).map((line) => ({ ...line, commentable: false })) : null,
    aiNotes: aiNotesForStop(review.ai, stop),
    // A finding about the whole file is already among the reasons.
    findings: stop.findings.filter((finding) => finding.location?.line !== null).map(findingOf),
    callers: stop.unit === null ? null : callersOf(stop.unit),
    evidence: stop.unit === null ? [] : testEvidenceLines(stop, review.testCoverage?.source),
  }
}

function markOf(item: ReviewItem): ReviewedMark {
  return { id: item.id, fingerprint: item.fingerprint, snapshot: item.snapshot }
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}

function findingOf(finding: Risk): GuideFinding {
  return { severity: finding.severity, title: finding.title, detail: finding.detail, path: finding.location?.path ?? null, line: finding.location?.line ?? null, evidence: finding.evidence }
}

function callersOf(unit: ChangedUnit): z.infer<typeof callersSchema> | null {
  const summary = callersSummary(unit)
  return summary === undefined ? null : { summary, references: referencesOf(unit) }
}

function referencesOf(unit: ChangedUnit): z.infer<typeof referenceSchema>[] {
  if (unit.impact === null || !("references" in unit.impact)) return []
  const untouched = new Set(untouchedReferences(unit))
  return unit.impact.references.map((reference) => ({ path: reference.path, line: reference.line, snippet: reference.snippet, untouched: untouched.has(reference) }))
}

/** A line of code before it's known whether the host takes a comment on it. */
interface UnmarkedLine {
  readonly kind: GuideLineKind
  readonly text: string
  readonly oldLine: number | null
  readonly newLine: number | null
}

/** A host takes a comment on a line of the diff's hunks: by its new number, or its old one for a removed line. */
function withCommentable(file: ChangedFile, lines: readonly UnmarkedLine[]): GuideLine[] {
  const commentable = commentableLines(file.diff)
  return lines.map((line) => ({ ...line, commentable: line.newLine !== null ? commentable.new.has(line.newLine) : line.oldLine !== null && commentable.old.has(line.oldLine) }))
}

/** A unit's change as one column of lines: before and after, aligned, with long unchanged runs folded. */
function unitLines(unit: ChangedUnit): UnmarkedLine[] {
  const before = "before" in unit.change ? unit.change.before : undefined
  const after = "after" in unit.change ? unit.change.after : undefined
  if (before !== undefined && after !== undefined) return versionLines(before, after)
  if (after !== undefined) return oneSide(after, GuideLineKind.Added)
  return before === undefined ? [] : oneSide(before, GuideLineKind.Removed)
}

/** Line numbers mean nothing where nested units are collapsed, so those snapshots have none. */
function numberOf(snapshot: UnitSnapshot, offset: number): number | null {
  return snapshot.elidesNestedUnits ? null : snapshot.startLine + offset
}

function oneSide(snapshot: UnitSnapshot, kind: GuideLineKind): UnmarkedLine[] {
  return snapshot.text.split("\n").map((text, offset) => ({
    kind,
    text,
    oldLine: kind === GuideLineKind.Removed ? numberOf(snapshot, offset) : null,
    newLine: kind === GuideLineKind.Added ? numberOf(snapshot, offset) : null,
  }))
}

function versionLines(before: UnitSnapshot, after: UnitSnapshot): UnmarkedLine[] {
  let oldOffset = 0
  let newOffset = 0
  const numbered = alignLines(before.text, after.text).map((row) => ({
    ...row,
    oldLine: row.left === undefined ? null : numberOf(before, oldOffset++),
    newLine: row.right === undefined ? null : numberOf(after, newOffset++),
  }))
  const lines: UnmarkedLine[] = []
  // A run of changed rows reads as one block removed, then its replacement.
  let pendingAdded: UnmarkedLine[] = []
  const flushAdded = (): void => {
    lines.push(...pendingAdded)
    pendingAdded = []
  }
  for (const row of foldUnchangedRuns(numbered)) {
    if (row.kind === "changed") {
      if (row.left !== undefined) lines.push({ kind: GuideLineKind.Removed, text: row.left, oldLine: row.oldLine, newLine: null })
      if (row.right !== undefined) pendingAdded.push({ kind: GuideLineKind.Added, text: row.right, oldLine: null, newLine: row.newLine })
      continue
    }
    flushAdded()
    if (row.kind === "elided") lines.push({ kind: GuideLineKind.Elided, text: `${row.rows.length} unchanged lines`, oldLine: null, newLine: null })
    else lines.push({ kind: GuideLineKind.Context, text: row.right, oldLine: row.oldLine, newLine: row.newLine })
  }
  flushAdded()
  return lines
}

function hunkLines(file: ChangedFile): UnmarkedLine[] {
  const { content } = file.diff
  if (content.kind === FileContentKind.Binary) return [{ kind: GuideLineKind.Elided, text: "Binary file", oldLine: null, newLine: null }]
  return content.hunks.flatMap((hunk): UnmarkedLine[] => [
    { kind: GuideLineKind.Hunk, text: `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@ ${hunk.section}`.trimEnd(), oldLine: null, newLine: null },
    ...hunk.lines.map((line): UnmarkedLine => {
      if (line.kind === DiffLineKind.Added) return { kind: GuideLineKind.Added, text: line.content, oldLine: null, newLine: line.newLine }
      if (line.kind === DiffLineKind.Removed) return { kind: GuideLineKind.Removed, text: line.content, oldLine: line.oldLine, newLine: null }
      return { kind: GuideLineKind.Context, text: line.content, oldLine: line.oldLine, newLine: line.newLine }
    }),
  ])
}

function risksOf(review: ReviewModel): GuideView["risks"] {
  const { risk } = review
  const sections = dimensionSections(risk)
  return {
    headline: risk.findings.length === 0 ? `No security findings or breaking changes. Checked with ${namesOfChecks(risk.checksRun)}.` : securitySummary(risk),
    also: kindSummary(sections),
    sections: sections.map((section) => ({
      id: section.dimension.id,
      label: section.dimension.label,
      kind: KIND_LABELS[section.dimension.kind],
      advice: section.dimension.advice,
      worst: section.worst,
      findings: section.findings.map(findingOf),
    })),
    checks: summarizeChecks(risk).map((row) => ({ name: row.name, outcome: row.outcome, detail: row.detail, issues: row.outcome === CheckOutcome.Issues ? row.issues : 0 })),
  }
}

function fileOf(file: ChangedFile, state: ReviewState): GuideView["files"][number] {
  const changeOf = new Map(changedUnitsOf(file).map((unit) => [unit, changeLabel(unit.change).text]))
  return {
    path: file.diff.path,
    previousPath: previousPathOf(file.diff),
    status: file.diff.status,
    additions: file.diff.additions,
    deletions: file.diff.deletions,
    noise: file.noise?.kind ?? null,
    items: itemsOfFile(file).map((item) => ({
      ...markOf(item),
      label: item.unit === null ? item.label : unitName(item.unit),
      change: item.unit === null ? null : (changeOf.get(item.unit) ?? null),
      reviewed: isItemReviewed(item, state),
      changedSinceReview: state.reviewed.has(item.id) && !isItemReviewed(item, state),
    })),
    impact: changedUnitsOf(file)
      .filter((unit) => isBehaviourChange(unit.change))
      .flatMap((unit) => (unit.impact === null ? [] : [{ unit: unitName(unit), headline: impactHeadline(unit, unit.impact).text, references: referencesOf(unit) }])),
  }
}

/** A unit as its stop is titled: top-level code has no name of its own. */
function unitName(unit: ChangedUnit): string {
  return unit.kind === UnitKind.ModuleScope ? MODULE_SCOPE_TITLE : unit.qualifiedName
}

function aiOf(review: ReviewModel): GuideView["ai"] {
  const { ai } = review
  const digest = digestAiReview(ai)
  const places = (citations: readonly Citation[]): string[] => citations.map((citation) => `${citation.path}:${citation.startLine}`)
  const finding = (entry: { readonly claim: string; readonly verdict: IntentVerdict; readonly explanation: string; readonly citations: readonly Citation[] }): GuideView["ai"]["matches"][number] => ({ claim: entry.claim, verdict: entry.verdict, explanation: entry.explanation, places: places(entry.citations) })
  return {
    note: aiBriefNote(ai) ?? null,
    chapters: ai.status === AiReviewStatus.Completed ? ai.chapters.map(({ title, summary }) => ({ title, summary })) : [],
    differences: digest?.mismatches.map(finding) ?? [],
    matches: digest?.matches.map(finding) ?? [],
    questions: digest?.questions.map((question) => ({ question: question.question, why: question.why, places: places(question.citations) })) ?? [],
  }
}
