/**
 * The reconciler driving the real chat, intent and feedback outbox watchers on
 * per-test temp project folders (AC16, AC17, AC18, AC19). Uses the real
 * filesystem and fs.watch; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import log from 'electron-log/main';
import { createAgentChatReconciler } from '@main/agent-chat/reconciler';
import { startOutboxWatcher, type OutboxWatcher } from '@main/chat/outbox-watcher';
import { startIntentWatcher, type IntentWatcher } from '@main/chat/intent-watcher';
import { startFeedbackWatcher, type FeedbackWatcher } from '@main/feedback/outbox-watcher';
import { createRateLimiter } from '@main/feedback/rate-limit';

const CHAT = 'chat-outbox.jsonl';
const INTENT = 'intent-outbox.jsonl';
const FEEDBACK = 'feedback-outbox.jsonl';
const FILES = [CHAT, INTENT, FEEDBACK];

const chatLine = (body: string) => `${JSON.stringify({ from: { agent: 'claude', shell: 0 }, to: [{ agent: 'human' }], body })}\n`;
const intentLine = (text: string) => `${JSON.stringify({ from: { agent: 'claude', shell: 0 }, text })}\n`;
const feedbackLine = (title: string) => `${JSON.stringify({ type: 'bug', title, from: { agent: 'claude', shell: 0 } })}\n`;

let root: string;
let watchers: [OutboxWatcher, IntentWatcher, FeedbackWatcher] | null = null;

function project(id: number, withMetaide = false): { id: number; path: string } {
  const path = join(root, `p${id}`);
  mkdirSync(path);
  if (withMetaide) mkdirSync(join(path, '.metaide'));
  return { id, path };
}

const outbox = (p: { path: string }, file: string) => join(p.path, '.metaide', file);

function rig(projects: Array<{ id: number; path: string }>, disabled: number[] = []) {
  const off = new Set(disabled);
  const append = vi.fn(async (req: { projectId: number; body: string }) => ({ entry: { id: req.body } }));
  const intents: Array<{ projectId: number; text: string }> = [];
  const reports: Array<{ projectId: number; title: string }> = [];
  const chat = startOutboxWatcher({ chat: { append } as never, projects: [] });
  const intent = startIntentWatcher({
    projects: [],
    onChanged: ({ projectId, update }) => intents.push({ projectId, text: update.text }),
  });
  const feedback = startFeedbackWatcher({
    projects: [],
    limiter: createRateLimiter(),
    runtime: () => ({ appVersion: '0.0.0', metaprojectOrigin: null }),
    onSubmitted: ({ projectId, submitted }) => reports.push({ projectId, title: submitted.ticket.name }),
  });
  watchers = [chat, intent, feedback];
  const reconciler = createAgentChatReconciler({
    watchers: () => watchers ?? [],
    projects: { list: () => projects },
    policy: { isEnabled: (id) => !off.has(id) },
    stopGroups: () => undefined,
  });
  const bodies = (projectId: number) =>
    append.mock.calls.filter(([req]) => req.projectId === projectId).map(([req]) => req.body);
  const texts = (projectId: number) => intents.filter((i) => i.projectId === projectId).map((i) => i.text);
  const titles = (projectId: number) => reports.filter((r) => r.projectId === projectId).map((r) => r.title);
  return { off, reconciler, bodies, texts, titles };
}

function writeAll(p: { path: string }, tag: string): void {
  appendFileSync(outbox(p, CHAT), chatLine(`chat-${tag}`));
  appendFileSync(outbox(p, INTENT), intentLine(`intent-${tag}`));
  appendFileSync(outbox(p, FEEDBACK), feedbackLine(`feedback-${tag}`));
}

const waitFor = (fn: () => void) => vi.waitFor(fn, { timeout: 3000, interval: 20 });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'agent-chat-reconcile-'));
  vi.spyOn(log, 'info').mockImplementation(() => undefined);
  vi.spyOn(log, 'warn').mockImplementation(() => undefined);
  vi.spyOn(log, 'debug').mockImplementation(() => undefined);
});

afterEach(() => {
  for (const w of watchers ?? []) w.stop();
  watchers = null;
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('reconciler with the real outbox watchers', () => {
  it('at start, a disabled project gets no .metaide/ and an enabled one gets the folder but no outbox file (AC17, AC18)', () => {
    const on = project(1);
    const off = project(2);
    rig([on, off], [2]).reconciler.reconcile();
    expect(existsSync(join(off.path, '.metaide'))).toBe(false);
    expect(existsSync(join(on.path, '.metaide'))).toBe(true);
    expect(readdirSync(join(on.path, '.metaide'))).toEqual([]);
  });

  it('enable at runtime skips lines already in an outbox and processes appended ones (AC18)', async () => {
    const p = project(1, true);
    writeAll(p, 'before');
    const r = rig([p], [1]);
    r.reconciler.reconcile();
    r.off.delete(1);
    r.reconciler.reconcile();
    writeAll(p, 'after');
    await waitFor(() => {
      expect(r.bodies(1)).toEqual(['chat-after']);
      expect(r.texts(1)).toEqual(['intent-after']);
      expect(r.titles(1)).toEqual([expect.stringContaining('feedback-after')]);
    });
  });

  it('enable at runtime reads an outbox that first appears afterwards from its first line (AC18, AC19)', async () => {
    const p = project(1);
    const r = rig([p], [1]);
    r.reconciler.reconcile();
    expect(existsSync(join(p.path, '.metaide'))).toBe(false);
    r.off.delete(1);
    r.reconciler.reconcile();
    for (const file of FILES) expect(existsSync(outbox(p, file))).toBe(false);
    writeFileSync(outbox(p, CHAT), chatLine('first') + chatLine('second'));
    writeFileSync(outbox(p, INTENT), intentLine('first'));
    writeFileSync(outbox(p, FEEDBACK), feedbackLine('first'));
    await waitFor(() => {
      expect(r.bodies(1)).toEqual(['first', 'second']);
      expect(r.texts(1)).toEqual(['first']);
      expect(r.titles(1)).toEqual([expect.stringContaining('first')]);
    });
  });

  it('after disable, appended lines produce no chat entry, badge or report while another project still works (AC16)', async () => {
    const off = project(1, true);
    const on = project(2, true);
    const r = rig([off, on]);
    r.reconciler.reconcile();
    writeAll(off, 'while-on');
    await waitFor(() => expect(r.titles(1)).toHaveLength(1));
    r.off.add(1);
    r.reconciler.reconcile();
    writeAll(off, 'while-off');
    writeAll(on, 'control');
    await waitFor(() => {
      expect(r.bodies(2)).toEqual(['chat-control']);
      expect(r.texts(2)).toEqual(['intent-control']);
      expect(r.titles(2)).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(r.bodies(1)).toEqual(['chat-while-on']);
    expect(r.texts(1)).toEqual(['intent-while-on']);
    expect(r.titles(1)).toEqual([expect.stringContaining('feedback-while-on')]);
  });
});
