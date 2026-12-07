const imageDependencies = ['Pillow>=11.3.0', 'pillow-heif==1.8.1'];
const imageCodecRevision = 1;
const dependencies = ['torch', 'torchvision', 'open_clip_torch', 'timm', 'transformers', 'huggingface-hub', 'sentencepiece', 'protobuf', ...imageDependencies, 'numpy'];
// Microsoft's Windows wheel depends on torch 2.4.1 and torchvision 0.19.1.
// Resolve them together so installing the model libraries cannot upgrade Torch.
const directMLDependencies = ['torch-directml==0.2.5.dev240914', 'open_clip_torch==3.3.0',
  'timm==1.0.22', 'transformers==4.52.4', 'sentencepiece', 'protobuf', ...imageDependencies, 'numpy<2'];
const models = [
  { id: 'mobileclip2-s0', name: 'MobileCLIP 2 S0', model: 'MobileCLIP2-S0', pretrained: 'dfndr2b', dimension: 512, description: 'Smallest option. A starting point for quick indexing.' },
  { id: 'siglip2-so400m', name: 'SigLIP 2 SO400M', model: 'ViT-SO400M-16-SigLIP2-384', pretrained: 'webli', dimension: 1152, description: 'Multilingual model with higher-resolution image input.' },
  { id: 'mobileclip2-l14', name: 'MobileCLIP 2 L14', model: 'MobileCLIP2-L-14', pretrained: 'dfndr2b', dimension: 768, description: 'Larger MobileCLIP model. Requires more memory than S0.' },
  { id: 'siglip2-giant', name: 'SigLIP 2 Giant', model: 'ViT-gopt-16-SigLIP2-384', pretrained: 'webli', dimension: 1536, description: 'Largest option. Substantial download and memory requirements.' }
];
// Planning estimates for the current FP32, batch-one worker, including runtime
// overhead. Not measured benchmarks or minimum total machine-memory requirements.
// MobileCLIP architecture comparisons: https://github.com/apple-aiml-research/ml-mobileclip
// SigLIP model cards: https://huggingface.co/timm/ViT-SO400M-16-SigLIP2-384
// and https://huggingface.co/timm/ViT-gopt-16-SigLIP2-384
const guidance = {
  'mobileclip2-s0': { language: 'English-focused', quality: 'General matching; compact model', speed: 'Fastest expected', memory: '~1–2 GB', memoryGB: [1, 2], description: 'Prioritizes indexing speed and a small memory footprint.' },
  'siglip2-so400m': { language: 'Multilingual', quality: 'Multilingual, detailed matching', speed: 'Slower expected', memory: '~5–8 GB', memoryGB: [5, 8], description: 'Higher-resolution input for multilingual image/text matching.' },
  'mobileclip2-l14': { language: 'English-focused', quality: 'Higher accuracy than S0', speed: 'Moderate expected', memory: '~3–5 GB', memoryGB: [3, 5], description: 'Trades speed and memory for stronger matching than S0.' },
  'siglip2-giant': { language: 'Multilingual', quality: 'Large multilingual model', speed: 'Slowest expected', memory: '~10–16 GB', memoryGB: [10, 16], description: 'Prioritizes model capacity over speed and memory efficiency.' }
};
// Coarse relative guidance within this catalogue, not measured app throughput or
// retrieval accuracy. Equal bands deliberately avoid implying precise rankings.
// Accuracy is informed by the published zero-shot evaluations/model cards; speed
// is an estimate from model architecture/input size and the guidance above.
const ratings = {
  'mobileclip2-s0': {speed:4, accuracy:2},
  'siglip2-so400m': {speed:2, accuracy:4},
  'mobileclip2-l14': {speed:3, accuracy:3},
  'siglip2-giant': {speed:1, accuracy:5},
};
for (const model of models) Object.assign(model, guidance[model.id], {ratings:ratings[model.id]});
models.sort((a, b) => b.ratings.speed - a.ratings.speed);
function backends(platform, arch, hardware) {
  const mac = platform === 'darwin' && arch === 'arm64';
  const cuda = ['linux', 'win32'].includes(platform) && arch === 'x64' && (!hardware || (hardware.cudaAvailable ?? hardware.vendor === 'nvidia'));
  const cpu = mac || (platform === 'linux' && ['x64', 'arm64'].includes(arch)) || (platform === 'win32' && arch === 'x64');
  return [
    { id: 'pytorch-mps', name: 'PyTorch · Apple Metal', device: 'mps', vendor: 'apple', available: mac, reason: mac ? '' : 'Requires an Apple silicon Mac.' },
    { id: 'pytorch-cpu', name: 'PyTorch · CPU', device: 'cpu', vendor: 'cpu', available: cpu, reason: cpu ? '' : 'A compatible Python/PyTorch wheel configuration is not configured for this OS and architecture yet.' },
    { id: 'pytorch-cuda', name: 'PyTorch · NVIDIA CUDA', device: 'cuda', vendor: 'nvidia', available: cuda, reason: cuda ? '' : 'Requires an NVIDIA GPU on 64-bit Windows or Linux.' },
    ...(platform === 'win32' && arch === 'x64'
      ? ['amd', 'intel'].map(vendor => {
          const available = !hardware || Boolean(hardware.directMLAdapters?.[vendor]);
          const label = vendor === 'amd' ? 'AMD' : 'Intel';
          return { id: 'pytorch-dml-' + vendor, name: 'PyTorch · DirectML · ' + label,
            device: 'dml-' + vendor, vendor, available, label: label + ' GPU · DirectML',
            dependencies: directMLDependencies,
            reason: available ? '' : 'Requires a compatible Windows GPU and DirectX 12 driver.' };
        })
      : [{ id: 'pytorch-amd', name: 'PyTorch · AMD', device: 'rocm', vendor: 'amd', available: false, reason: 'AMD runtime installation is not configured yet. Use CPU where available.' }])
  ];
}
function detectedVendor(displays, platform, arch) {
  const names = displays.map(d => `${d.sppci_model || ''} ${d.spdisplays_vendor || ''}`).join(' ').toLowerCase();
  if (names.includes('apple') || (platform === 'darwin' && arch === 'arm64')) return 'apple';
  if (names.includes('nvidia')) return 'nvidia';
  if (names.includes('amd') || names.includes('ati')) return 'amd';
  return 'cpu';
}
function runtimeInstall(backend, platform = process.platform) {
  if (platform === 'win32' && backend.device.startsWith('dml-')) return [directMLDependencies];
  if (backend.device === 'cuda' || (backend.device === 'cpu' && ['linux', 'win32'].includes(platform))) return [
    ['torch==2.14.1', 'torchvision==0.29.1', '--index-url', backend.device === 'cuda' ? 'https://download.pytorch.org/whl/cu130' : 'https://download.pytorch.org/whl/cpu'],
    dependencies.filter(name => !['torch', 'torchvision'].includes(name)),
  ];
  return [dependencies];
}
module.exports = { runtimeInstall, dependencies, imageDependencies, imageCodecRevision, models, backends, detectedVendor };
