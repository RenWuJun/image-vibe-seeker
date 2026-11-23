# Model selection indicators

The model menu shows Speed and Accuracy bars at the right edge of each option, aligned with the model name in the same row. A short language label sits below the name; a small Downloaded / Not downloaded label sits at the lower right in first-time Setup and Add library. The selected-model summary repeats the language and indicators. Embedding models uses the same catalogue, language labels and indicator renderer, with separate download status and management actions. The five levels use 4, 8, 12, 16 and 20 CSS-pixel heights, with red, orange, gold, yellow-green and green fills. Heights are fixed within the app's normal UI scaling. Color is intentional semantic information and does not follow the user-selected control accent. Labels, localized hover explanations and accessible level text accompany the bars. Memory estimates remain in the batch-size-dependent resource section, not in this menu or summary.

These are coarse relative estimates within the current catalogue. A level is neither an accuracy percentage nor a measured throughput multiplier. Level 1 means the lower end of this catalogue, not an unusable model. Equal bands avoid implying precise differences. The setup note and tooltip explain that hardware, batch size, images, language and search task affect actual results.

| Model | Speed | Accuracy |
| --- | --- | --- |
| MobileCLIP 2 S0 | 4 | 2 |
| MobileCLIP 2 L14 | 3 | 3 |
| SigLIP 2 SO400M | 2 | 4 |
| SigLIP 2 Giant | 1 | 5 |

MobileCLIP 2 S0 uses speed 4 and accuracy 2 at the user’s request. DFN ViT-L14 is removed from the selectable catalogue; no downloaded files or library data are removed or migrated.

The bands are product guidance inferred from published evaluations and architecture, not official ratings from the model authors. Published zero-shot ImageNet results provide a rough classification-quality reference; they do not measure this application's image similarity or subjective vibe search:

- Apple's [MobileCLIP evaluation table](https://github.com/apple-aiml-research/ml-mobileclip/blob/main/README.md) reports 71.5 for MobileCLIP2-S0 and 81.9 for MobileCLIP2-L/14. Its mobile latency measurements inform the broad speed tradeoff, but do not benchmark this app's PyTorch worker on desktop hardware.
- Google's [SigLIP 2 checkpoint table](https://github.com/google-research/big_vision/blob/main/big_vision/configs/proj/image_text/README_siglip2.md) reports ImageNet scores of 84.1 for So400m/16 at 384 pixels and 85.0 for g-opt/16 at 384 pixels. Their larger models/higher input resolution inform lower expected-speed bands. Those speed bands are estimates rather than measured cross-family comparisons.

`src/catalog.cjs` owns the ratings and sorts the shared catalogue by descending speed, so Setup, Maintenance and model management share the fastest-first order. `createModelRatings` in `src/select.js` renders them for both the custom selector and setup summary. Existing memory guidance, inference configuration and model selection values are unchanged. New models need reviewed ratings; invalid/missing levels are omitted rather than displayed as invented values.

Validation uses the eight-language Electron walkthrough to check labels, accessible values, relative bar heights, selected-model indicators, absence of duplicate memory text and menu overflow. No new inference benchmark was performed.

## Language labels

Both SigLIP 2 SO400M and SigLIP 2 Giant are labelled **Multilingual**. Google's [official SigLIP 2 documentation](https://google-research.github.io/big_vision/big_vision/configs/proj/image_text/README_siglip2.html) describes the family as multilingual and lists both the So400m/16 and g-opt/16 checkpoints. The label applies to text/image matching; quality still varies by language.

MobileCLIP 2 S0 and L14 are labelled **English-focused**, a conservative product interpretation rather than an official exhaustive language guarantee. Apple's [S0 model card](https://huggingface.co/apple/MobileCLIP2-S0), [L14 model card](https://huggingface.co/apple/MobileCLIP2-L-14), and [MobileCLIP 2 paper](https://arxiv.org/html/2508.20691v1) describe the checkpoints, DFN-based training and evaluation but do not establish multilingual text retrieval support. The paper discusses limitations from English-filtered training data. “English only” would imply a hard exclusion that these sources do not demonstrate. No app-specific multilingual benchmark was performed.
