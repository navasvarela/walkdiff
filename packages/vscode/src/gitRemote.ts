export interface GitRemote {
  readonly name: string
  readonly fetchUrl?: string | undefined
  readonly pushUrl?: string | undefined
}

/** Git's settings that decide where `git push` sends a branch, each undefined when it isn't set. */
export interface PushSettings {
  /** `branch.<name>.pushRemote` */
  readonly pushRemote?: string | undefined
  /** `remote.pushDefault` */
  readonly pushDefaultRemote?: string | undefined
  /** `branch.<name>.remote`: the remote of the branch it tracks. */
  readonly branchRemote?: string | undefined
  /** `branch.<name>.merge`: the ref of the branch it tracks, such as `refs/heads/main`. */
  readonly merge?: string | undefined
  /** `push.default` */
  readonly pushDefault?: string | undefined
}

export interface HostBranch {
  readonly remoteUrl: string
  readonly branch: string
}

const DEFAULT_REMOTE = "origin"
const BRANCH_REF_PREFIX = "refs/heads/"
/** The push.default modes that push a branch to the branch it tracks, even under another name. */
const PUSHES_TO_UPSTREAM: ReadonlySet<string> = new Set(["upstream", "tracking"])

/**
 * The remote URL and name a local branch is pushed under, which is where its PR comes from. The
 * branch it tracks doesn't say: one created from `origin/main` tracks `main` but is pushed, and
 * opened as a PR, under its own name. Undefined when the repository has no remote with a URL.
 */
export function hostBranch(localBranch: string, settings: PushSettings, remotes: readonly GitRemote[]): HostBranch | undefined {
  const remoteName = settings.pushRemote ?? settings.pushDefaultRemote ?? settings.branchRemote ?? DEFAULT_REMOTE
  const remote = findRemote(remotes, remoteName) ?? findRemote(remotes, DEFAULT_REMOTE) ?? remotes[0]
  const remoteUrl = remote?.fetchUrl ?? remote?.pushUrl
  if (remote === undefined || remoteUrl === undefined) return undefined
  return { remoteUrl, branch: pushedBranchName(localBranch, settings, remote.name) }
}

function findRemote(remotes: readonly GitRemote[], name: string): GitRemote | undefined {
  return remotes.find((remote) => remote.name === name)
}

function pushedBranchName(localBranch: string, settings: PushSettings, remoteName: string): string {
  const pushesToTrackedBranch = settings.pushDefault !== undefined && PUSHES_TO_UPSTREAM.has(settings.pushDefault) && remoteName === settings.branchRemote
  const trackedBranch = trackedBranchName(settings.merge)
  return pushesToTrackedBranch && trackedBranch !== undefined ? trackedBranch : localBranch
}

function trackedBranchName(merge: string | undefined): string | undefined {
  return merge?.startsWith(BRANCH_REF_PREFIX) === true ? merge.slice(BRANCH_REF_PREFIX.length) : undefined
}
