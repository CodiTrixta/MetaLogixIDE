import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project } from '@shared/types';

vi.mock('@renderer/api', () => ({ api: { invoke: vi.fn(async () => ({})), on: vi.fn(() => () => undefined) } }));

const { StatusBar } = await import('@renderer/components/StatusBar');

const project: Project = {
  id: 1, rootId: 1, name: 'demo', path: '/p/demo', config: {},
  metaprojectProjectId: null, linkedChatChannelId: null, lastOpenedAt: null,
  pinned: false, hidden: false, firstLaunchedAt: null,
};

function renderWith(opts: { onReportFeedback?: () => void } = {}): string {
  return renderToStaticMarkup(
    <StatusBar
      project={project}
      aliveCount={0}
      onOpenPalette={() => undefined}
      onReportFeedback={opts.onReportFeedback}
    />,
  );
}

describe('StatusBar feedback button', () => {
  it('renders a visible feedback button with an accessible name when `onReportFeedback` is provided', () => {
    const html = renderWith({ onReportFeedback: () => undefined });
    const match = /<button[^>]*data-testid="statusbar-feedback"[^>]*>/.exec(html);
    expect(match, `no statusbar-feedback button in: ${html}`).not.toBeNull();
    const btn = match![0]!;
    expect(btn).toMatch(/aria-label="Report a bug \/ Leave feedback"/);
    expect(btn).toMatch(/title="Report a bug \/ Leave feedback"/);
  });

  it('omits the feedback button when `onReportFeedback` is not provided', () => {
    const html = renderWith();
    expect(html).not.toContain('statusbar-feedback');
  });
});
