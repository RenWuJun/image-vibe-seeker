"""Generate our own tiny, non-photographic codec fixtures; needs Pillow + pillow-heif."""
from pathlib import Path
from PIL import Image
from pillow_heif import register_heif_opener

register_heif_opener()
root = Path(__file__).parents[1] / 'test/fixtures/image-formats'
root.mkdir(parents=True, exist_ok=True)
red = Image.new('RGB', (40, 20), (240, 20, 10))
blue = Image.new('RGB', red.size, (10, 20, 240))
for ext, codec in {'jpg': 'JPEG', 'jpeg': 'JPEG', 'jfif': 'JPEG', 'jpe': 'JPEG',
                   'png': 'PNG', 'webp': 'WEBP', 'gif': 'GIF', 'bmp': 'BMP',
                   'tif': 'TIFF', 'tiff': 'TIFF', 'avif': 'AVIF', 'heic': 'HEIF', 'heif': 'HEIF'}.items():
    red.save(root / f'red.{ext}', format=codec)
red.save(root / 'pages.tiff', save_all=True, append_images=[blue])
red.save(root / 'animated.gif', save_all=True, append_images=[blue], duration=100, loop=0)
red.save(root / 'animated.webp', save_all=True, append_images=[blue], duration=100, loop=0)
red.save(root / 'animated.avif', save_all=True, append_images=[blue], duration=100, loop=0)
# A HEIF container's primary image need not be its first image.
blue.save(root / 'primary.heic', save_all=True, append_images=[red], primary_index=1)
exif = Image.Exif()
exif[274] = 6
red.save(root / 'rotated.tiff', exif=exif)
red.save(root / 'rotated.heic', exif=exif.tobytes())
red.convert('1').save(root / 'mono.bmp')
red.convert('P').save(root / 'palette.bmp')
red.convert('RGBA').save(root / 'rgba.bmp')
Image.new('RGB', (1000, 500), (240, 20, 10)).save(root / 'large.tiff', compression='tiff_lzw')
print(root)
