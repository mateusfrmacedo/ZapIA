import sharp from 'sharp';
import pngToIco from 'png-to-ico';
import { readFile, writeFile } from 'node:fs/promises';
// Flatten the existing monkey artwork onto the opaque app background.
const source = await readFile('assets/monkey.svg');
const png = await sharp(source).resize(256, 256).flatten({ background: '#17191e' }).ensureAlpha(1).png().toBuffer();
await writeFile('assets/icon.png', png);
await writeFile('assets/icon.ico', await pngToIco(png));
const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
for (let i = 3; i < data.length; i += info.channels) if (data[i] !== 255) throw Error('Ícone com transparência');
