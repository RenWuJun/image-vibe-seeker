"""The worker and desktop share one extension registry. Originals are never changed."""
import json
from pathlib import Path

FORMATS = json.loads(Path(__file__).with_name('image-formats.json').read_text(encoding='utf-8'))
EXTENSIONS = {'.' + ext for entry in FORMATS for ext in entry['extensions']}


def open_image(file):
    from PIL import Image
    if Path(file).suffix.lower() in {'.heic', '.heif'}:
        from pillow_heif import register_heif_opener
        register_heif_opener()
    # Pillow selects the primary HEIF image, otherwise frame/page zero.
    return Image.open(file)


def verify_codecs():
    from PIL import Image, features
    from pillow_heif import register_heif_opener, libheif_info
    register_heif_opener()
    Image.init()
    if not features.check('avif') or not features.check('libtiff'):
        raise RuntimeError('The embedding runtime requires Pillow with AVIF and TIFF support.')
    if not libheif_info().get('decoders', {}).get('libde265'):
        raise RuntimeError('The embedding runtime requires an HEIC decoder.')


if __name__ == '__main__':
    verify_codecs()
