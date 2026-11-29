-- What the reviewer has marked and written, per pull request, kept in Neovim's data directory so it
-- survives restarts. Keyed by the PR's link, which outlives the review's id in the app.
local M = {}

local Store = {}
Store.__index = Store

local DECODE = { luanil = { object = true, array = true } }

function M.default_path()
  return vim.fn.stdpath("data") .. "/walkdiff/reviews.json"
end

function M.new(path)
  return setmetatable({ path = path or M.default_path() }, Store)
end

local function read_all(path)
  local file = io.open(path, "r")
  if file == nil then
    return {}
  end
  local text = file:read("*a")
  file:close()
  local ok, data = pcall(vim.json.decode, text, DECODE)
  if ok and type(data) == "table" then
    return data
  end
  return {}
end

local function entry_of(data)
  data = data or {}
  -- `reviewed`: item id -> { fingerprint, snapshot }. `comments`: item id -> a comment on a stop.
  -- `lines`: comments on picked lines, with the commit they were written against.
  return { reviewed = data.reviewed or {}, comments = data.comments or {}, lines = data.lines or {} }
end

function Store:get(key)
  return entry_of(read_all(self.path)[key])
end

function Store:save(key, entry)
  local all = read_all(self.path)
  local empty = next(entry.reviewed) == nil and next(entry.comments) == nil and next(entry.lines) == nil
  all[key] = not empty and entry or nil
  vim.fn.mkdir(vim.fs.dirname(self.path), "p")
  local file = assert(io.open(self.path, "w"))
  file:write(vim.json.encode(next(all) == nil and vim.empty_dict() or all))
  file:close()
end

--- The entry's marks as the guide request sends them.
function M.marks(entry)
  local marks = {}
  for id, version in pairs(entry.reviewed) do
    table.insert(marks, { id = id, fingerprint = version.fingerprint, snapshot = version.snapshot })
  end
  table.sort(marks, function(a, b)
    return a.id < b.id
  end)
  return marks
end

--- Marks or unmarks items, as the guide lists them.
function M.set_reviewed(entry, items, reviewed)
  for _, item in ipairs(items) do
    entry.reviewed[item.id] = reviewed and { fingerprint = item.fingerprint, snapshot = item.snapshot } or nil
  end
end

return M
