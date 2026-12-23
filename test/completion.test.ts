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

describe('# ref completion', () => {
  it('lists doc labels after # and inserts the key', async () => {
    const ed = editorWithBib();
    ed.setRefOptions([
      { key: 'fig:spider', detail: 'Spider plot', info: '../figure/002.svg' },
      { key: 'sec:methods', detail: 'Methods', info: '' },
    ]);
    ed.value = 'see ';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, '#fig:');
    expect(completionStatus(ed.view.state)).toBe('active');
    acceptCompletion(ed.view);
    expect(ed.value).toBe('see #fig:spider');
  });

  it('does not fire for headings at line start', async () => {
    const ed = editorWithBib();
    ed.setRefOptions([{ key: 'fig:spider', detail: '', info: '' }]);
    ed.value = '';
    await type(ed, '#');
    expect(completionStatus(ed.view.state)).not.toBe('active');
  });

  it('does not fire inside {…} label definitions, and spaces land there', async () => {
    const ed = editorWithBib();
    ed.setRefOptions([{ key: 'fig:spider', detail: '', info: '' }]);
    ed.value = '![cap](f.svg){#fig:spider';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, ' width');
    expect(completionStatus(ed.view.state)).not.toBe('active');
    expect(ed.value).toBe('![cap](f.svg){#fig:spider width');
  });
});

describe('! include completion', () => {
  it('offers files inside !INCLUDE[ and closes the bracket', async () => {
    const ed = editorWithBib();
    ed.setIncludeOptions(['methods.md', 'intro.md', 'figure-notes.md']);
    ed.value = '!INCLUDE[';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, 'met');
    expect(completionStatus(ed.view.state)).toBe('active');
    acceptCompletion(ed.view);
    expect(ed.value).toBe('!INCLUDE[methods.md]');
  });

  it('reminds of the syntax on bare !', async () => {
    const ed = editorWithBib();
    ed.setIncludeOptions(['methods.md']);
    ed.value = 'next: ';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, '!');
    expect(completionStatus(ed.view.state)).toBe('active');
    acceptCompletion(ed.view);
    expect(ed.value).toBe('next: !INCLUDE[]');
  });
});

describe('![ figure template', () => {
  it('offers figure skeletons after ![', async () => {
    const ed = editorWithBib();
    ed.value = 'prose !';
    ed.view.dispatch({ selection: { anchor: ed.view.state.doc.length } });
    await type(ed, '[');
    expect(completionStatus(ed.view.state)).toBe('active');
    acceptCompletion(ed.view);
    expect(ed.value).toContain('![caption](../figure/figure.svg)');
  });
});
