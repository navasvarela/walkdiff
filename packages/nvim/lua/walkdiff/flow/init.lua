-- The guided review in Neovim, as the report page runs it: the brief, the path one stop at a time,
-- all changes, risks, the AI review, the conversation, and posting the review at the end. Each view
-- is a buffer in one window; the app says what goes in them.
local async = require("walkdiff.async")
local buffers = require("walkdiff.buffers")
local comments = require("walkdiff.flow.comments")
local errors = require("walkdiff.errors")
local names = require("walkdiff.names")
local render = require("walkdiff.flow.render")
local session = require("walkdiff.session")
local state = require("walkdiff.flow.state")

local M = {}

local namespace = vim.api.nvim_create_namespace("walkdiff.flow")
local COMPOSE_HEIGHT = 8
local VERDICTS = {
  { label = "Comment", event = "comment" },
  { label = "Approve", event = "approve" },
  { label = "Request changes", event = "requestChanges" },
}

-- Per review id: the review, its store key, the marks it was opened with, and the guide.
local reviews = {}
-- The window the guide's views are shown in.
local window = nil
local store = nil

local function notify(message, level)
  vim.notify(message, level or vim.log.levels.INFO, { title = "Walkdiff" })
end

local function storage()
  if store == nil then
    store = state.new()
  end
  return store
end

local function task(fn)
  require("walkdiff.commands").task(fn)
end

local function fetch(current)
  local entry = storage():get(current.key)
  current.view = session.client():guide(current.review.id, { reviewed = state.marks(entry), reviewedAtOpen = current.opened })
  return current.view, entry
end

-- Drawing --------------------------------------------------------------------

local function ensure_window()
  if window ~= nil and vim.api.nvim_win_is_valid(window) then
    vim.api.nvim_set_current_win(window)
    return window
  end
  vim.cmd.tabnew()
  window = vim.api.nvim_get_current_win()
  return window
end

local function buffer_named(name)
  local existing = vim.fn.bufnr("^" .. vim.fn.escape(name, "/.*$^~[]") .. "$")
  if existing ~= -1 then
    return existing
  end
  local buffer = vim.api.nvim_create_buf(false, true)
  vim.api.nvim_buf_set_name(buffer, name)
  vim.bo[buffer].buftype = "nofile"
  vim.bo[buffer].swapfile = false
  vim.bo[buffer].bufhidden = "hide"
  vim.bo[buffer].filetype = "walkdiff"
  return buffer
end

local function draw(buffer, page)
  vim.bo[buffer].modifiable = true
  vim.api.nvim_buf_set_lines(buffer, 0, -1, false, page.lines)
  vim.bo[buffer].modifiable = false
  vim.bo[buffer].modified = false
  vim.api.nvim_buf_clear_namespace(buffer, namespace, 0, -1)
  for _, highlight in ipairs(page.highlights) do
    vim.api.nvim_buf_set_extmark(buffer, namespace, highlight.row - 1, 0, { line_hl_group = highlight.group })
  end
end

-- Actions ----------------------------------------------------------------------

local show

local function action_at_cursor(page)
  return page.actions[vim.api.nvim_win_get_cursor(0)[1]]
end

local function changed_file(view, path)
  for _, file in ipairs(view.files) do
    if file.path == path or file.previousPath == path then
      return file
    end
  end
  return nil
end

--- Opens a path at a line: the PR's diff of it, or for a file the PR doesn't change, such as a
--- caller, the file in the checkout Neovim is in.
local function open_path(current, path, line)
  local file = changed_file(current.view, path)
  if file ~= nil then
    buffers.open_diff(current.review, { path = file.path, base_path = file.previousPath }, line)
    return
  end
  if vim.uv.fs_stat(path) == nil then
    notify(path .. " isn't changed by this PR. Open the repository it's from to read it.")
    return
  end
  vim.cmd.tabedit(vim.fn.fnameescape(path))
  if line ~= nil then
    vim.api.nvim_win_set_cursor(0, { math.min(line, vim.api.nvim_buf_line_count(0)), 0 })
  end
