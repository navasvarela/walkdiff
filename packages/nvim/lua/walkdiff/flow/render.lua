-- Lays the guided review out as buffer lines. Each view returns its `lines`, the `highlights` to
-- draw on them, the `actions` a line takes (`<CR>`, `r`, …) and, for stops, the `code` lines that
-- can be commented on. Pure: the wording and order come from the app's guide.
local comments = require("walkdiff.flow.comments")

local M = {}

local SEVERITY_GROUPS = { high = "DiagnosticError", medium = "DiagnosticWarn", low = "DiagnosticInfo" }
local LINE_GROUPS = { added = "DiffAdd", removed = "DiffDelete", hunk = "Title", elided = "Comment" }
local SIGNS = { added = "+", removed = "-", context = " ", hunk = "", elided = "" }

local Page = {}
Page.__index = Page

local function new_page()
  return setmetatable({ lines = {}, highlights = {}, actions = {}, code = {} }, Page)
end

--- Adds text, one buffer line per newline in it, and returns the first line's number.
function Page:add(text, opts)
  opts = opts or {}
  local first = #self.lines + 1
  for _, part in ipairs(vim.split(text, "\n", { plain = true })) do
    table.insert(self.lines, part)
    local row = #self.lines
    if opts.group ~= nil then
      table.insert(self.highlights, { row = row, group = opts.group })
    end
    if opts.action ~= nil then
      self.actions[row] = opts.action
    end
  end
  return first
end

function Page:blank()
  if #self.lines > 0 and self.lines[#self.lines] ~= "" then
    table.insert(self.lines, "")
  end
end

function Page:heading(text)
  self:blank()
  self:add(text, { group = "Title" })
end

function Page:keys(text)
  self:blank()
  self:add(text, { group = "Comment" })
end

local function severity_label(severity)
  return severity:sub(1, 1):upper() .. severity:sub(2)
end

local function counted(progress)
  return progress.reviewed .. " of " .. progress.total
end

local function not_checked(page, notice)
  if notice == nil then
    return
  end
  page:blank()
  page:add("⚠ " .. notice.title, { group = "DiagnosticWarn" })
  page:add("  " .. notice.lede, { group = "Comment" })
  for _, entry in ipairs(notice.checks) do
    page:add("  " .. entry.check .. ": " .. entry.reason)
  end
end

local function lead_and_detail(page, note, group)
  if note ~= nil then
    page:blank()
    page:add(note.lead .. " " .. note.detail, { group = group })
  end
end

