-- The review as it's posted: comments on whole stops and on picked lines, in the form the app's
-- submit endpoint takes (submitReviewSchema in review-model).
local M = {}

local OLD, NEW = "old", "new"

local function ref(line)
  return { oldLine = line.oldLine or vim.NIL, newLine = line.newLine or vim.NIL }
end

--- The range of a pick of a stop's code lines, or nil and why not. A host takes a comment only on
--- consecutive lines of the diff, on one side: the old side only for a run of removed lines.
function M.range(lines)
  if #lines == 0 then
    return nil, "Put the cursor on a line of code to comment on it."
  end
  local side = NEW
  for _, line in ipairs(lines) do
    if line.newLine == nil then
      side = OLD
    end
  end
  local key = side == NEW and "newLine" or "oldLine"
  for index, line in ipairs(lines) do
    if not line.commentable or line[key] == nil or (index > 1 and line[key] ~= lines[index - 1][key] + 1) then
      return nil, "Comments go only on consecutive lines the diff shows, on one side of it."
    end
  end
  return { side = side, start = ref(lines[1]), ["end"] = ref(lines[#lines]) }
end

function M.describe(range)
  local key = range.side == NEW and "newLine" or "oldLine"
  local first, last = range.start[key], range["end"][key]
  local text = first == last and ("line " .. first) or ("lines " .. first .. "–" .. last)
  return range.side == OLD and (text .. " (before)") or text
end

local function stop_by_item(view, id)
  for _, stop in ipairs(view.stops) do
    for _, item in ipairs(stop.items) do
      if item.id == id then
        return stop
      end
    end
  end
  return nil
end

local function unplaced(path, previous_path, label, body)
  return { path = path, previousPath = previous_path, line = vim.NIL, label = label, range = vim.NIL, body = body }
end

--- The comments to post. A comment on a stop goes on its first added line; one written on lines of
--- an older commit goes in the review's text, so it isn't posted somewhere it no longer fits.
function M.review_comments(view, entry)
  local comments = {}
  local ids = vim.tbl_keys(entry.comments)
  table.sort(ids)
  for _, id in ipairs(ids) do
    local comment = entry.comments[id]
    local stop = stop_by_item(view, id)
    local posted = unplaced(comment.path, comment.previousPath, comment.label, comment.text)
    if stop ~= nil then
      posted.line = stop.commentLine or vim.NIL
    end
    table.insert(comments, posted)
  end
  for _, comment in ipairs(entry.lines) do
    if comment.head == view.headSha then
      local posted = unplaced(comment.path, comment.previousPath, comment.label, comment.text)
      local range = comment.range
      posted.range = { side = range.side, start = ref(range.start), ["end"] = ref(range["end"]) }
      table.insert(comments, posted)
    else
      table.insert(comments, unplaced(comment.path, comment.previousPath, comment.label, comment.text))
    end
  end
  return comments
end

function M.payload(view, entry, event, body)
  return { event = event, body = body, headSha = view.headSha, comments = M.review_comments(view, entry) }
end

return M
