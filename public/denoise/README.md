Noise reduction for the mic (RNNoise, in an AudioWorklet). Vendored so the Office loads it from itself, never from a CDN.

- Source: @sapphi-red/web-noise-suppressor 0.4.2 (MIT, see LICENSE): dist/rnnoise/workletProcessor.js (here rnnoise-worklet.js), dist/rnnoise.wasm, dist/rnnoise_simd.wasm. RNNoise itself is BSD-3-Clause (Xiph.Org / Jean-Marc Valin), see LICENSE-rnnoise.
- 48 kHz mono only. The page picks the SIMD build when the browser supports it.
- To update: npm pack @sapphi-red/web-noise-suppressor, copy the three files, delete the sourceMappingURL line.
