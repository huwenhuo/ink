// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PlotModule } from '../src/modules/table/PlotModule.ts';

/** Constructor smoke (the gel boot-killer lesson): PlotModule mounts inside
 *  App's constructor; a throw here takes the whole app down. */
describe('PlotModule construction', () => {
  it('mounts without throwing — controls + stage, no grid', () => {
    const host = document.createElement('div');
    const plot = new PlotModule({ host, status: () => {}, onActiveChanged: () => {}, onOpen: () => {} });
    expect(host.querySelector('.plot-view')).not.toBeNull();
    expect(host.querySelector('.plot-stage')).not.toBeNull();
    expect(host.querySelector('.plot-panel')).not.toBeNull(); // ticks panel + code box
    expect(host.querySelector('.plot-code')).not.toBeNull();
    expect(host.querySelector('.csv-grid')).toBeNull(); // plot station only
    expect(plot.active).toBe(false);
  });
});