function M.brief(view)
  local page = new_page()
  local brief = view.brief
  page:add(view.title, { group = "Title" })
  page:add(view.author .. " wants to merge " .. view.headRef .. " into " .. view.baseRef, { group = "Comment" })
  lead_and_detail(page, brief.changedSince, "DiagnosticWarn")

  page:blank()
  page:add(brief.pathTitle, { group = "Title" })
  if brief.note ~= "" then
    page:add(brief.note, { group = "Comment" })
  end
  if #view.stops > 0 then
    local resume = view.progress.resumeAt
    local label = resume == nil and "See your review" or (view.progress.path.reviewed > 0 and "Continue review" or "Start review")
    page:add("▶ " .. label .. "  (<CR>)", { group = "Function", action = { kind = "resume" } })
  end

  if #brief.checks > 0 then
    page:heading(#brief.checks == 1 and "Check this" or ("Check these " .. #brief.checks .. " things"))
    for _, check in ipairs(brief.checks) do
      local action = check.stop ~= nil and { kind = "stop", index = check.stop } or nil
      page:add("● " .. severity_label(check.severity) .. "  " .. check.message, { group = SEVERITY_GROUPS[check.severity], action = action })
    end
    if brief.moreChecks > 0 then
      page:add("  " .. brief.moreChecks .. " more under Risks (R)", { action = { kind = "view", name = "risks" } })
    end
  end
  lead_and_detail(page, brief.allClear)
  lead_and_detail(page, brief.offPath, "DiagnosticWarn")
  not_checked(page, view.notChecked)

  local stats = brief.stats
  page:heading("This pull request")
  page:add(string.format("  To review %d · Lower priority %d · Files %d · Lines +%d −%d", stats.toReview, stats.lowerPriority, stats.files, stats.additions, stats.deletions))
  if #brief.glance > 0 then
    for _, section in ipairs(brief.glance) do
      page:add(string.format("  %s: %d", section.label, section.count), { group = SEVERITY_GROUPS[section.worst], action = { kind = "view", name = "risks" } })
    end
  end
  if brief.ai ~= nil then
    page:add("  AI review: " .. brief.ai, { action = { kind = "view", name = "ai" } })
  end

  page:heading("How Walkdiff chose what to highlight")
  page:add(brief.why.intro)
  for index, rule in ipairs(brief.why.rules) do
    page:add(string.format("  %d. %s", index, rule))
  end
  if #brief.why.leftOut > 0 then
    page:add("Not on the path, but still under All changes (a):", { action = { kind = "view", name = "changes" } })
    for _, line in ipairs(brief.why.leftOut) do
      page:add("  - " .. line)
    end
  end
  page:add(brief.why.misses.lead .. " " .. brief.why.misses.detail, { group = "Comment" })

  page:keys("<CR> open · a all changes · R risks · I AI review · C conversation · f finish · o browser · q close")
  return page
end

local function code_line(page, line)
  local text
  if line.kind == "hunk" or line.kind == "elided" then
    text = line.kind == "elided" and ("          ⋯ " .. line.text) or line.text
  else
    text = string.format("%4s %4s %s %s", line.oldLine or "", line.newLine or "", SIGNS[line.kind], line.text)
  end
  local row = page:add(text, { group = LINE_GROUPS[line.kind] })
  return row
end

local function findings(page, list, path_of_stop)
  for _, finding in ipairs(list) do
    local action = finding.path ~= nil and { kind = "file", path = finding.path, line = finding.line } or nil
    local where = finding.path ~= nil and finding.path ~= path_of_stop and (finding.path .. (finding.line and (":" .. finding.line) or "")) or (finding.line and ("line " .. finding.line) or "")
    page:add(string.format("  [%s] %s  %s", severity_label(finding.severity), finding.title, where), { group = SEVERITY_GROUPS[finding.severity], action = action })
    page:add("    " .. finding.detail)
    if finding.evidence ~= nil then
      page:add("    " .. finding.evidence, { group = "Comment" })
    end
  end
end

local function references(page, list)
  for _, reference in ipairs(list) do
    local untouched = reference.untouched and "  (not changed by this PR)" or ""
    page:add(string.format("  %s:%d  %s%s", reference.path, reference.line, reference.snippet, untouched), { action = { kind = "file", path = reference.path, line = reference.line, outside = true } })
  end
end

local function stop_comments(page, stop, entry)
  local written = {}
  for _, item in ipairs(stop.items) do
    if entry.comments[item.id] ~= nil then
      table.insert(written, { text = entry.comments[item.id].text, action = { kind = "comment", id = item.id } })
    end
  end
  for index, comment in ipairs(entry.lines) do
    if comment.path == stop.path then
      table.insert(written, { text = comments.describe(comment.range) .. ": " .. comment.text, action = { kind = "line_comment", index = index } })
    end
  end
  if #written == 0 then
    return
  end
  page:heading("Your comments (x removes)")
  for _, comment in ipairs(written) do
    page:add("  ✎ " .. comment.text, { group = "Identifier", action = comment.action })
  end
end

--- One stop of the path. `index` counts from 0, as the guide's checks and `resumeAt` do.
function M.stop(view, index, entry)
  local page = new_page()
  local stop = view.stops[index + 1]
  local mark = stop.reviewed and "  ✓ reviewed" or (stop.changedSinceReview and "  ↻ changed since your review" or "")
  page:add(string.format("%d/%d  %s  (%s)%s", index + 1, #view.stops, stop.title, stop.change, mark), { group = "Title" })
  page:add(stop.path, { group = "Directory", action = { kind = "file", path = stop.path, line = stop.commentLine } })
  page:add(counted(view.progress.path) .. " reviewed on the path · " .. counted(view.progress.overall) .. " changes overall", { group = "Comment" })

  page:heading("Why it's here")
  for _, reason in ipairs(stop.reasons) do
    page:add("  - " .. reason)
  end
  for _, fact in ipairs(stop.facts) do
    page:add("  • " .. fact, { group = "Comment" })
  end

  if stop.sinceReview ~= nil then
    page:heading("Since you reviewed it")
    for _, line in ipairs(stop.sinceReview) do
      code_line(page, line)
    end
    page:heading("The whole change in this PR")
  else
    page:blank()
  end
  for _, line in ipairs(stop.code) do
    page.code[code_line(page, line)] = line
  end
  stop_comments(page, stop, entry)

  if #stop.aiNotes > 0 then
    page:heading("AI asks about this")
    for _, note in ipairs(stop.aiNotes) do
      page:add("  ? " .. note.title)
      page:add("    " .. note.detail, { group = "Comment" })
    end
  end
  if #stop.findings > 0 then
    page:heading("Findings")
    findings(page, stop.findings, stop.path)
  end
  if stop.callers ~= nil then
    page:heading(stop.callers.summary)
    references(page, stop.callers.references)
  end
  if #stop.evidence > 0 then
    page:heading("Test evidence")
    for _, line in ipairs(stop.evidence) do
      page:add("  " .. line)
    end
  end

  page:keys("]s next · [s back · r mark reviewed · c comment (stop or picked lines) · gd diff · b brief · a all changes · R risks · C conversation · f finish · q close")
  return page
end

function M.finish(view, entry)
  local page = new_page()
  page:add(view.finish.title, { group = "Title" })
  page:add(view.finish.lede, { group = "Comment" })

  local written = comments.review_comments(view, entry)
  if #written > 0 then
    page:heading(#written == 1 and "Your comment (x removes)" or ("Your " .. #written .. " comments (x removes)"))
    for id, comment in pairs(entry.comments) do
      page:add("  ✎ " .. comment.label .. ": " .. comment.text, { action = { kind = "comment", id = id } })
    end
    for index, comment in ipairs(entry.lines) do
      local stale = comment.head ~= view.headSha and "  (on an earlier commit: goes in the review's text)" or ""
      page:add("  ✎ " .. comment.label .. ": " .. comment.text .. stale, { action = { kind = "line_comment", index = index } })
    end
  end
  if #view.finish.remaining > 0 then
    page:heading("Not reviewed yet (a for All changes)")
    for _, line in ipairs(view.finish.remaining) do
      page:add("  - " .. line, { action = { kind = "view", name = "changes" } })
    end
  end
  not_checked(page, view.notChecked)
  page:blank()
  if view.url ~= nil then
    page:add("▶ Submit your review  (s or <CR>)", { group = "Function", action = { kind = "submit" } })
  end
  if view.progress.resumeAt ~= nil then
    page:add("▶ Continue the path", { group = "Function", action = { kind = "resume" } })
  end
  page:keys("s submit · b brief · a all changes · R risks · C conversation · o browser · q close")
  return page
end

function M.risks(view)
  local page = new_page()
  local risks = view.risks
  page:add("Risks", { group = "Title" })
  page:add(risks.headline)
  if risks.also ~= "" then
    page:add(risks.also, { group = "Comment" })
  end
  for _, section in ipairs(risks.sections) do
    page:heading(string.format("%s (%s, %d)", section.label, section.kind, #section.findings))
    page:add("  " .. section.advice, { group = "Comment" })
    findings(page, section.findings, nil)
  end
  page:heading("Checks")
  for _, check in ipairs(risks.checks) do
    local result = check.outcome == "issues" and (check.issues .. (check.issues == 1 and " issue" or " issues")) or (check.outcome == "clean" and "✓" or "⚠ didn't run")
    page:add(string.format("  %-20s %-12s %s", check.name, result, check.detail))
  end
  page:keys("<CR> open the line · b brief · a all changes · f finish · q close")
  return page
end

--- Every changed file: what can be marked as reviewed, and where its changed units are used.
function M.changes(view)
  local page = new_page()
  page:add("All changes", { group = "Title" })
  page:add(counted(view.progress.overall) .. " changes reviewed overall", { group = "Comment" })
  for _, file in ipairs(view.files) do
    page:blank()
    local noise = file.noise and ("  [" .. file.noise .. "]") or ""
    local renamed = file.previousPath ~= file.path and ("  from " .. file.previousPath) or ""
    page:add(string.format("%s  +%d −%d%s%s", file.path, file.additions, file.deletions, renamed, noise), { group = "Directory", action = { kind = "diff", path = file.path, previousPath = file.previousPath } })
    for _, item in ipairs(file.items) do
      local mark = item.reviewed and "✓" or (item.changedSinceReview and "↻" or " ")
      local change = item.change and ("  " .. item.change) or ""
      page:add(string.format("  [%s] %s%s", mark, item.label, change), { action = { kind = "diff", path = file.path, previousPath = file.previousPath, item = item } })
    end
    for _, impact in ipairs(file.impact) do
      page:add("  " .. impact.unit .. ": " .. impact.headline, { group = "Comment" })
      references(page, impact.references)
    end
  end
  page:keys("<CR> diff or open · r mark reviewed · b brief · R risks · f finish · q close")
  return page
end

local VERDICTS = { matches = "Matches", contradicts = "Contradicts the description", undocumented = "Not in the description", notFound = "Not found in the code" }

local function intent(page, list)
  for _, finding in ipairs(list) do
    page:add("  " .. (VERDICTS[finding.verdict] or finding.verdict) .. ": " .. finding.claim)
    page:add("    " .. finding.explanation, { group = "Comment" })
    if #finding.places > 0 then
      page:add("    " .. table.concat(finding.places, ", "), { group = "Directory" })
    end
  end
end

function M.ai(view)
  local page = new_page()
  local ai = view.ai
  page:add("AI review", { group = "Title" })
  page:add(ai.note or "No AI review was asked for. Set ai_review = true to request one with new reviews.")
  if #ai.differences > 0 then
    page:heading("Differences from the description")
    intent(page, ai.differences)
  end
  if #ai.questions > 0 then
    page:heading("Questions to answer")
    for _, question in ipairs(ai.questions) do
      page:add("  ? " .. question.question)
      page:add("    " .. question.why, { group = "Comment" })
      page:add("    " .. table.concat(question.places, ", "), { group = "Directory" })
    end
  end
  if #ai.chapters > 0 then
    page:heading("Suggested reading order")
    for index, chapter in ipairs(ai.chapters) do
      page:add(string.format("  %d. %s", index, chapter.title))
      page:add("     " .. chapter.summary, { group = "Comment" })
    end
  end
  if #ai.matches > 0 then
    page:heading("Matches the description")
    intent(page, ai.matches)
  end
  page:keys("b brief · a all changes · f finish · q close")
  return page
end

local REVIEWER_STATES = { approved = "approved", changesRequested = "requested changes", commented = "commented", other = "reviewed" }

--- The PR's discussion, as its host has it.
function M.conversation(conversation)
  local page = new_page()
  page:add("Conversation", { group = "Title" })
  for _, reviewer in ipairs(conversation.reviewers) do
    page:add("  " .. reviewer.name .. " " .. (REVIEWER_STATES[reviewer.state] or reviewer.state), { group = "Comment" })
  end
  if #conversation.threads == 0 then
    page:blank()
    page:add("No discussion on the code yet.")
  end
  for _, thread in ipairs(conversation.threads) do
    page:blank()
    local where = thread.path and (thread.path .. (thread.line and (":" .. thread.line) or "")) or "The pull request"
    local marks = (thread.isResolved and "  [resolved]" or "") .. (thread.isOutdated and "  [outdated]" or "")
    local action = { kind = "thread", thread = thread }
    page:add(where .. marks, { group = "Directory", action = action })
    for _, comment in ipairs(thread.comments) do
      page:add("  " .. comment.author .. ":", { group = "Identifier", action = action })
      for _, line in ipairs(vim.split(comment.body, "\n", { plain = true })) do
        page:add("    " .. line, { action = action })
      end
    end
  end
  if conversation.truncated then
    page:blank()
    page:add("The host has more than Walkdiff read.", { group = "Comment" })
  end
  page:keys("a reply · x resolve or reopen · <CR> open the line · b brief · R risks · f finish · q close")
  return page
end

return M
