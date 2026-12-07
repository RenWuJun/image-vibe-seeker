"""Managed desktop worker. JSON progress on stdout; diagnostics on stderr."""
import hashlib
import argparse
import json
import os
import re
from pathlib import Path
import sqlite3
import sys
# This module also runs from a signed application bundle. Imports must not
# create __pycache__ files beside its unpacked source, even when run manually.
sys.dont_write_bytecode = True
from image_formats import EXTENSIONS, open_image


def event(**values):
    print('IVS_EVENT ' + json.dumps(values), flush=True)


def directml_adapter(dml, vendor):
    # DirectML's default adapter can belong to another vendor on hybrid PCs.
    pattern = r'\b(?:AMD|ATI|Radeon|Advanced Micro Devices)\b' if vendor == 'amd' else r'\bIntel\b'
    for index in range(dml.device_count()):
        name = dml.device_name(index)
        if re.search(pattern, name, re.IGNORECASE):
            return dml.device(index), name
    raise RuntimeError(f'No {vendor.upper()} DirectML adapter is available. Check the Windows graphics driver.')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['verify', 'prepare', 'embed', 'query'])
    parser.add_argument('--device', required=True, choices=['cpu', 'mps', 'cuda', 'dml-amd', 'dml-intel'])
    parser.add_argument('--model')
    parser.add_argument('--pretrained')
    parser.add_argument('--cache')
    parser.add_argument('--weight-identity')
    parser.add_argument('--folder')
    parser.add_argument('--library-id')
    parser.add_argument('--force-reembed', action='store_true')
    parser.add_argument('--database')
    parser.add_argument('--text')
    parser.add_argument('--image')
    parser.add_argument('--batch-size', type=int, default=1)
    args = parser.parse_args()
    if args.cache:
        os.environ['HF_HOME'] = args.cache
    import torch
    inference_context = torch.inference_mode
    details = {}
    if args.device.startswith('dml-'):
        import torch_directml
        args.device, details['gpu'] = directml_adapter(torch_directml, args.device[4:])
        # DirectML batch normalization needs tensor version counters.
        inference_context = torch.no_grad
        # Use the math implementation for DirectML's FP32 attention operations.
        torch.backends.cuda.enable_flash_sdp(False)
        torch.backends.cuda.enable_mem_efficient_sdp(False)
        torch.backends.cuda.enable_math_sdp(True)
        torch.backends.mha.set_fastpath_enabled(False)
    if args.device == 'mps' and not torch.backends.mps.is_available():
        raise RuntimeError('Apple Metal is unavailable in this runtime. Select CPU and retry.')
    if args.device == 'cuda' and not torch.cuda.is_available():
        raise RuntimeError('NVIDIA CUDA is unavailable. Check the NVIDIA driver or select CPU.')
    if args.action == 'verify':
        value = torch.ones((32, 32), device=args.device)
        result = value @ value
        if result.cpu()[0, 0].item() != 32:
            raise RuntimeError('Device verification returned an incorrect result.')
        if args.device == 'cuda':
            # Actually launch a CUDA kernel: detection alone does not prove architecture support.
            value = torch.ones((32, 32), device='cuda')
            result = value @ value
            torch.cuda.synchronize()
            if result[0, 0].item() != 32:
                raise RuntimeError('CUDA verification returned an incorrect result.')
            details = dict(cuda=torch.version.cuda, gpu=torch.cuda.get_device_name(0),
                           capability=list(torch.cuda.get_device_capability(0)))
            uuid = getattr(torch.cuda.get_device_properties(0), 'uuid', None)
            if uuid is not None:
                details['uuid'] = str(uuid)
        event(version=torch.__version__, **details)
        return
    import open_clip
    from PIL import Image
    weights = next((str(Path(args.cache) / name) for name in ("portable.safetensors", "portable.bin") if args.cache and (Path(args.cache) / name).is_file()), args.pretrained)
    if weights != args.pretrained:
        with open(weights, 'rb') as source:
            actual_identity = 'sha256:' + hashlib.file_digest(source, 'sha256').hexdigest()
    else:
        actual_identity = f'catalog-v1:{args.model}:{args.pretrained}'
    if actual_identity != args.weight_identity:
        raise RuntimeError('Model weights changed. Retry the operation.')
    model, _, preprocess = open_clip.create_model_and_transforms(
        args.model, pretrained=weights, cache_dir=args.cache)
    model = model.to(args.device).eval()
    # Verify a real image forward pass before marking a model as ready.
    with inference_context():
        model.encode_image(preprocess(Image.new('RGB', (224, 224))).unsqueeze(0).to(args.device))
    if args.action == 'prepare':
        event(phase='model', message='Model ready')
        return
    if args.action == 'query':
        with inference_context():
            if args.image:
                with open_image(args.image) as image:
                    tensor = preprocess(image.convert('RGB')).unsqueeze(0).to(args.device)
                embedding = model.encode_image(tensor)
            else:
                tokenizer = open_clip.get_tokenizer(args.model)
                embedding = model.encode_text(tokenizer([args.text]).to(args.device))
            embedding /= embedding.norm(dim=-1, keepdim=True)
        event(vector=embedding.float().cpu().numpy()[0].tolist())
        return
    if not args.library_id:
        raise RuntimeError('A library identity is required for embedding.')
    root = Path(args.folder).resolve()
    if not root.is_dir():
        raise RuntimeError('The image folder is no longer available.')
    files = []
    errors = []
    for folder, dirs, names in os.walk(root, followlinks=False, onerror=lambda error: errors.append(str(error))):
        dirs[:] = [d for d in dirs if not d.startswith('.') and not (Path(folder) / d).is_symlink()]
        for name in names:
            file = Path(folder) / name
            if not name.startswith('.') and not file.is_symlink() and file.suffix.lower() in EXTENSIONS:
                files.append(file)
    connection = sqlite3.connect(args.database)
    connection.execute('''CREATE TABLE IF NOT EXISTS library_embeddings (
        library_id TEXT, path TEXT, model TEXT, pretrained TEXT, modified_ns INTEGER,
        size INTEGER, dimension INTEGER, embedding BLOB,
        PRIMARY KEY (library_id, path, model, pretrained))''')
    if args.force_reembed:
        connection.execute('DELETE FROM library_embeddings WHERE library_id=? AND model=? AND pretrained=?',
                           (args.library_id, args.model, args.weight_identity))
        connection.commit()
    failures = len(errors)
    embedded = skipped = 0
    def report(completed, finished=False):
        message = f'{completed} of {len(files)} images checked; {embedded} embedded, {skipped} unchanged, {failures} failed'
        event(phase='embedding', completed=completed, total=len(files), embedded=embedded,
              skipped=skipped, failed=failures, finished=finished, message=message,
              messageKey='{completed} of {total} images checked; {embedded} embedded, {skipped} unchanged, {failed} failed',
              messageArgs=dict(completed=completed, total=len(files), embedded=embedded, skipped=skipped, failed=failures))
    batch_size = max(1, min(100, args.batch_size))
    try:
        for start in range(0, len(files), batch_size):
            tensors, pending = [], []
            for file in files[start:start + batch_size]:
                try:
                    portable = file.relative_to(root).as_posix()
                    if '\\' in portable or any(part in {'', '.', '..'} for part in portable.split('/')) or (len(portable) > 1 and portable[0].isascii() and portable[0].isalpha() and portable[1] == ':'):
                        raise RuntimeError('This filename cannot be stored as a portable library path.')
                    stat = file.stat()
                    row = connection.execute('SELECT modified_ns, size FROM library_embeddings WHERE library_id=? AND path=? AND model=? AND pretrained=?',
                                             (args.library_id, portable, args.model, args.weight_identity)).fetchone()
                    if row == (stat.st_mtime_ns, stat.st_size):
                        skipped += 1
                        continue
                    with open_image(file) as image:
                        tensors.append(preprocess(image.convert('RGB')))
                    pending.append((portable, stat))
                except Exception as error:
                    failures += 1
                    print(f'{file.name}: {error}', file=sys.stderr, flush=True)
            if tensors:
                try:
                    with inference_context():
                        embedding = model.encode_image(torch.stack(tensors).to(args.device))
                        embedding /= embedding.norm(dim=-1, keepdim=True)
                        vectors = embedding.float().cpu().numpy()
                    for (portable, stat), vector in zip(pending, vectors):
                        connection.execute('INSERT OR REPLACE INTO library_embeddings VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                                           (args.library_id, portable, args.model, args.weight_identity, stat.st_mtime_ns, stat.st_size, len(vector), vector.tobytes()))
                    connection.commit()
                    embedded += len(pending)
                except Exception as error:
                    connection.rollback()
                    failures += len(pending)
                    print(f'Batch failed; reduce batch size if memory is exhausted: {error}', file=sys.stderr, flush=True)
            completed = min(start + batch_size, len(files))
            report(completed)
    finally:
        connection.close()
    report(len(files), finished=True)
    if failures:
        raise RuntimeError(f'Embedding finished with {failures} unreadable or failed entries. Successful embeddings were saved; retry to process remaining images.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr, flush=True)
        sys.exit(1)
