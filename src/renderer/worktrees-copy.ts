/** Exact user-facing strings and test ids for the Git panel's Worktrees section and its dialogs. */
export const WORKTREES_COPY = {
  // Section
  title: 'Worktrees',
  refresh: 'Refresh',
  newWorktree: 'New worktree',
  sortBySize: 'Sort by size',
  sharedLabel: 'Shared git data',
  total: (size: string) => `Total ${size}`,
  atLeast: (size: string) => `at least ${size}`,
  gitMissing: 'git not found',
  gitTooOld: 'Worktrees need git 2.36 or later',
  submodule: 'Worktrees of submodule repositories are not listed.',

  // Badges
  badge: {
    main: 'main',
    locked: 'locked',
    missing: 'missing',
    bare: 'bare',
    current: 'current',
  },
  detached: (hash: string) => `detached ${hash}`,

  // Sizes
  calculating: 'Calculating…',
  unavailable: 'Size unavailable',
  retry: 'Retry',
  partialTip: 'Counting stopped at the 60-second limit. The real size is larger.',
  approximateTip: 'Some folders could not be read, so this size may be low.',
  windowsTip: 'On Windows this is the sum of file sizes.',
  bytesTip: (n: number) => `${n.toLocaleString('en-US')} bytes`,
  age: {
    justNow: 'just now',
    oneMinute: '1 min ago',
    minutes: (n: number) => `${n} min ago`,
    hours: (n: number) => `${n} h ago`,
    days: (n: number) => `${n} d ago`,
  },
  /** Decimal units, smallest first (1 KB = 1000 B). */
  units: ['B', 'KB', 'MB', 'GB', 'TB'] as const,

  // Row actions
  open: 'Open as project',
  remove: 'Remove',

  // Disabled-action tooltips
  mainTip: 'The main worktree cannot be removed.',
  lockedTip: 'This worktree is locked.',
  currentTip: 'This is the current project.',
  busyTip: 'A shell or agent that metaIDE started is running in this worktree. Stop it first.',
  missingTip: 'This worktree folder is missing.',
  bareTip: 'This is the bare repository.',
  noCommitsTip: 'This repository has no commits yet.',

  // Remove dialog
  removeTitle: 'Remove worktree?',
  removeBody: (folder: string, size: string) => `This deletes the folder ${folder} (${size}) and its files. The branch is kept.`,
  sizeNotKnown: 'size not known yet',
  missingBody: (folder: string) =>
    `The folder ${folder} was not found, for example because a drive is not mounted. Only git's record of this worktree is cleared. Nothing on disk is touched.`,
  projectsWarning: 'These metaIDE projects, with their saved shells and prompts, will be deleted too:',
  confirm: 'Remove',
  cancel: 'Cancel',

  // Loss step (second, explicit confirmation)
  lossTitle: 'This will lose work',
  lossFiles: (modified: number, untracked: number) => `${modified} modified, ${untracked} untracked files will be lost`,
  lossUnreachable: 'Commits that are not on any branch will become unreachable.',
  forceConfirm: 'Discard changes and remove',
  unreachableConfirm: 'Remove anyway',

  // Errors
  blockedBusyNow: 'A shell started in this worktree. Nothing was removed.',
  stale: 'This worktree no longer exists. The list has been refreshed.',

  // Create dialog
  createTitle: 'New worktree',
  modeNew: 'New branch',
  modeExisting: 'Existing branch',
  branchLabel: 'Branch',
  baseHint: (ref: string) => `Starts from ${ref}`,
  folderLabel: 'Folder',
  openAfter: 'Open as project',
  create: 'Create',
  creating: 'Creating…',
  noFreeBranches: 'Every local branch is already checked out in a worktree.',
  createTimeout: 'Creating the worktree took more than 5 minutes and was stopped.',
  branchInvalid: {
    empty: 'Enter a branch name.',
    'leading-dash': 'A branch name cannot start with "-".',
    'bad-char': 'A branch name cannot contain spaces or any of ~ ^ : ? * [ \\.',
    'double-dot': 'A branch name cannot contain "..".',
    'bad-component': 'No part of a branch name can start with "." or be empty.',
    'lock-suffix': 'A branch name cannot end with ".lock".',
    trailing: 'A branch name cannot end with "/" or ".".',
    'at-brace': 'A branch name cannot contain "@{".',
  },
  /** Create refusals that are not about the branch name's spelling. */
  createInvalid: {
    'path-invalid': 'Choose a full folder path.',
    'no-commits': 'This repository has no commits yet.',
    'branch-not-local': 'Choose a local branch.',
  },

  // Toasts
  removed: (folder: string) => `Removed worktree ${folder}`,
  created: (folder: string) => `Created worktree ${folder}`,
} as const;

export const WORKTREES_TESTIDS = {
  // Section
  section: 'worktrees-section',
  toggle: 'worktrees-toggle',
  refresh: 'worktrees-refresh',
  sort: 'worktrees-sort',
  total: 'worktrees-total',
  shared: 'worktrees-shared-size',
  message: 'worktrees-message',
  // Rows (a row carries data-path and data-state)
  row: 'worktree-row',
  size: 'worktree-size',
  retry: 'worktree-retry',
  open: 'worktree-open',
  remove: 'worktree-remove',
  // Create dialog
  newWorktree: 'worktree-new',
  createDialog: 'worktree-create-dialog',
  modeNew: 'worktree-mode-new',
  modeExisting: 'worktree-mode-existing',
  branchInput: 'worktree-branch-input',
  branchSelect: 'worktree-branch-select',
  branchError: 'worktree-branch-error',
  folderInput: 'worktree-folder-input',
  openAfter: 'worktree-open-after',
  createSubmit: 'worktree-create-submit',
  // Remove dialog
  removeDialog: 'worktree-remove-dialog',
  removeProjects: 'worktree-remove-projects',
  removeConfirm: 'worktree-remove-confirm',
  lossStep: 'worktree-loss-step',
  removeForce: 'worktree-remove-force',
} as const;
