import fs from 'fs';
import path from 'path';

export interface OgFontSpec {
  name: 'Roboto';
  data: ArrayBuffer;
  weight: 400 | 700;
  style: 'normal';
}

let cachedFontsPromise: Promise<OgFontSpec[]> | null = null;

function bufferToArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

/**
 * Loads bundled Apache-2.0 Roboto Regular + Bold TTF fonts (full Latin,
 * Latin-ext, and Cyrillic coverage across all 8 supported locales). Cached
 * once per server instance — zero runtime Google Fonts fetches.
 */
export function loadOgFonts(): Promise<OgFontSpec[]> {
  if (cachedFontsPromise === null) {
    const fontsDir = path.join(process.cwd(), 'src', 'lib', 'og', 'fonts');
    cachedFontsPromise = Promise.all([
      fs.promises.readFile(path.join(fontsDir, 'Roboto-Regular.ttf')),
      fs.promises.readFile(path.join(fontsDir, 'Roboto-Bold.ttf')),
    ])
      .then(([regular, bold]): OgFontSpec[] => [
        {
          name: 'Roboto',
          data: bufferToArrayBuffer(regular),
          weight: 400,
          style: 'normal',
        },
        {
          name: 'Roboto',
          data: bufferToArrayBuffer(bold),
          weight: 700,
          style: 'normal',
        },
      ])
      .catch((error: unknown) => {
        cachedFontsPromise = null;
        throw error;
      });
  }
  return cachedFontsPromise;
}