end

local function show_stop_or_finish(current, index)
  if index == nil or index >= #current.view.stops then
    show(current, "finish")
  else
    show(current, "stop", index)
  end
end

--- Writes text in a small split: `:w` saves, `q` gives up. Returns nil when given up.
local function compose(title, initial)
  return async.await(function(done)
    vim.cmd("botright " .. COMPOSE_HEIGHT .. "split")
    local buffer = vim.api.nvim_create_buf(false, true)
    vim.api.nvim_win_set_buf(0, buffer)
    vim.api.nvim_buf_set_name(buffer, "walkdiff://compose/" .. buffer)
    vim.bo[buffer].buftype = "acwrite"
    vim.bo[buffer].swapfile = false
    vim.bo[buffer].filetype = "markdown"
    vim.wo.winbar = title:gsub("%%", "%%%%") .. "  ·  :w to save, q to cancel"
    if initial ~= nil then
      vim.api.nvim_buf_set_lines(buffer, 0, -1, false, vim.split(initial, "\n", { plain = true }))
    end
    vim.bo[buffer].modified = false
    local finished = false
    local function finish(value)
      if finished then
        return
      end
      finished = true
      vim.schedule(function()
        if vim.api.nvim_buf_is_valid(buffer) then
          vim.api.nvim_buf_delete(buffer, { force = true })
        end
        done(value)
      end)
    end
    vim.api.nvim_create_autocmd("BufWriteCmd", {
      buffer = buffer,
      callback = function()
        vim.bo[buffer].modified = false
        finish(vim.trim(table.concat(vim.api.nvim_buf_get_lines(buffer, 0, -1, false), "\n")))
      end,
    })
    vim.api.nvim_create_autocmd("BufWinLeave", {
      buffer = buffer,
      callback = function()
        finish(nil)
      end,
    })
    vim.keymap.set("n", "q", function()
      finish(nil)
    end, { buffer = buffer, nowait = true })
    vim.cmd.startinsert()
  end)
end

local function required_text(title, initial)
  local text = compose(title, initial)
  if text == nil or text == "" then
    error(errors.cancelled())
  end
  return text
end

local function remove_comment(current, action)
  local entry = storage():get(current.key)
  if action.kind == "comment" then
    entry.comments[action.id] = nil
  else
    table.remove(entry.lines, action.index)
  end
  storage():save(current.key, entry)
end

local function comment_on_lines(current, stop, lines)
  local range, why = comments.range(lines)
  if range == nil then
    error(errors.user(why))
  end
  local where = stop.path .. ", " .. comments.describe(range)
  local text = required_text("Comment on " .. where)
  local entry = storage():get(current.key)
  table.insert(entry.lines, { path = stop.path, previousPath = stop.previousPath, range = range, label = where, text = text, head = current.view.headSha })
  storage():save(current.key, entry)
end

local function comment_on_stop(current, stop)
  local item = stop.items[1]
  local entry = storage():get(current.key)
  local existing = entry.comments[item.id]
  local text = required_text("Comment on " .. stop.title, existing and existing.text)
  entry = storage():get(current.key)
  entry.comments[item.id] = { text = text, path = stop.path, previousPath = stop.previousPath, label = stop.title }
  storage():save(current.key, entry)
end

local function submit(current)
  local view = current.view
  if view.url == nil then
    error(errors.user("This review isn't of a pull request on a host, so there's nowhere to post it."))
  end
  local verdict = async.await(function(done)
    vim.ui.select(VERDICTS, {
      prompt = "Submit your review",
      format_item = function(choice)
        return choice.label
      end,
    }, done)
  end)
  if verdict == nil then
    error(errors.cancelled())
  end
  local body = compose(verdict.label .. ": a summary (optional) · saving posts the review")
  if body == nil then
    error(errors.cancelled())
  end
  local entry = storage():get(current.key)
  local posted = session.client():submit(current.review.id, comments.payload(view, entry, verdict.event, body))
  entry.comments, entry.lines = {}, {}
  storage():save(current.key, entry)
  notify("Your review is posted: " .. posted.url)
  fetch(current)
  show(current, "finish")
