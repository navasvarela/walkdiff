import { describe, expect, it } from "vitest"
import { hostBranch } from "./gitRemote.ts"

const ORIGIN = { name: "origin", fetchUrl: "git@github.com:me/app.git" }
const UPSTREAM = { name: "upstream", fetchUrl: "git@github.com:acme/app.git" }
const FORK = { name: "fork", fetchUrl: "git@github.com:me/app-fork.git" }

describe("hostBranch", () => {
  it("uses the local name, even for a branch created from origin/main, which tracks main", () => {
    expect(hostBranch("fix", { branchRemote: "origin", merge: "refs/heads/main" }, [ORIGIN])).toEqual({ remoteUrl: ORIGIN.fetchUrl, branch: "fix" })
  })

  it.each(["upstream", "tracking"])("uses the tracked branch's name when push.default is %s", (pushDefault) => {
    expect(hostBranch("fix", { branchRemote: "upstream", merge: "refs/heads/fix-retries", pushDefault }, [ORIGIN, UPSTREAM])).toEqual({
      remoteUrl: UPSTREAM.fetchUrl,
      branch: "fix-retries",
    })
  })

  it("uses the local name when push.default pushes to the tracked branch but the push goes to another remote", () => {
    expect(hostBranch("fix", { pushRemote: "fork", branchRemote: "upstream", merge: "refs/heads/fix-retries", pushDefault: "upstream" }, [UPSTREAM, FORK])).toEqual({
      remoteUrl: FORK.fetchUrl,
      branch: "fix",
    })
  })

  it.each([
    { pushes: "the branch's push remote", settings: { pushRemote: "fork", pushDefaultRemote: "upstream", branchRemote: "origin" }, remoteUrl: FORK.fetchUrl },
    { pushes: "the default push remote", settings: { pushDefaultRemote: "upstream", branchRemote: "origin" }, remoteUrl: UPSTREAM.fetchUrl },
    { pushes: "the remote it tracks", settings: { branchRemote: "upstream" }, remoteUrl: UPSTREAM.fetchUrl },
  ])("pushes to $pushes first", ({ settings, remoteUrl }) => {
    expect(hostBranch("fix", settings, [ORIGIN, UPSTREAM, FORK])?.remoteUrl).toBe(remoteUrl)
  })

  it("falls back to origin for a branch that tracks nothing yet", () => {
    expect(hostBranch("fix", {}, [UPSTREAM, ORIGIN])).toEqual({ remoteUrl: ORIGIN.fetchUrl, branch: "fix" })
  })

  it("uses the only remote there is, by its push URL if it has no fetch URL", () => {
    expect(hostBranch("fix", {}, [{ name: "mine", pushUrl: "https://gitlab.com/g/app.git" }])).toEqual({ remoteUrl: "https://gitlab.com/g/app.git", branch: "fix" })
  })

  it("finds nothing without a remote", () => {
    expect(hostBranch("fix", {}, [])).toBeUndefined()
  })
})
