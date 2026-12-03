/**
 * Accent colour values per family, accent and mode (plan §7). `accent` is the token value, `ink`
 * the text drawn on it, `lift` the accent-tinted text used by frosted chip and label text.
 * Values marked "adjusted" in the plan are official colours darkened (light) or lightened (dark)
 * to meet the contrast floors (D12). Setup seeds `lift` with the accent itself; Agent 2 tunes it
 * against the real-cascade contrast oracle.
 */
import { ACCENT_IDS, type AccentId, type EffectiveMode, type ThemeFamily } from './theme-contract';

export interface AccentValues {
  readonly accent: string;
  readonly ink: string;
  readonly lift: string;
}

type FamilyTable<F extends ThemeFamily> = { readonly [A in AccentId<F>]: Readonly<Record<EffectiveMode, AccentValues>> };
export type AccentTable = { readonly [F in ThemeFamily]: FamilyTable<F> };

function v(accent: string, ink: string): AccentValues {
  return { accent, ink, lift: accent };
}

function pair(dark: AccentValues, light: AccentValues): Readonly<Record<EffectiveMode, AccentValues>> {
  return { dark, light };
}

const META_DARK_INK = '#11131a';
const CTP_DARK_INK = '#1e1e2e';
const RP_DARK_INK = '#191724';
const NORD_DARK_INK = '#2e3440';
const TN_DARK_INK = '#1a1b26';
const WHITE = '#fff';

export const ACCENT_TABLE: AccentTable = {
  default: {
    blue: pair(v('#3b82f6', WHITE), v('#2563eb', WHITE)),
    purple: pair(v('#bb9af7', META_DARK_INK), v('#7c3aed', WHITE)),
    pink: pair(v('#f7768e', META_DARK_INK), v('#be185d', WHITE)),
    orange: pair(v('#ff9e64', META_DARK_INK), v('#c2410c', WHITE)),
    green: pair(v('#9ece6a', META_DARK_INK), v('#15803d', WHITE)),
    cyan: pair(v('#7dcfff', META_DARK_INK), v('#0e7490', WHITE)),
  },
  catppuccin: {
    blue: pair(v('#89b4fa', CTP_DARK_INK), v('#1e66f5', '#eff1f5')),
    lavender: pair(v('#b4befe', CTP_DARK_INK), v('#5767c0', WHITE)),
    mauve: pair(v('#cba6f7', CTP_DARK_INK), v('#8839ef', WHITE)),
    pink: pair(v('#f5c2e7', CTP_DARK_INK), v('#a4538e', WHITE)),
    red: pair(v('#f38ba8', CTP_DARK_INK), v('#d20f39', WHITE)),
    peach: pair(v('#fab387', CTP_DARK_INK), v('#c64e09', WHITE)),
    green: pair(v('#a6e3a1', CTP_DARK_INK), v('#337e22', WHITE)),
    teal: pair(v('#94e2d5', CTP_DARK_INK), v('#147c82', WHITE)),
  },
  'rose-pine': {
    love: pair(v('#eb6f92', RP_DARK_INK), v('#ab5e74', WHITE)),
    gold: pair(v('#f6c177', RP_DARK_INK), v('#9f6b23', WHITE)),
    rose: pair(v('#ebbcba', RP_DARK_INK), v('#a66461', WHITE)),
    pine: pair(v('#357791', WHITE), v('#286983', '#faf4ed')),
    foam: pair(v('#9ccfd8', RP_DARK_INK), v('#487c86', WHITE)),
    iris: pair(v('#c4a7e7', RP_DARK_INK), v('#7f6b95', WHITE)),
  },
  nord: {
    frost: pair(v('#88c0d0', NORD_DARK_INK), v('#577b85', WHITE)),
    'frost-teal': pair(v('#8fbcbb', NORD_DARK_INK), v('#5e7c7b', WHITE)),
    'frost-blue': pair(v('#81a1c1', NORD_DARK_INK), v('#617991', WHITE)),
    'frost-deep': pair(v('#839ebf', NORD_DARK_INK), v('#5778a0', WHITE)),
    'aurora-red': pair(v('#cf898f', NORD_DARK_INK), v('#b45b64', WHITE)),
    'aurora-orange': pair(v('#d18b74', NORD_DARK_INK), v('#a06856', WHITE)),
    'aurora-green': pair(v('#a3be8c', NORD_DARK_INK), v('#6a7b5b', WHITE)),
    'aurora-purple': pair(v('#b690af', NORD_DARK_INK), v('#8b6d85', WHITE)),
  },
  tokyonight: {
    blue: pair(v('#7aa2f7', TN_DARK_INK), v('#2056a1', WHITE)),
    cyan: pair(v('#7dcfff', TN_DARK_INK), v('#006080', WHITE)),
    teal: pair(v('#1abc9c', TN_DARK_INK), v('#0c6655', WHITE)),
    green: pair(v('#9ece6a', TN_DARK_INK), v('#4b6330', WHITE)),
    yellow: pair(v('#e0af68', TN_DARK_INK), v('#735933', WHITE)),
    orange: pair(v('#ff9e64', TN_DARK_INK), v('#984f00', WHITE)),
    red: pair(v('#f7768e', TN_DARK_INK), v('#cb2354', WHITE)),
    magenta: pair(v('#bb9af7', TN_DARK_INK), v('#723fb5', WHITE)),
  },
};

/** Card preview: [base, green, highlight]; the accent slot comes from the family's default accent. */
export type FamilySwatch = readonly [base: string, green: string, highlight: string];

export const FAMILY_SWATCHES: { readonly [F in ThemeFamily]: Readonly<Record<EffectiveMode, FamilySwatch>> } = {
  default: { dark: ['#1c2028', '#22c55e', '#fbbf24'], light: ['#eceef3', '#16a34a', '#d97706'] },
  catppuccin: { dark: ['#1e1e2e', '#a6e3a1', '#f5c2e7'], light: ['#eff1f5', '#40a02b', '#ea76cb'] },
  'rose-pine': { dark: ['#191724', '#9ccfd8', '#f6c177'], light: ['#faf4ed', '#56949f', '#ea9d34'] },
  nord: { dark: ['#2e3440', '#a3be8c', '#ebcb8b'], light: ['#eceff4', '#6a7b5b', '#d08770'] },
  tokyonight: { dark: ['#1a1b26', '#9ece6a', '#bb9af7'], light: ['#e1e2e7', '#587539', '#9854f1'] },
};

/** Look up one accent's values; `accent` must belong to `family`. */
export function accentValues<F extends ThemeFamily>(family: F, accent: AccentId<F>, mode: EffectiveMode): AccentValues {
  return (ACCENT_TABLE[family] as FamilyTable<F>)[accent][mode];
}

/** Every family's accent ids in picker order (re-exported for table-driven tests). */
export const TABLE_ACCENT_IDS = ACCENT_IDS;
