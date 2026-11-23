const sharp = require('sharp');
const fs = require('node:fs/promises');
const { formatFor } = require('./image-formats.cjs');
async function raster(file, size) {
  const format = formatFor(file);
  if (!format) throw new Error('Unsupported image format.');
  const input = format.previewDecoder
    ? await require('./format-preview.cjs').decode(file, format.previewDecoder, size)
    : file;
  let pipeline = sharp(input, { animated: false }).rotate();
  if (size) pipeline = pipeline.resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true });
  try { return await pipeline.png().toBuffer(); }
  catch (error) {
    // Sharp does not decode AVIF image sequences. The bundled fallback reads
    // their first frame, matching the embedding worker's policy.
    if (!format.previewFallback) throw error;
    return require('./format-preview.cjs').decode(file, format.previewFallback, size);
  }
}
// Decode the image itself: OS file previews can be square even for non-square sources.
async function thumbnail(file, size = 800) {
  const bytes = await raster(file, size);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}
async function preview(file) {
  const format = formatFor(file);
  if (!format) throw new Error('Unsupported image format.');
  // Browser formats retain animation. Others get a full-resolution PNG, never
  // the 800px grid thumbnail. Conversion stays in memory and keeps the original.
  const bytes = format.mime ? await fs.readFile(file) : await raster(file);
  return `data:${format.mime || 'image/png'};base64,${bytes.toString('base64')}`;
}
module.exports = { thumbnail, preview };
