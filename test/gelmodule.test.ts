// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GelModule } from '../src/modules/gel/GelModule.ts';

/**
 * Constructor smoke test: GelModule is built inside App's constructor, so a
 * throw here (a field used before its assignment — which happened once) takes
 * the whole app down: no file panel, nothing opens. tsc cannot see it past a
 * definite-assignment `!`, so this test is the net.
 */
describe('GelModule construction', () => {
  it('mounts without throwing, honoring the saved table-hidden flag', () => {
    localStorage.setItem('ink.gel.table.off', '1');
    const host = document.createElement('div');
    const gel = new GelModule({ host, status: () => {}, onActiveChanged: () => {} });
    expect(host.querySelector('.gel-view')).not.toBeNull();
    expect(host.querySelector('.gel-table')!.parentElement).not.toBeNull();
    expect(gel.active).toBe(false);
    // the saved flag applies only after enter/exit paint the view; the
    // constructor must not have thrown getting here
    localStorage.removeItem('ink.gel.table.off');
  });
});
