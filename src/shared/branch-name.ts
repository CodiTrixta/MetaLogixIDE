/**
 * Checks a branch name against git's documented ref-name rules (git-check-ref-format) before
 * any git command runs. Git stays the final authority; this only catches the documented cases
 * early, with a reason the UI can explain.
 */
export type BranchNameReason =
  | 'empty' | 'leading-dash' | 'bad-char' | 'double-dot' | 'bad-component' | 'lock-suffix' | 'trailing' | 'at-brace';

export type BranchNameCheck = { ok: true } | { ok: false; reason: BranchNameReason };

/** Validates `name` as a new branch name. */
export function validateBranchName(name: string): BranchNameCheck {
  void name;
  throw new Error('validateBranchName: not implemented');
}
