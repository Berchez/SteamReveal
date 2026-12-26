import { loadOgFonts } from './ogFonts';

describe('loadOgFonts', () => {
  it('loads cached Roboto Regular (400) and Bold (700) TTF buffers', async () => {
    const first = await loadOgFonts();
    const second = await loadOgFonts();

    expect(first).toBe(second);
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({
      name: 'Roboto',
      weight: 400,
      style: 'normal',
    });
    expect(first[1]).toMatchObject({
      name: 'Roboto',
      weight: 700,
      style: 'normal',
    });
    expect(first[0].data.byteLength).toBeGreaterThan(10_000);
    expect(first[1].data.byteLength).toBeGreaterThan(10_000);
  });
});
