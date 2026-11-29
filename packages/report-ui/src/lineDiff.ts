import { diffWordsWithSpace } from "diff"
import { alignLines, DiffLineKind, foldUnchangedRuns } from "@walkdiff/review-model"
import type { DiffLine, UnitSnapshot } from "@walkdiff/review-model"
import { highlightLines, NO_SPANS } from "./syntax/highlight.ts"
import type { HighlightLanguage, LineSpans, TextRange } from "./syntax/highlight.ts"

export interface NumberedLine {
  /** Undefined where line numbers mean nothing, such as the elided module scope. */
  readonly number: number | undefined
  readonly text: string
  readonly spans: LineSpans
}

export interface RowOptions {
  readonly numbered: boolean
  readonly language: HighlightLanguage | undefined
}

export interface WordMarks {
  readonly left: readonly TextRange[]
  readonly right: readonly TextRange[]
}

export type DiffRow =
  | { readonly kind: "same"; readonly left: NumberedLine; readonly right: NumberedLine }
  | { readonly kind: "changed"; readonly left: NumberedLine | undefined; readonly right: NumberedLine | undefined }
  | { readonly kind: "elided"; readonly rows: readonly DiffRow[] }

// jsdiff's run time grows with the square of the words that differ, so a pair of long unrelated
// lines stalls the page. Past this length the row still shows as changed, without word marks.
const MAX_WORD_DIFF_LINE_CHARS = 2_000

/** The two versions of a unit as side-by-side rows, numbered and coloured, long unchanged runs folded. */
export function buildRows(before: UnitSnapshot, after: UnitSnapshot, { numbered, language }: RowOptions): DiffRow[] {
  const left = lineNumberer(before, { numbered, language })
  const right = lineNumberer(after, { numbered, language })
  // The numberers count the lines they're given, so each side is read in order.
  const rows = alignLines(before.text, after.text).map((row): Exclude<DiffRow, { kind: "elided" }> => {
    if (row.kind === "same") return { kind: "same", left: left(row.left), right: right(row.right) }
    const leftLine = row.left === undefined ? undefined : left(row.left)
    return { kind: "changed", left: leftLine, right: row.right === undefined ? undefined : right(row.right) }
  })
  return foldUnchangedRuns(rows)
}

export function numberedLines(snapshot: UnitSnapshot, options: RowOptions): NumberedLine[] {
  return snapshot.text.split("\n").map(lineNumberer(snapshot, options))
}

/** Numbers and colours a snapshot's lines as they are read in order, from colours worked out on the whole text. */
function lineNumberer(snapshot: UnitSnapshot, { numbered, language }: RowOptions): (text: string) => NumberedLine {
  const spans = highlightLines(snapshot.text, language)
  let index = 0
  return (text) => {
    const line = { number: numbered ? snapshot.startLine + index : undefined, text, spans: spans.at(index) ?? NO_SPANS }
    index++
    return line
  }
}

/** Where each side of an edited line differs from the other, as offsets into that side's text. */
export function wordMarks(left: string, right: string): WordMarks {
  if (left.length > MAX_WORD_DIFF_LINE_CHARS || right.length > MAX_WORD_DIFF_LINE_CHARS) return { left: [], right: [] }
  const leftMarks: TextRange[] = []
  const rightMarks: TextRange[] = []
  let leftOffset = 0
  let rightOffset = 0
  for (const part of diffWordsWithSpace(left, right)) {
    const length = part.value.length
    if (!part.added) {
      if (part.removed) leftMarks.push({ start: leftOffset, end: leftOffset + length })
      leftOffset += length
    }
    if (!part.removed) {
      if (part.added) rightMarks.push({ start: rightOffset, end: rightOffset + length })
      rightOffset += length
    }
  }
  return { left: leftMarks, right: rightMarks }
}

/**
 * Colours a hunk's lines, returning spans by line index. Each side is lexed alone, because a
 * comment opened on an added line must not recolour the removed lines beside it. A hunk starts
 * wherever git cut the file, so it can open inside a comment or string and show that stretch
 * wrongly. Only unit views, which always start at a definition, are free of this.
 */
export function highlightHunkLines(lines: readonly DiffLine[], language: HighlightLanguage | undefined): readonly LineSpans[] {
  const oldSpans = highlightSide(lines, DiffLineKind.Added, language)
  const newSpans = highlightSide(lines, DiffLineKind.Removed, language)
  return lines.map((line, index) => (line.kind === DiffLineKind.Removed ? oldSpans : newSpans).at(index) ?? NO_SPANS)
}

function highlightSide(lines: readonly DiffLine[], otherSide: DiffLineKind, language: HighlightLanguage | undefined): readonly LineSpans[] {
  const indexes = lines.flatMap((line, index) => (line.kind === otherSide ? [] : [index]))
  const spans = highlightLines(indexes.map((index) => lines.at(index)?.content ?? "").join("\n"), language)
  const byLine: LineSpans[] = lines.map(() => NO_SPANS)
  indexes.forEach((lineIndex, sideIndex) => {
    byLine[lineIndex] = spans.at(sideIndex) ?? NO_SPANS
  })
  return byLine
}
