import { execFile } from "node:child_process"
import { promisify } from "node:util"
import * as vscode from "vscode"
import { hostBranch } from "./gitRemote.ts"
import type { GitRemote, HostBranch, PushSettings } from "./gitRemote.ts"
import { CancelledError, UserFacingError } from "./userFacingError.ts"

// The parts of the built-in git extension's API this extension uses. Its full typings ship with
// VS Code's source as git.d.ts, not with @types/vscode.
interface GitBranch {
  readonly name?: string
}

interface GitRepository {
  readonly rootUri: vscode.Uri
  readonly state: { readonly HEAD: GitBranch | undefined; readonly remotes: readonly GitRemote[] }
}

interface GitApi {
  readonly git: { readonly path: string }
  readonly repositories: readonly GitRepository[]
  getRepository(uri: vscode.Uri): GitRepository | null
}

interface GitExtension {
  getAPI(version: 1): GitApi
}

const GIT_EXTENSION_ID = "vscode.git"
const GIT_API_VERSION = 1
/** `git config --get` exits with this status when the setting isn't set. */
const UNSET_CONFIG_EXIT_CODE = 1

const execFileAsync = promisify(execFile)

async function gitApi(): Promise<GitApi> {
  const extension = vscode.extensions.getExtension<GitExtension>(GIT_EXTENSION_ID)
  if (extension === undefined) throw new UserFacingError("Walkdiff needs VS Code's built-in Git extension, which is turned off.")
  return (await extension.activate()).getAPI(GIT_API_VERSION)
}

/** The repository a command is about: the one of the file being edited, or the one the user picks. */
async function currentRepository(git: GitApi): Promise<GitRepository> {
  const activeUri = vscode.window.activeTextEditor?.document.uri
  const active = activeUri === undefined ? null : git.getRepository(activeUri)
  if (active !== null) return active
  const [only, ...others] = git.repositories
  if (only === undefined) throw new UserFacingError("Open a folder with a git repository from GitHub or GitLab first.")
  if (others.length === 0) return only
  const picked = await vscode.window.showQuickPick(
    git.repositories.map((repository) => ({ label: vscode.workspace.asRelativePath(repository.rootUri, false) || repository.rootUri.fsPath, repository })),
    { placeHolder: "Which repository?" },
  )
  if (picked === undefined) throw new CancelledError()
  return picked.repository
}

/**
 * A git setting as the repository sees it, from any of its config files. Not the git extension's
 * `repository.getConfig`: that reads only the repository's own `.git/config`, and settings like
 * `push.default` usually live in the user's global config.
 */
async function gitSetting(gitPath: string, repository: GitRepository, key: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync(gitPath, ["config", "--get", key], { cwd: repository.rootUri.fsPath })
    return stdout.trim() || undefined
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === UNSET_CONFIG_EXIT_CODE) return undefined
    throw error
  }
}

async function pushSettings(gitPath: string, repository: GitRepository, branch: string): Promise<PushSettings> {
  const setting = (key: string): Promise<string | undefined> => gitSetting(gitPath, repository, key)
  const [pushRemote, pushDefaultRemote, branchRemote, merge, pushDefault] = await Promise.all([
    setting(`branch.${branch}.pushRemote`),
    setting("remote.pushDefault"),
    setting(`branch.${branch}.remote`),
    setting(`branch.${branch}.merge`),
    setting("push.default"),
  ])
  return { pushRemote, pushDefaultRemote, branchRemote, merge, pushDefault }
}

/** The current repository's branch, as its host knows it. */
export async function currentHostBranch(): Promise<HostBranch> {
  const git = await gitApi()
  const repository = await currentRepository(git)
  const head = repository.state.HEAD
  if (head?.name === undefined) throw new UserFacingError("Check out a branch first: this repository is on a detached HEAD.")
  const branch = hostBranch(head.name, await pushSettings(git.git.path, repository, head.name), repository.state.remotes)
  if (branch === undefined) throw new UserFacingError("This repository has no remote, so Walkdiff can't tell where its pull requests are.")
  return branch
}
