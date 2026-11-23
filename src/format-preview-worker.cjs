// Decode outside Electron's main thread. No OS codecs or Python runtime needed.
const { parentPort } = require('node:worker_threads');
const fs = require('node:fs/promises');
const magick = require('@imagemagick/magick-wasm');
const ready = fs.readFile(require.resolve('@imagemagick/magick-wasm/magick.wasm'))
  .then(bytes => magick.initializeImageMagick(bytes));
parentPort.on('message', async ({ file, format, size }) => {
  try {
    await ready;
    if (!['Bmp', 'Heic', 'Avif'].includes(format)) throw new Error('Unsupported preview decoder.');
    // Explicit format prevents a renamed file invoking an unrelated delegate.
    const settings = new magick.MagickReadSettings({ format: magick.MagickFormat[format], frameCount: 1 });
    const bytes = await fs.readFile(file);
    const output = magick.ImageMagick.read(bytes, settings, image => {
      image.autoOrient();
      if (size) image.resize(new magick.MagickGeometry(`${size}x${size}>`));
      return image.write(magick.MagickFormat.Png, data => Uint8Array.from(data));
    });
    parentPort.postMessage({ bytes: output }, [output.buffer]);
  } catch (error) {
    parentPort.postMessage({ error: error.message });
  }
});
