// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { acceptCompletion, completionStatus } from '@codemirror/autocomplete';
import { CodeEditor } from '../src/ui/CodeEditor.ts';

function editorWithBib(): CodeEditor {
  const ed = new CodeEditor(() => {});
  ed.setCiteOptions([
    { key: 'Pardoll_2012', detail: 'Pardoll 2012', info: 'PD-1 blockade' },
    { key: 'Shannon_2001', detail: 'Shannon 2001', info: 'Spider venom' },
  ]);
  return ed;
}

/** Simulate typing (userEvent=input, which is what activateOnTyping keys
 *  on), then wait out the 100 ms activateOnTypingDelay. */
async function type(ed: CodeEditor, text: string): Promise<void> {
  for (const ch of text) {
    const pos = ed.view.state.selection.main.head;
    ed.view.dispatch({
      changes: { from: pos, insert: ch },
      selection: { anchor: pos + 1 },
      userEvent: 'input',
    });
  }
  await new Promise((r) => setTimeout(r, 250));
}

describe('cite-key completion', () => {
  it('opens the popup inside [@partial and accepts with the closing bracket', async () => {
    const ed = editorWithBib();
    ed.value = 'see [';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, '@Pard');
    expect(completionStatus(ed.view.state)).toBe('active');
    expect(acceptCompletion(ed.view)).toBe(true);
    expect(ed.value).toBe('see [@Pardoll_2012]');
  });

  it('does not complete outside brackets', async () => {
    const ed = editorWithBib();
    ed.value = 'email me at ';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, '@Pard');
    expect(completionStatus(ed.view.state)).not.toBe('active');
  });

  it('keeps an existing closing bracket instead of doubling it', async () => {
    const ed = editorWithBib();
    ed.value = 'see [@Sha]';
    ed.view.dispatch({ selection: { anchor: 'see [@Sha'.length } });
    await type(ed, 'nnon');
    expect(completionStatus(ed.view.state)).toBe('active');
    acceptCompletion(ed.view);
    expect(ed.value).toBe('see [@Shannon_2001]');
  });
});
