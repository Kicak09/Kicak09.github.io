// Whisper w osobnym wątku: strona i przycisk Zatrzymaj reagują w trakcie rozpoznawania,
// a zatrzymanie kończy pracę od razu (wątek jest zamykany).
const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
let mod = null; const cache = new Map();

function threads() {
  if (!self.crossOriginIsolated) return 1;
  return Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)));
}

async function build(modelId, device, f16, post) {
  if (!mod) {
    mod = await import(TRANSFORMERS_CDN);
    mod.env.allowLocalModels = false;
    mod.env.backends.onnx.wasm.numThreads = threads();
  }
  const big = /large/.test(modelId);
  const extra = big ? { device, dtype: f16 ? { encoder_model: 'q4f16', decoder_model_merged: 'q4f16' } : { encoder_model: 'q4', decoder_model_merged: 'q4' } } : {};
  const t = await mod.pipeline('automatic-speech-recognition', modelId, {
    ...extra,
    progress_callback: (info) => {
      if (info?.status === 'progress' && Number.isFinite(info.progress)) post({ type: 'dl', progress: info.progress });
      else if (info?.status === 'ready') post({ type: 'ready' });
    },
  });
  t.__device = device; cache.set(modelId, t);
  return t;
}

self.onmessage = async (ev) => {
  const { modelId, pcm, opts } = ev.data;
  const post = (m) => self.postMessage(m);
  try {
    let tr = cache.get(modelId);
    if (!tr) {
      post({ type: 'loading' });
      let device = 'wasm'; let f16 = false;
      if (/large/.test(modelId) && self.navigator?.gpu) {
        try { const ad = await navigator.gpu.requestAdapter(); if (ad) { device = 'webgpu'; f16 = !!ad.features?.has?.('shader-f16'); } } catch { /* procesor */ }
      }
      try { tr = await build(modelId, device, f16, post); } catch (e) {
        if (device !== 'webgpu' || !mod) throw e;
        tr = await build(modelId, 'wasm', false, post);
      }
    }
    post({ type: 'run' });
    let out;
    try { out = await tr(pcm, opts); } catch (e) {
      if (tr.__device !== 'webgpu') throw e;
      post({ type: 'gpu-fail' });
      cache.delete(modelId);
      tr = await build(modelId, 'wasm', false, post);
      out = await tr(pcm, opts);
    }
    post({ type: 'done', out: { text: out?.text, chunks: out?.chunks } });
  } catch (e) {
    post({ type: 'error', message: String(e?.message || e), net: !mod });
  }
};
