"""Real image codecs + worker/cache/query; tiny inference stubs, no model download.

Run with a Python environment containing the catalog's imageDependencies.
"""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import shutil
import sqlite3
import struct
import sys
import tempfile
import types

sys.path.insert(0, str(Path(__file__).parents[1] / 'src'))
from image_formats import EXTENSIONS, open_image, verify_codecs
import embedding_worker as worker

verify_codecs()
fixtures = Path(__file__).parents[1] / 'test/fixtures/image-formats'
for file in fixtures.iterdir():
    with open_image(file) as image:
        image.load()
        if file.name.startswith('rotated.'):
            assert image.size == (20, 40), (file.name, image.size)
        elif file.name != 'large.tiff':
            assert image.size == (40, 20), (file.name, image.size)
        if file.name.startswith(('red.', 'animated.', 'pages.', 'primary.')):
            r, g, b = image.convert('RGB').getpixel((0, 0))
            assert r > 200 and g < 60 and b < 60, (file.name, r, g, b)

preprocessed = []
class Tensor:
    def to(self, *_): return self
    def unsqueeze(self, *_): return self
class Vector:
    def __len__(self): return 2
    def tobytes(self): return struct.pack('ff', 1, 0)
    def tolist(self): return [1, 0]
class Batch:
    def __init__(self, count): self.count = count
    def norm(self, **_): return 1
    def __itruediv__(self, _): return self
    def float(self): return self
    def cpu(self): return self
    def numpy(self): return [Vector() for _ in range(self.count)]
class Model:
    def to(self, *_): return self
    def eval(self): return self
    def encode_image(self, tensor): return Batch(getattr(tensor, 'count', 1))
def stack(tensors):
    result = Tensor()
    result.count = len(tensors)
    return result
def preprocess(image):
    image.load()
    assert image.mode == 'RGB'
    preprocessed.append(image.size)
    return Tensor()
sys.modules['torch'] = types.SimpleNamespace(inference_mode=contextlib.nullcontext, stack=stack)
sys.modules['open_clip'] = types.SimpleNamespace(create_model_and_transforms=lambda *_, **__: (Model(), None, preprocess))

with tempfile.TemporaryDirectory(prefix='ivs-format-worker-') as directory:
    root = Path(directory)
    images = root / 'images'
    images.mkdir()
    for ext in EXTENSIONS:
        shutil.copyfile(fixtures / f'red{ext}', images / f'image{ext.upper()}')
    weights = root / 'portable.bin'
    weights.write_bytes(b'fixture model')
    identity = 'sha256:' + hashlib.sha256(weights.read_bytes()).hexdigest()
    common = ['--device', 'cpu', '--model', 'fixture', '--pretrained', 'fixture',
              '--cache', str(root), '--weight-identity', identity]
    def invoke(action, extra):
        sys.argv = ['worker', action, *common, *extra]
        output = io.StringIO()
        with contextlib.redirect_stdout(output): worker.main()
        return [json.loads(line[10:]) for line in output.getvalue().splitlines() if line.startswith('IVS_EVENT ')][-1]
    args = ['--folder', str(images), '--database', str(root / 'cache.sqlite'), '--library-id', 'format-test', '--batch-size', '3']
    result = invoke('embed', args)
    assert result['embedded'] == len(EXTENSIONS) and result['failed'] == 0, result
    result = invoke('embed', args)
    assert result['embedded'] == 0 and result['skipped'] == len(EXTENSIONS), result
    with sqlite3.connect(root / 'cache.sqlite') as db:
        assert db.execute('SELECT COUNT(*) FROM library_embeddings').fetchone()[0] == len(EXTENSIONS)
    for file in images.iterdir():
        assert invoke('query', ['--image', str(file)])['vector'] == [1, 0], file.name
    bad = images / 'broken.heic'
    bad.write_bytes(b'not an image')
    try:
        invoke('embed', args)
        raise AssertionError('Corrupt HEIC was accepted')
    except RuntimeError as error:
        assert '1 unreadable or failed' in str(error), error
    shutil.copyfile(fixtures / 'red.heic', bad)
    result = invoke('embed', args)
    assert result['embedded'] == 1 and result['skipped'] == len(EXTENSIONS), result

print('PASS: actual codecs, frame/page/primary selection, all extensions in embedding and reference queries, incremental skip and corrupt-file recovery (inference stubbed)')