end

local function open_browser(current)
  local _, err = vim.ui.open(session.client():report_page_url(current.review.id))
  if err ~= nil then
    error(errors.user("Walkdiff couldn't open the report: " .. err))
  end
end

local function activate(current, page)
  local action = action_at_cursor(page)
  if action == nil then
    return
  end
  if action.kind == "resume" then
    show_stop_or_finish(current, current.view.progress.resumeAt)
  elseif action.kind == "stop" then
    show(current, "stop", action.index)
  elseif action.kind == "view" then
    show(current, action.name)
  elseif action.kind == "file" then
    open_path(current, action.path, action.line)
  elseif action.kind == "diff" then
    open_path(current, action.path, nil)
  elseif action.kind == "submit" then
    submit(current)
  elseif action.kind == "thread" and action.thread.path ~= nil then
    open_path(current, action.thread.path, action.thread.line)
  end
end

-- Views and their keys ---------------------------------------------------------

local function map(buffer, mode, lhs, fn, desc)
  vim.keymap.set(mode, lhs, function()
    task(fn)
  end, { buffer = buffer, nowait = true, silent = true, desc = desc })
end

--- The keys every view has. A view's own keys are mapped after these, so they take precedence, as
--- `a` does in the conversation.
local function common_keys(buffer, current, page)
  map(buffer, "n", "a", function()
    show(current, "changes")
  end, "All changes")
  map(buffer, "n", "R", function()
    show(current, "risks")
  end, "Risks")
  map(buffer, "n", "I", function()
    show(current, "ai")
  end, "AI review")
  map(buffer, "n", "<CR>", function()
    activate(current, page)
  end, "Open what's on this line")
  map(buffer, "n", "b", function()
    show(current, "brief")
  end, "Brief")
  map(buffer, "n", "f", function()
    show(current, "finish")
  end, "Finish")
  map(buffer, "n", "C", function()
    show(current, "conversation")
  end, "Conversation")
  map(buffer, "n", "o", function()
    open_browser(current)
  end, "Open the report in the browser")
  vim.keymap.set("n", "q", "<Cmd>tabclose<CR>", { buffer = buffer, nowait = true, desc = "Close the review" })
end

local function remove_keys(buffer, current, page, redraw)
  map(buffer, "n", "x", function()
    local action = action_at_cursor(page)
    if action ~= nil and (action.kind == "comment" or action.kind == "line_comment") then
      remove_comment(current, action)
      redraw()
    end
  end, "Remove the comment")
end

local function stop_keys(buffer, current, page, index)
  local stop = current.view.stops[index + 1]
  local function redraw()
    fetch(current)
    show(current, "stop", index)
  end
  map(buffer, "n", "]s", function()
    show_stop_or_finish(current, index + 1)
  end, "Next stop")
  map(buffer, "n", "[s", function()
    if index == 0 then
      show(current, "brief")
    else
      show(current, "stop", index - 1)
    end
  end, "Previous stop")
  -- As the report's main button does: marking moves on, and unmarking stays.
  map(buffer, "n", "r", function()
    local entry = storage():get(current.key)
    state.set_reviewed(entry, stop.items, not stop.reviewed)
    storage():save(current.key, entry)
    fetch(current)
    if stop.reviewed then
      show(current, "stop", index)
    else
      show_stop_or_finish(current, index + 1)
    end
  end, "Mark reviewed, or unmark")
  map(buffer, "n", "c", function()
    local line = page.code[vim.api.nvim_win_get_cursor(0)[1]]
    if line ~= nil then
      comment_on_lines(current, stop, { line })
    else
      comment_on_stop(current, stop)
    end
    redraw()
  end, "Comment on the line, or the stop")
  vim.keymap.set("x", "c", function()
    local first, last = vim.fn.line("v"), vim.fn.line(".")
    vim.api.nvim_feedkeys(vim.api.nvim_replace_termcodes("<Esc>", true, false, true), "nx", false)
    local picked = {}
    for row = math.min(first, last), math.max(first, last) do
      if page.code[row] == nil then
        notify("Select lines of code only.", vim.log.levels.WARN)
        return
      end
      table.insert(picked, page.code[row])
    end
    task(function()
      comment_on_lines(current, stop, picked)
      redraw()
    end)
  end, { buffer = buffer, nowait = true, desc = "Comment on the selected lines" })
  remove_keys(buffer, current, page, redraw)
  map(buffer, "n", "gd", function()
    open_path(current, stop.path, stop.commentLine)
  end, "Open the file's diff")
