// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { CsvModule } from '../src/modules/table/CsvModule.ts';

/**
 * Constructor smoke test — same lesson as gelmodule.test.ts: CsvModule is
 * built inside App's constructor, so a field used before its assignment here
 * takes the whole app down, and tsc cannot see it past a definite-assignment
 * `!`. (The constructor also appends to the host: check the mount.)
 */
describe('CsvModule construction', () => {
  it('mounts without throwing — grid only, plotting lives in PlotModule', () => {
    const host = document.createElement('div');
    const csv = new CsvModule({ host, status: () => {}, onActiveChanged: () => {}, onOpen: () => {} });
    expect(host.querySelector('.csv-view')).not.toBeNull();
    expect(host.querySelector('.csv-grid')).not.toBeNull();
    expect(host.querySelector('.plot-view')).toBeNull(); // data station only
    expect(csv.active).toBe(false);
  });
});
