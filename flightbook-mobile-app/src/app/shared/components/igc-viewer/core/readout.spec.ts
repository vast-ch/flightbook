import { aglText } from './readout';

describe('aglText', () => {
  it('shows the real height above ground, rounded', () => {
    expect(aglText(3439.4, 3300)).toEqual({ text: '139 m', below: false });
  });

  it('does not clamp a track below the terrain to 0', () => {
    expect(aglText(3439, 3449)).toEqual({ text: '−10 m', below: true });
  });

  it('shows a dash without terrain', () => {
    expect(aglText(3439, Number.NaN)).toEqual({ text: '–', below: false });
  });
});
