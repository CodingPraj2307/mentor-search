// Converts the licensed stock photographs in public/img/stock to WebP.
//
// The originals downloaded from Openverse are 150-400 KB JPEGs sized far larger
// than anywhere we display them, which is wasted bandwidth on every page view.
// This resizes each one to the widest box it is ever shown in (1000px) and
// re-encodes it as WebP, which cuts the set from ~2.2 MB to ~200 KB.
//
// Run with: node tools/optimize-images.js
// Requires sharp, which is not a project dependency (it is a large native
// package and the app never needs it at runtime). Install it just for this run:
//   npm install --no-save sharp
// Safe to re-run; it skips files that are already converted.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const DIR = path.join(__dirname, '..', 'public', 'img', 'stock');
const MAX_WIDTH = 1000;
const QUALITY = 72;

async function main() {
  const jpegs = fs.readdirSync(DIR).filter((f) => /\.jpe?g$/i.test(f));
  if (!jpegs.length) {
    console.log('Nothing to do: no JPEGs left in public/img/stock.');
    return;
  }

  let before = 0;
  let after = 0;
  for (const file of jpegs) {
    const from = path.join(DIR, file);
    const to = path.join(DIR, file.replace(/\.jpe?g$/i, '.webp'));
    const originalBytes = fs.statSync(from).size;

    await sharp(from)
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toFile(to);

    const newBytes = fs.statSync(to).size;
    before += originalBytes;
    after += newBytes;
    fs.unlinkSync(from);
    console.log(`${file} -> ${path.basename(to)}  ${kb(originalBytes)} -> ${kb(newBytes)}`);
  }
  console.log(`\nTotal: ${kb(before)} -> ${kb(after)} (${Math.round((1 - after / before) * 100)}% smaller)`);
  console.log('Remember: photo credits in lib/photo-credits.json point at these filenames.');
}

const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
