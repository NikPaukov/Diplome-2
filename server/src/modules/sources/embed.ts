import { fileURLToPath } from 'node:url';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';

/**
 * Multilingual E5 small: 384 dimensions, ~100 languages incl. Ukrainian and English, trained for query → passage
 * retrieval; int8-quantised ONNX run on CPU by onnxruntime-node. Downloaded on first use into server/.data/models.
 */
export const EMBEDDING_MODEL = 'Xenova/multilingual-e5-small';
const CACHE_DIR = fileURLToPath(new URL('../../../.data/models', import.meta.url));

let extractor: Promise<FeatureExtractionPipeline> | undefined;

function load() {
  extractor ??= import('@huggingface/transformers')
    .then(({ env, pipeline }) => {
      env.cacheDir = CACHE_DIR;
      return pipeline('feature-extraction', EMBEDDING_MODEL, { dtype: 'q8', device: 'cpu' });
    })
    .catch((err) => {
      extractor = undefined; // a failed download is retried next time
      throw err;
    });
  return extractor;
}

/** Unit-length vectors; E5 expects "query: " / "passage: " prefixes. */
async function embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]> {
  const run = await load();
  const output = await run(texts.map((t) => `${kind}: ${t}`), { pooling: 'mean', normalize: true });
  return output.tolist() as number[][];
}

/** Replaced by a deterministic fake in tests, which never download the model. */
export const embedder = { embed };
