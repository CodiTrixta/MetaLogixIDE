import { BrowserWindow, dialog } from 'electron';
import { describeIdle, type EvictionChoice, type EvictionPrompt } from './make-room';

/** The wording of the prompt, kept apart from Electron so tests can check it. */
export function evictionDialogText(info: EvictionPrompt): { message: string; detail: string } {
  const what = `${info.projectName} (tab ${info.tabNumber})`;
  const activity = info.busy
    ? `It was active in the last minute, so it may be in the middle of something.`
    : `It was last active ${describeIdle(info.idleMs)} ago.`;
  return {
    message: `metaIDE is keeping ${info.liveCount} sessions open (the limit is ${info.cap}). Close ${what} to make room?`,
    detail:
      `${activity}\n\n` +
      `Its conversation is saved. You can reopen it later with \`claude --resume\`.\n\n` +
      `You can also open the new session anyway and go over the limit for now.`,
  };
}

/** Default `Services.confirmEviction`: a native dialog on the window that sent the request. */
export async function showEvictionDialog(info: EvictionPrompt, event?: unknown): Promise<EvictionChoice> {
  const sender = (event as { sender?: Electron.WebContents } | undefined)?.sender;
  const parent = sender ? BrowserWindow.fromWebContents(sender) : null;
  // Nothing to attach to: never close a session unasked.
  if (!parent) return 'over-cap';
  const { message, detail } = evictionDialogText(info);
  const options: Electron.MessageBoxOptions = {
    type: 'question',
    title: 'Close a session?',
    message,
    detail,
    buttons: [`Close ${info.projectName} tab ${info.tabNumber} and continue`, 'Open anyway', 'Cancel'],
    defaultId: 2,
    cancelId: 2,
    noLink: true,
  };
  const { response } = await dialog.showMessageBox(parent, options);
  return response === 0 ? 'evict' : response === 1 ? 'over-cap' : 'cancel';
}
