/**
 * The review's guided flow, shared by the report page and editor plugins: the review path, what's
 * reviewed, the risks overview and the AI review's digest.
 */
export { alignLines, foldUnchangedRuns } from "./alignLines.ts"
export type { AlignedRow, FoldedRow } from "./alignLines.ts"
export { digestAiReview, aiNotesForStop } from "./aiDigest.ts"
export type { AiDigest, AiStopNote } from "./aiDigest.ts"
export { ImpactTone, impactHeadline } from "./impactHeadline.ts"
export type { ImpactHeadline } from "./impactHeadline.ts"
export { KIND_LABELS, dimensionSections, kindSummary, CHECKS_SECTION } from "./overview.ts"
export type { DimensionSection } from "./overview.ts"
export { PATH_RULES, StopCoverageKind, buildReviewPlan, stopFor, changeSummary } from "./plan.ts"
export type { ReviewStop, LineCoverage, FileNotInCoverage, StopCoverage, ReviewCheck, LowerPriority, ReviewPlan } from "./plan.ts"
export { EMPTY_REVIEW_STATE, ItemKind, unitItemId, itemsOfFile, unitItem, stopItems, isItemReviewed, isReviewed, fileProgress, overallProgress, pathProgress, nextUnreviewedStop, changedSinceReview, withChangedFirst, reviewPlanFor, remainingOffPath, firstAddedLine } from "./progress.ts"
export type { ReviewedVersion, ReviewState, ReviewItem, Progress, RemainingCounts } from "./progress.ts"
export { SEVERITY_LABELS, groupByRule, findingsInFile, worstSeverity } from "./risks.ts"
export type { RiskGroup } from "./risks.ts"
export { Tone, changeLabel, isQuiet, summarizeFile, UNIT_KIND_LABELS, unitAnchorId, factPhrases } from "./unitChange.ts"
export type { ChangeLabel, FileSummary } from "./unitChange.ts"
export { pathTitle, briefNote, changedSinceNote, allClearNote, offPathNote, notCheckedTitle, NOT_CHECKED_LEDE, leftOutLines, PATH_INTRO, PATH_MISSES, aiBriefNote, noReasonNote, callersSummary, coverageSentences, fileNotInCoverageNote, noLineDataNote, NO_RELATED_TESTS, RELATED_TESTS_LEAD, RELATED_TESTS_CAVEAT, testEvidenceLines, finishTitle, finishLede, remainingLines } from "./wording.ts"
export type { LeadAndDetail } from "./wording.ts"
export { buildGuideView, GuideLineKind, guideRequestSchema, guideViewSchema, reviewedMarkSchema } from "./view.ts"
export type { GuideFinding, GuideLine, GuideRequest, GuideStop, GuideView, ReviewedMark } from "./view.ts"
