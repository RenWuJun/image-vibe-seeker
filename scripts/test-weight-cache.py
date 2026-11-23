"""Exercise the real worker/cache with tiny inference stubs, without downloading models."""
import contextlib
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import struct
import subprocess
import sys
import tempfile
import types

sys.path.insert(0, str(Path(__file__).parents[1] / 'src'))
spec = importlib.util.spec_from_file_location("worker", Path(__file__).parents[1] / "src/embedding_worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)
calls = []
class Tensor:
    def to(self, *_): return self
    def unsqueeze(self, *_): return self
class Embedding:
    def __init__(self, value): self.value = value
    def norm(self, **_): return 1
    def __itruediv__(self, _): return self
    def float(self): return self
    def cpu(self): return self
    def numpy(self): return [self]
    def __len__(self): return 2
    def tobytes(self): return struct.pack("ff", self.value, 1)
class Model:
    def __init__(self, value): self.value = value
    def to(self, *_): return self
    def eval(self): return self
    def encode_image(self, _):
        calls.append(self.value)
        return Embedding(self.value)
class Image:
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def convert(self, *_): return self
sys.modules["torch"] = types.SimpleNamespace(inference_mode=contextlib.nullcontext, stack=lambda _: Tensor())
sys.modules["PIL"] = types.SimpleNamespace(Image=types.SimpleNamespace(new=lambda *_: Image(), open=lambda *_: Image()))
sys.modules["open_clip"] = types.SimpleNamespace(
    create_model_and_transforms=lambda _model, pretrained, **_: (Model(float(Path(pretrained).read_text())), None, lambda _: Tensor()))
if sys.argv[1:2] == ["--worker-fixture"]:
    sys.argv = ["worker", *sys.argv[2:]]
    worker.main()
    print("MODEL_CALLS " + json.dumps(calls))
    sys.exit(0)

events = []
with tempfile.TemporaryDirectory(prefix="ivs-weight-worker-") as directory:
    root = Path(directory)
    (root / "image.png").write_bytes(b"fixture")
    weights = root / "portable.bin"
    def run(value, identity=None, force=False):
        weights.write_text(str(value))
        fingerprint = "sha256:" + hashlib.sha256(weights.read_bytes()).hexdigest()
        sys.argv = ["worker", "embed", "--device", "cpu", "--model", "fixture", "--pretrained", "original",
                    "--cache", str(root), "--folder", str(root), "--database", str(root / "cache.sqlite"),
                    "--weight-identity", identity or fingerprint, "--library-id", "fixture-library"]
        if force: sys.argv.append("--force-reembed")
        # Each invocation gets a fresh interpreter, just like closing/reopening the app.
        result = subprocess.run([sys.executable, __file__, "--worker-fixture", *sys.argv[1:]],
                                text=True, capture_output=True)
        if result.returncode:
            raise RuntimeError(result.stderr)
        events[:] = [json.loads(line[10:]) for line in result.stdout.splitlines() if line.startswith('IVS_EVENT ')]
        encoded = next(json.loads(line[len('MODEL_CALLS '):]) for line in result.stdout.splitlines() if line.startswith('MODEL_CALLS '))
        return fingerprint, len(encoded)
    first, count = run(1)
    assert count == 2  # warm-up plus one image
    assert run(1)[1] == 1  # unchanged weights/image: warm-up only
    assert events[-1]['embedded'] == 0 and events[-1]['skipped'] == 1
    assert run(1, force=True)[1] == 2  # rebuild ignores otherwise valid cache
    second, count = run(2)
    assert count == 2 and first != second
    with sqlite3.connect(root / "cache.sqlite") as db:
        rows = db.execute("SELECT pretrained,embedding FROM library_embeddings ORDER BY pretrained").fetchall()
        assert db.execute("SELECT DISTINCT library_id,path FROM library_embeddings").fetchall() == [("fixture-library", "image.png")]
    assert {key for key, _ in rows} == {first, second}
    assert {struct.unpack("ff", blob)[0] for _, blob in rows} == {1, 2}
    try:
        run(3, identity=second)
        raise AssertionError("Changed weights were accepted")
    except RuntimeError as error:
        assert "weights changed" in str(error)
    (root / "image.png").write_bytes(b"changed image")
    assert run(2)[1] == 2  # only the changed image plus warm-up
    (root / "new.png").write_bytes(b"new image")
    assert run(2)[1] == 2  # only the new image plus warm-up
    assert events[-1]['embedded'] == 1 and events[-1]['skipped'] == 1
    assert run(2)[1] == 1
    assert events[-1]['embedded'] == 0 and events[-1]['skipped'] == 2
print("PASS: fresh worker processes skip unchanged images, embed new/changed images, isolate weights, force explicit rebuilds, and reject identity mismatch")
