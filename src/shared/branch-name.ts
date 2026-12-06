/**
 * Checks a branch name against git's documented ref-name rules (git-check-ref-format) before
 * any git command runs. Git stays the final authority; this only catches the documented cases
 * early, with a reason the UI can explain.
 */
export type BranchNameReason =
  | 'empty' | 'leading-dash' | 'bad-char' | 'double-dot' | 'bad-component' | 'lock-suffix' | 'trailing' | 'at-brace';

export type BranchNameCheck = { ok: true } | { ok: false; reason: BranchNameReason };

// Rules 4, 5 and 10: control characters (below 0x20 and DEL), space, ~ ^ : ? * [ and backslash.
const BAD_CHAR = /[\x00-\x20\x7f~^:?*[\\]/;

/** Rule 1, 6 and 9 plus `--branch`'s own refusal of `HEAD`: empty or dot-led components, `@` alone. */
function badComponent(name: string): boolean {
  return name === '@' || name === 'HEAD' || name.split('/').some((c) => c === '' || c.startsWith('.'));
}

/** Each rule with the reason it gives, in the order the UI explains them. */
const RULES: ReadonlyArray<readonly [BranchNameReason, (name: string) => boolean]> = [
  ['empty', (n) => n === ''],
  ['leading-dash', (n) => n.startsWith('-')],
  ['bad-char', (n) => BAD_CHAR.test(n)],
  ['double-dot', (n) => n.includes('..')],
  ['at-brace', (n) => n.includes('@{')],
  ['trailing', (n) => n.endsWith('/') || n.endsWith('.')],
  ['lock-suffix', (n) => n.split('/').some((c) => c.endsWith('.lock'))],
  ['bad-component', badComponent],
];

/** Validates `name` as a new branch name. */
export function validateBranchName(name: string): BranchNameCheck {
  const broken = RULES.find(([, breaks]) => breaks(name));
  return broken ? { ok: false, reason: broken[0] } : { ok: true };
}
