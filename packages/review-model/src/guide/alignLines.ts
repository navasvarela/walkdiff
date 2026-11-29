import { diffLines } from "diff"

/** One row of two versions side by side: unchanged on both, or changed, with either side missing. */
export type AlignedRow =
  | { readonly kind: "same"; readonly left: string; readonly right: string }
  | { readonly kind: "changed"; readonly left: string | undefined; readonly right: string | undefined }

export type FoldedRow<Row> = Row | { readonly kind: "elided"; readonly rows: readonly Row[] }

// Unchanged lines kept visible around each change, and the shortest run worth hiding.
const CONTEXT_LINES = 3
const MIN_ELIDED_LINES = 4

/**
 * Aligns two versions of a piece of code. A removed block followed by an added block is paired
 * line by line, so an edited line sits next to its new version.
 */
export function alignLines(before: string, after: string): AlignedRow[] {
  const rows: AlignedRow[] = []
  let pendingRemoved: string[] = []
  const flushRemoved = (): void => {
    for (const text of pendingRemoved) rows.push({ kind: "changed", left: text, right: undefined })
    pendingRemoved = []
  }
  // A trailing newline on both sides keeps jsdiff from treating the last line as changed.
  for (const part of diffLines(`${before}\n`, `${after}\n`)) {
    const lines = splitLines(part.value)
    if (part.removed) {
      pendingRemoved.push(...lines)
    } else if (part.added) {
      const paired = Math.max(pendingRemoved.length, lines.length)
      for (let index = 0; index < paired; index++) rows.push({ kind: "changed", left: pendingRemoved.at(index), right: lines.at(index) })
      pendingRemoved = []
    } else {
      flushRemoved()
      for (const text of lines) rows.push({ kind: "same", left: text, right: text })
    }
  }
  flushRemoved()
  return rows
}

/** Folds long runs of unchanged rows, keeping a few either side of each change. */
export function foldUnchangedRuns<Row extends { readonly kind: string }>(rows: readonly Row[]): FoldedRow<Row>[] {
  const result: FoldedRow<Row>[] = []
  let index = 0
  while (index < rows.length) {
    const row = rows[index]
    if (row === undefined) break
    if (row.kind !== "same") {
      result.push(row)
      index++
      continue
    }
    let end = index
    while (rows[end]?.kind === "same") end++
    const keepBefore = index === 0 ? 0 : CONTEXT_LINES
    const keepAfter = end === rows.length ? 0 : CONTEXT_LINES
    const hidden = end - index - keepBefore - keepAfter
    if (hidden >= MIN_ELIDED_LINES) {
      result.push(...rows.slice(index, index + keepBefore))
      result.push({ kind: "elided", rows: rows.slice(index + keepBefore, end - keepAfter) })
      result.push(...rows.slice(end - keepAfter, end))
    } else {
      result.push(...rows.slice(index, end))
    }
    index = end
  }
  return result
}

function splitLines(value: string): string[] {
  const lines = value.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines
}
