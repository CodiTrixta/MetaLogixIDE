/**
 * A short note that must be reachable without a pointer: the span takes keyboard focus, carries the
 * note as its `title` (the hover tooltip) and repeats it as visually hidden text for screen readers.
 * `children` is the visible content; `className` styles the span.
 */
interface Props {
  readonly note: string;
  readonly className?: string;
  readonly testId?: string;
  readonly busy?: boolean;
  readonly children: React.ReactNode;
}

const FOCUS = 'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[--accent] rounded';

export function WorktreeNote({ note, className = '', testId, busy, children }: Props): React.JSX.Element {
  return (
    <span data-testid={testId} tabIndex={0} title={note} aria-busy={busy} className={`${className} ${FOCUS}`}>
      {children}
      <span className="sr-only">{note}</span>
    </span>
  );
}
