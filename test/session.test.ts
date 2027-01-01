import { describe, expect, it } from 'vitest';
import {
  parseSession,
  restorePlan,
  serializeSession,
  type Session,
} from '../src/app/session';

const j = (s: Partial<Session>): string => JSON.stringify(s);

describe('parseSession', () => {
  it('is null with nothing saved', () => {
    expect(parseSession(null, null)).toBeNull();
    expect(parseSession('', null)).toBeNull();
    expect(parseSession(j({ open: [] }), null)).toBeNull();
  });

  it('reads the old one-path entry as a one-file session', () => {
    expect(parseSession(null, '/a/x.svg')).toEqual({ open: ['/a/x.svg'], active: '/a/x.svg' });
  });

  it('keeps the set and the active file', () => {
    const raw = j({ open: ['/a/x.md', '/a/y.md', '/a/f.svg'], active: '/a/y.md' });
    expect(parseSession(raw, '/ignored.svg')).toEqual({
      open: ['/a/x.md', '/a/y.md', '/a/f.svg'],
      active: '/a/y.md',
    });
  });

  it('drops chrome files and duplicates, and is null when nothing is left', () => {
    expect(parseSession(j({ open: ['/a/index.html', '/a/x.md', '/a/x.md'] }), null)).toEqual({
      open: ['/a/x.md'],
      active: '/a/x.md',
    });
    expect(parseSession(j({ open: ['/a/package.json'] }), null)).toBeNull();
    expect(parseSession(j({ open: ['/a/package.json'] }), '/a/package.json')).toBeNull();
  });

  it('survives a corrupt entry and an active that is no longer open', () => {
    expect(parseSession('{oops', '/a/x.md')).toEqual({ open: ['/a/x.md'], active: '/a/x.md' });
    expect(parseSession('{oops', null)).toBeNull();
    expect(parseSession(j({ open: ['/a/x.md', '/a/y.md'], active: '/a/gone.md' }), null)).toEqual({
      open: ['/a/x.md', '/a/y.md'],
      active: '/a/y.md', // the most recent one, not a second copy of a closed file
    });
    expect(parseSession('{"open":["/a/x.md",7,null]}', null)).toEqual({
      open: ['/a/x.md'],
      active: '/a/x.md',
    });
  });

  it('round-trips through serializeSession', () => {
    const s: Session = { open: ['/a/x.md', '/a/f.svg'], active: '/a/f.svg' };
    expect(parseSession(serializeSession(s), null)).toEqual(s);
  });

  it('restores a gel image that was on screen', () => {
    // the gel view has no tab: its png is in the set only while shown
    const s: Session = { open: ['/a/x.md', '/g/gelB.png'], active: '/g/gelB.png' };
    expect(parseSession(serializeSession(s), null)).toEqual(s);
    const plan = restorePlan(parseSession(serializeSession(s), null)!);
    expect(plan.active).toBe('/g/gelB.png');
    expect(plan.tabs).toEqual(['/a/x.md']); // the doc comes back as a tab behind it
  });

  it('restores a csv that was on screen', () => {
    // the csv view has no tab either: its file is in the set only while shown
    const s: Session = { open: ['/a/x.md', '/d/counts.csv'], active: '/d/counts.csv' };
    expect(parseSession(serializeSession(s), null)).toEqual(s);
    const plan = restorePlan(parseSession(serializeSession(s), null)!);
    expect(plan.active).toBe('/d/counts.csv'); // openByPath routes it to the grid
    expect(plan.tabs).toEqual(['/a/x.md']);
  });

  it('restores the plot interface through its spec file', () => {
    // the plot view is keyed on <stem>.plot.json — restorable, and the
    // route sends *.plot.json to the plot interface, not the text pane
    const s: Session = { open: ['/a/x.md', '/d/counts.plot.json'], active: '/d/counts.plot.json' };
    expect(parseSession(serializeSession(s), null)).toEqual(s);
    const plan = restorePlan(parseSession(serializeSession(s), null)!);
    expect(plan.active).toBe('/d/counts.plot.json');
    expect(plan.tabs).toEqual(['/a/x.md']);
  });

  it('carries the library and which view of it was on screen', () => {
    // the table was showing: the shown flag rides along
    const shown: Session = {
      open: ['/a/x.md', '/r/lib.bib'],
      active: '/r/lib.bib',
      library: '/r/lib.bib',
      tableShown: true,
    };
    expect(parseSession(serializeSession(shown), null)).toEqual(shown);
    // a table in the background keeps the library but not the flag
    const bg: Session = { open: ['/a/x.md', '/r/lib.bib'], active: '/a/x.md', library: '/r/lib.bib' };
    expect(parseSession(serializeSession(bg), null)).toEqual(bg);
  });

  it('drops a library that is not in the set or not a .bib', () => {
    expect(
      parseSession(j({ open: ['/a/x.md'], active: '/a/x.md', library: '/r/gone.bib' }), null),
    ).toEqual({ open: ['/a/x.md'], active: '/a/x.md' });
    expect(
      parseSession(j({ open: ['/a/x.md', '/a/x.style'], active: '/a/x.md', library: '/a/x.style' }), null),
    ).toEqual({ open: ['/a/x.md', '/a/x.style'], active: '/a/x.md' });
  });
});

