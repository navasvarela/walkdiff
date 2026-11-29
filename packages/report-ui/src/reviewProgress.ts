import { describeRange, firstAddedLine, previousPathOf, EMPTY_REVIEW_STATE, itemsOfFile, unitSnapshotSchema } from "@walkdiff/review-model"
import type { ChangedFile, ReviewComment, ReviewItem, ReviewedVersion, ReviewState } from "@walkdiff/review-model"
import { reviewCommentFromLines } from "./lineComments.ts"
import type { LineComment } from "./lineComments.ts"

export interface ItemComment {
  readonly item: ReviewItem
  readonly text: string
}

export function commentsOnItems(files: readonly ChangedFile[], state: ReviewState): ItemComment[] {
  return files.flatMap(itemsOfFile).flatMap((item) => {
    const text = state.comments.get(item.id)?.trim()
    return text === undefined || text === "" ? [] : [{ item, text }]
  })
}

/**
 * Comments in the form a host takes. A comment sits on the item's first added line, because a
 * host only accepts comments on lines in the diff. With no such line, as for a removed function,
 * it goes in the review's text instead.
 */
export function reviewCommentsFrom(comments: readonly ItemComment[], lineComments: readonly LineComment[] = [], files: readonly ChangedFile[] = []): ReviewComment[] {
  return [...comments.map(({ item, text }) => ({ path: item.path, previousPath: previousPathOf(item.file.diff), line: firstAddedLine(item), label: item.label, range: null, body: text })), ...lineComments.map((comment) => reviewCommentFromLines(comment, files))]
}

/** Ready to paste into the PR, for reports opened outside the app. */
export function commentsAsMarkdown(comments: readonly ItemComment[], lineComments: readonly LineComment[] = []): string {
  const onLines = lineComments.map(({ path, range, text }) => `**\`${path}\`** ${describeRange(range)}\n\n${text}`)
  return [...comments.map(({ item, text }) => (item.label === item.path ? `**\`${item.path}\`**\n\n${text}` : `**\`${item.label}\`** in \`${item.path}\`\n\n${text}`)), ...onLines].join("\n\n---\n\n")
}

/** Reads saved state defensively: browser storage can hold anything, or an older format. */
export function parseSavedState(text: string | null): ReviewState {
  if (text === null) return EMPTY_REVIEW_STATE
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== "object" || parsed === null) return EMPTY_REVIEW_STATE
    const reviewed = "reviewed" in parsed && Array.isArray(parsed.reviewed) ? parsed.reviewed.flatMap(reviewedEntry) : []
    const comments = "comments" in parsed && Array.isArray(parsed.comments) ? parsed.comments.flatMap(commentEntry) : []
    return { reviewed: new Map(reviewed), comments: new Map(comments) }
  } catch {
    return EMPTY_REVIEW_STATE
  }
}

function reviewedEntry(entry: unknown): [string, ReviewedVersion][] {
  if (!Array.isArray(entry)) return []
  const [id, fingerprint, snapshot]: unknown[] = entry
  if (typeof id !== "string" || typeof fingerprint !== "string") return []
  const parsed = unitSnapshotSchema.nullable().safeParse(snapshot ?? null)
  return [[id, { fingerprint, snapshot: parsed.success ? parsed.data : null }]]
}

function commentEntry(entry: unknown): [string, string][] {
  if (!Array.isArray(entry)) return []
  const [id, text]: unknown[] = entry
  return typeof id === "string" && typeof text === "string" ? [[id, text]] : []
}

export function serializeState(state: ReviewState): string {
  return JSON.stringify({ reviewed: [...state.reviewed].map(([id, version]) => [id, version.fingerprint, version.snapshot]), comments: [...state.comments] })
}

export function withReviewed(state: ReviewState, items: readonly ReviewItem[], reviewed: boolean): ReviewState {
  const next = new Map(state.reviewed)
  for (const item of items) {
    if (reviewed) next.set(item.id, { fingerprint: item.fingerprint, snapshot: item.snapshot })
    else next.delete(item.id)
  }
  return { ...state, reviewed: next }
}

export function withComment(state: ReviewState, id: string, text: string): ReviewState {
  const next = new Map(state.comments)
  if (text === "") next.delete(id)
  else next.set(id, text)
  return { ...state, comments: next }
}