end

local function finish_keys(buffer, current, page)
  map(buffer, "n", "s", function()
    submit(current)
  end, "Submit the review")
  remove_keys(buffer, current, page, function()
    fetch(current)
    show(current, "finish")
  end)
end

local function changes_keys(buffer, current, page)
  map(buffer, "n", "r", function()
    local action = action_at_cursor(page)
    if action == nil or action.kind ~= "diff" or action.item == nil then
      return
    end
    local row = vim.api.nvim_win_get_cursor(0)[1]
    local entry = storage():get(current.key)
    state.set_reviewed(entry, { action.item }, not action.item.reviewed)
    storage():save(current.key, entry)
    fetch(current)
    show(current, "changes")
    vim.api.nvim_win_set_cursor(0, { math.min(row, vim.api.nvim_buf_line_count(0)), 0 })
  end, "Mark reviewed, or unmark")
end

local function conversation_keys(buffer, current, page)
  local function thread_at_cursor()
    local action = action_at_cursor(page)
    if action == nil or action.kind ~= "thread" then
      error(errors.user("Put the cursor on a thread."))
    end
    return action.thread
  end
  map(buffer, "n", "a", function()
    local thread = thread_at_cursor()
    session.client():reply(current.review.id, thread.id, required_text("Reply · saving posts it"))
    show(current, "conversation")
  end, "Reply to the thread")
  map(buffer, "n", "x", function()
    local thread = thread_at_cursor()
    session.client():set_resolved(current.review.id, thread.id, not thread.isResolved)
    show(current, "conversation")
  end, "Resolve or reopen the thread")
end

local function page_for(current, view_name, index)
  local entry = storage():get(current.key)
  if view_name == "stop" then
    return render.stop(current.view, index, entry)
  elseif view_name == "finish" then
    return render.finish(current.view, entry)
  elseif view_name == "conversation" then
    return render.conversation(session.client():conversation(current.review.id))
  end
  return render[view_name](current.view)
end

show = function(current, view_name, index)
  local page = page_for(current, view_name, index)
  local suffix = view_name == "stop" and ("stop/" .. (index + 1)) or view_name
  local buffer = buffer_named(names.guide(current.review.id, suffix))
  ensure_window()
  vim.api.nvim_win_set_buf(window, buffer)
  vim.wo[window].wrap = true
  vim.wo[window].linebreak = true
  vim.wo[window].breakindent = true
  vim.wo[window].number = false
  vim.wo[window].relativenumber = false
  draw(buffer, page)
  common_keys(buffer, current, page)
  if view_name == "stop" then
    stop_keys(buffer, current, page, index)
  elseif view_name == "finish" then
    finish_keys(buffer, current, page)
  elseif view_name == "changes" then
    changes_keys(buffer, current, page)
  elseif view_name == "conversation" then
    conversation_keys(buffer, current, page)
  end
  vim.api.nvim_win_set_cursor(window, { 1, 0 })
end

--- Opens a finished review at its brief. Call from a task.
function M.open(review)
  local current = reviews[review.id]
  local key = review.url
  if current == nil or current.key ~= key then
    current = { review = review, key = key, opened = state.marks(storage():get(key)) }
    reviews[review.id] = current
  end
  current.review = review
  fetch(current)
  show(current, "brief")
end

--- For tests: keeps reviewed marks and comments somewhere else.
function M._use_store(replacement)
  store = replacement
  reviews = {}
  window = nil
end

return M