describe('serializeSession', () => {
  it('filters, dedupes, and drops an active that is not in the set', () => {
    expect(serializeSession({ open: ['/a/x.md', '/a/x.md', '/a/notes.txt'], active: '/a/x.md' }))
      .toBe(j({ open: ['/a/x.md'], active: '/a/x.md' }));
    expect(serializeSession({ open: ['/a/x.md'], active: '/a/closed.md' }))
      .toBe(j({ open: ['/a/x.md'], active: null }));
  });
});

describe('restorePlan', () => {
  it('registers the markdown as tabs and opens the active file last', () => {
    const plan = restorePlan({
      open: ['/a/x.md', '/a/y.md', '/a/f.svg', '/r/library.bib'],
      active: '/a/y.md',
    });
    expect(plan.tabs).toEqual(['/a/x.md']); // the active doc is opened, not tabbed
    expect(plan.figure).toBe('/a/f.svg');
    expect(plan.texts).toEqual(['/r/library.bib']); // open again, but behind the screen
    expect(plan.active).toBe('/a/y.md');
  });

  it('keeps every .style that was not on screen, in open order', () => {
    // the user's case: figure + doc + sheets, refresh, all sheets come back
    const plan = restorePlan({
      open: ['/a/f.svg', '/a/il4.md', '/a/il4.style', '/a/other.style'],
      active: '/a/f.svg',
    });
    expect(plan.figure).toBeNull(); // it is the active file
    expect(plan.texts).toEqual(['/a/il4.style', '/a/other.style']); // one tab each
    expect(plan.active).toBe('/a/f.svg');
  });

  it('leaves the text file to `active` when it is what was on screen', () => {
    const plan = restorePlan({ open: ['/a/f.svg', '/a/il4.style'], active: '/a/il4.style' });
    expect(plan.texts).toEqual([]); // opened once, shown
    expect(plan.active).toBe('/a/il4.style');
  });

  it('takes the figure when the figure is what was on screen', () => {
    const plan = restorePlan({ open: ['/a/x.md', '/a/f.svg'], active: '/a/f.svg' });
    expect(plan.tabs).toEqual(['/a/x.md']);
    expect(plan.figure).toBeNull(); // no point opening it twice
    expect(plan.active).toBe('/a/f.svg');
  });

  it('plans the library apart from a text tab of the same file', () => {
    // background table: still loaded, but the text tab is what the strip shows
    const bg = restorePlan({
      open: ['/a/x.md', '/r/lib.bib'],
      active: '/a/x.md',
      library: '/r/lib.bib',
    });
    expect(bg.library).toBe('/r/lib.bib');
    expect(bg.libraryShown).toBe(false);
    expect(bg.texts).toEqual(['/r/lib.bib']); // the tab strip still gets the file
    // table on screen: App must restore refs mode, not the raw text
    const shown = restorePlan({
      open: ['/r/lib.bib'],
      active: '/r/lib.bib',
      library: '/r/lib.bib',
      tableShown: true,
    });
    expect(shown.libraryShown).toBe(true);
    // same path active but the flag says the text view was up
    const asText = restorePlan({ open: ['/r/lib.bib'], active: '/r/lib.bib', library: '/r/lib.bib' });
    expect(asText.libraryShown).toBe(false);
  });
});
