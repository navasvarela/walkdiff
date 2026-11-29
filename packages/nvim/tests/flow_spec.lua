local comments = require("walkdiff.flow.comments")
local render = require("walkdiff.flow.render")
local state = require("walkdiff.flow.state")

local function code(kind, old, new, text, commentable)
  return { kind = kind, oldLine = old, newLine = new, text = text, commentable = commentable }
end

local function view()
  local items = { { id = "src/retry.ts\0function\0retry\0" .. "0", fingerprint = "v1" } }
  return {
    url = "https://github.com/acme/app/pull/7",
    headSha = "abc",
    title = "Cap retries",
    author = "dev",
    headRef = "cap",
    baseRef = "main",
    brief = {
      pathTitle = "1 change needs your attention",
      note = "",
      checks = { { severity = "high", message = "Possible secret in ci.yml.", stop = 0 } },
      moreChecks = 0,
      stats = { toReview = 1, lowerPriority = 0, files = 1, additions = 1, deletions = 1 },
      glance = {},
      why = { intro = "Intro", rules = { "Findings." }, leftOut = {}, misses = { lead = "Misses:", detail = "some." } },
    },
    progress = { path = { reviewed = 0, total = 1 }, overall = { reviewed = 0, total = 1 }, resumeAt = 0 },
    stops = {
      {
        title = "retry",
        name = "retry",
        path = "src/retry.ts",
        previousPath = "src/retry.ts",
        change = "Changed",
        reasons = { "Its signature changed" },
        facts = {},
        reviewed = false,
        changedSinceReview = false,
        items = items,
        commentLine = 2,
        code = {
          code("context", 1, 1, "function retry() {", false),
          code("removed", 2, nil, "  return 3", true),
          code("added", nil, 2, "  return 5", true),
          code("added", nil, 3, "  // more", true),
          code("context", 3, 4, "}", true),
        },
        aiNotes = {},
        findings = {},
        callers = { summary = "Used in 1 place", references = { { path = "src/caller.ts", line = 4, snippet = "retry()", untouched = true } } },
        evidence = { "No changed test mentions this." },
      },
    },
    finish = { title = "0 of 1 reviewed on the path", lede = "0 of 1 changes reviewed overall.", remaining = {} },
  }
end

local function empty_entry()
  return { reviewed = {}, comments = {}, lines = {} }
end

local function text_of(page)
  return table.concat(page.lines, "\n")
end

describe("comment ranges", function()
  local lines = view().stops[1].code

  it("take consecutive lines of the diff on one side", function()
    local range = comments.range({ lines[3], lines[4] })
    eq(range.side, "new")
    eq(range.start, { oldLine = vim.NIL, newLine = 2 })
    eq(range["end"], { oldLine = vim.NIL, newLine = 3 })
    eq(comments.describe(range), "lines 2–3")
    local removed = comments.range({ lines[2] })
    eq(comments.describe(removed), "line 2 (before)")
  end)

  it("refuse lines outside the diff, or across both sides", function()
    eq(comments.range({ lines[1] }), nil)
    eq(comments.range({ lines[2], lines[3] }), nil)
    eq(comments.range({}), nil)
  end)
end)

describe("the posted review", function()
  local guide = view()
  local entry = empty_entry()
  entry.comments[guide.stops[1].items[1].id] = { text = "Why 5?", path = "src/retry.ts", previousPath = "src/retry.ts", label = "retry" }
  local range = comments.range({ guide.stops[1].code[3] })
  entry.lines = {
    { path = "src/retry.ts", previousPath = "src/retry.ts", range = range, label = "src/retry.ts, line 2", text = "Here", head = "abc" },
    { path = "src/retry.ts", previousPath = "src/retry.ts", range = range, label = "src/retry.ts, line 2", text = "Older", head = "old" },
  }

  it("puts a stop's comment on its line, and keeps a line comment from an older commit in the text", function()
    local payload = comments.payload(guide, entry, "comment", "")
    eq(payload.headSha, "abc")
    eq(payload.comments[1].line, 2)
    eq(payload.comments[1].range, vim.NIL)
    eq(payload.comments[2].range.side, "new")
    eq(payload.comments[3].range, vim.NIL)
    eq(payload.comments[3].body, "Older")
  end)

  it("encodes nulls as the app expects them", function()
    local json = vim.json.encode(comments.payload(guide, entry, "comment", ""))
    eq(json:find('"range":null', 1, true) ~= nil, true)
    eq(json:find('"oldLine":null', 1, true) ~= nil, true)
  end)
end)

describe("the store", function()
  local path = vim.fn.tempname() .. "/reviews.json"
  local store = state.new(path)
  local guide = view()

  it("keeps marks and comments per pull request, and forgets an emptied one", function()
    local entry = store:get(guide.url)
    eq(state.marks(entry), {})
    state.set_reviewed(entry, guide.stops[1].items, true)
    store:save(guide.url, entry)
    local marks = state.marks(state.new(path):get(guide.url))
    eq(#marks, 1)
    eq(marks[1].id, guide.stops[1].items[1].id)
    eq(marks[1].fingerprint, "v1")
    state.set_reviewed(entry, guide.stops[1].items, false)
    store:save(guide.url, entry)
    eq(vim.fn.readfile(path), { "{}" })
  end)

  it("sends no marks as an empty list", function()
    eq(vim.json.encode({ reviewed = state.marks(state.new(path):get("nothing")) }), '{"reviewed":[]}')
  end)
end)

describe("the views", function()
  local guide = view()

  it("start the brief with the way forward, and link each check to its stop", function()
    local page = render.brief(guide)
    eq(page.lines[1], "Cap retries")
    local found = {}
    for row, action in pairs(page.actions) do
      found[action.kind] = page.lines[row]
    end
    eq(found.resume, "▶ Start review  (<CR>)")
    eq(found.stop, "● High  Possible secret in ci.yml.")
  end)

  it("show a stop's code with both line numbers, keeping which lines take a comment", function()
    local page = render.stop(guide, 0, empty_entry())
    eq(page.lines[1], "1/1  retry  (Changed)")
    local code_rows = vim.tbl_keys(page.code)
    table.sort(code_rows)
    eq(#code_rows, 5)
    eq(page.lines[code_rows[3]], "        2 +   return 5")
    eq(page.code[code_rows[3]].commentable, true)
    eq(text_of(page):find("src/caller.ts:4  retry()  (not changed by this PR)", 1, true) ~= nil, true)
  end)

  it("list the reviewer's comments on the finish, with the way to post them", function()
    local entry = empty_entry()
    entry.comments[guide.stops[1].items[1].id] = { text = "Why 5?", path = "src/retry.ts", previousPath = "src/retry.ts", label = "retry" }
    local page = render.finish(guide, entry)
    eq(text_of(page):find("✎ retry: Why 5?", 1, true) ~= nil, true)
    eq(text_of(page):find("Submit your review", 1, true) ~= nil, true)
  end)

  it("show threads with each comment", function()
    local page = render.conversation({
      reviewers = { { name = "ana", state = "changesRequested" } },
      threads = { { id = "t1", path = "src/retry.ts", line = 2, isResolved = true, isOutdated = false, comments = { { author = "ana", body = "Why?\nReally?" } } } },
      truncated = false,
    })
    eq(text_of(page):find("ana requested changes", 1, true) ~= nil, true)
    eq(text_of(page):find("src/retry.ts:2  [resolved]", 1, true) ~= nil, true)
    eq(text_of(page):find("    Really?", 1, true) ~= nil, true)
  end)
end)
