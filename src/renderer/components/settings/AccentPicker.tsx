import type { KeyboardEvent } from 'react';
import { CheckIcon } from '@renderer/components/CheckIcon';
import { ICON_SIZE } from '@renderer/components/icon-size';
import { nextOptionIndex } from '@renderer/components/settings/option-keys';
import { SETTINGS_TAB_COPY, SETTINGS_TAB_TESTIDS } from '@renderer/components/settings/settings-tabs-contract';
import { ACCENT_TABLE, type AccentValues } from '@renderer/theme/accent-table';
import { ACCENT_IDS, ACCENT_LABELS, type AccentId, type EffectiveMode, type ThemeFamily } from '@renderer/theme/theme-contract';

interface Props {
  readonly family: ThemeFamily;
  readonly accent: AccentId;
  readonly effective: EffectiveMode;
  readonly onSelect: (accent: AccentId) => void;
}

type FamilyValues = Readonly<Record<string, Readonly<Record<EffectiveMode, AccentValues>>>>;

const OPTION =
  'pressable flex h-11 w-11 items-center justify-center rounded-full focus-visible:rounded-full';
const RING = 'shadow-[0_0_0_2px_var(--surface-field),0_0_0_4px_var(--text)]';

/**
 * Accent picker: a radiogroup named "Accent" with one swatch radio per accent of `family`, painted
 * with the table colour for the `effective` mode. The `accent` radio is checked, tabbable and
 * marked by a ring plus a check glyph, so selection never relies on colour alone. Arrow keys move
 * and select with wrap-around, then focus the new radio. Emits `onSelect(accentId)`.
 */
export function AccentPicker({ family, accent, effective, onSelect }: Props) {
  const ids: readonly AccentId[] = ACCENT_IDS[family];
  const values = ACCENT_TABLE[family] as FamilyValues;

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    const next = nextOptionIndex(ids.indexOf(accent), ids.length, event.key);
    if (next === null) return;
    event.preventDefault();
    const id = ids[next]!;
    onSelect(id);
    event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-accent-id="${id}"]`)?.focus();
  }

  return (
    <div
      role="radiogroup"
      aria-label={SETTINGS_TAB_COPY.accentGroupLabel}
      data-testid={SETTINGS_TAB_TESTIDS.accentPicker}
      className="flex flex-wrap gap-1"
    >
      {ids.map((id) => {
        const checked = id === accent;
        const { accent: colour, ink } = values[id]![effective];
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={ACCENT_LABELS[id]}
            title={ACCENT_LABELS[id]}
            tabIndex={checked ? 0 : -1}
            data-accent-id={id}
            data-testid={SETTINGS_TAB_TESTIDS.accentOption(id)}
            onClick={() => onSelect(id)}
            onKeyDown={onKeyDown}
            className={OPTION}
          >
            <span
              data-swatch
              aria-hidden="true"
              className={`flex h-7 w-7 items-center justify-center rounded-full ${checked ? RING : ''}`}
              style={{ background: colour, color: ink }}
            >
              {checked && <CheckIcon size={ICON_SIZE.md} />}
            </span>
          </button>
        );
      })}
    </div>
  );
}
