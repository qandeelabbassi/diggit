// On-device embedding configuration (EMB-01, D-05, D-07, D-08). Pure data and pure functions: no
// browser.* , no Dexie, no transformers.js import, so it is shared by the extension, the Node eval host
// and the build scripts' tests. scripts/fetch-models.mjs carries the same manifest; the test compares them.

export type ModelKey = 'leaf-ir' | 'bge-small' | 'granite';
export type RerankerKey = 'reranker';
export type DtypeFamily = 'fp16' | 'q8';
export type Backend = 'webgpu' | 'wasm' | 'cpu';
/** What the model graph returns that we pool: a ready sentence vector, or CLS from the hidden states. */
export type Pooling = 'sentence_embedding' | 'cls';

export interface ModelFile {
  path: string;
  size: number;
  /** Full sha256 of the bytes (Hugging Face LFS oid). */
  sha256?: string;
  /** git blob id, for small non-LFS files. */
  gitBlob?: string;
}

export interface ModelConfig {
  id: string;
  /** Pinned repository revision (commit sha). Downloads never follow a branch. */
  revision: string;
  label: string;
  dim: number;
  pooling: Pooling;
  /** Prepended to queries only, never to documents. Empty for models that use none. */
  queryPrefix: string;
  files: readonly ModelFile[];
  /** Size of the q8 model alone, in MB (decimal). */
  q8Mb: number;
  /** Everything shipped: q8 + fp16 + tokenizer/config + ORT asyncify pair (26.9 MB), in MB (decimal). */
  shippedMb: number;
}

const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

const sha = (path: string, size: number, sha256: string): ModelFile => ({ path, size, sha256 });
const blob = (path: string, size: number, gitBlob: string): ModelFile => ({ path, size, gitBlob });

export const MODELS: Record<ModelKey, ModelConfig> = {
  'leaf-ir': {
    id: 'onnx-community/mdbr-leaf-ir-ONNX',
    revision: 'c3b74d66ba58329ddf06bfa8f807c4076702f2e9',
    label: 'LEAF',
    // Measured in 03-02 (STACK.md said 384): the ONNX sentence_embedding output includes the Dense layer, 384 -> 768.
    dim: 768,
    pooling: 'sentence_embedding',
    queryPrefix: BGE_QUERY_PREFIX,
    q8Mb: 23.2,
    shippedMb: 96.4,
    files: [
      sha('onnx/model_quantized.onnx', 220597, '8c08cb4ecc00bad721b117a85738c537ceb9b85b3eedc52d9c6906fddaa55718'),
      sha('onnx/model_quantized.onnx_data', 22954752, 'e77ea96a124230e23e5bac8e26c3ffe5410154973d8635673fa0220b06c13f8b'),
      sha('onnx/model_fp16.onnx', 100962, 'fc5500b7995c736f56b12329d38f8efc376a35532cdf359a07f5e5e3b1c1210a'),
      sha('onnx/model_fp16.onnx_data', 45679104, 'e90acb605423040c7cf94d085a6bd9747af654e44081979a33e9fd3e57e67a9d'),
      blob('tokenizer.json', 533808, 'b3d7c5709c06ce20b82f8f240b3b2c5545f449cb'),
      blob('tokenizer_config.json', 1463, '99b96f0727e44fef7241b392cc75014313205609'),
      blob('config.json', 828, 'cc00596d79d80290c72fdd286c2411a973a03962'),
    ],
  },
  'bge-small': {
    id: 'Xenova/bge-small-en-v1.5',
    revision: 'ea104dacec62c0de699686887e3f920caeb4f3e3',
    label: 'bge-small',
    dim: 384,
    // The Xenova card shows mean pooling; the base model is CLS-pooled (research Pitfall 4).
    pooling: 'cls',
    queryPrefix: BGE_QUERY_PREFIX,
    q8Mb: 34.0,
    shippedMb: 128.4,
    files: [
      sha('onnx/model_quantized.onnx', 34014426, '6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4'),
      sha('onnx/model_fp16.onnx', 66749212, '4d76223b73a3fd708f009a93a830a6ed5e536b07c77d3c812ba7b35a4988d767'),
      blob('tokenizer.json', 711396, '688882a79f44442ddc1f60d70334a7ff5df0fb47'),
      blob('tokenizer_config.json', 366, '37fca74771bc76a8e01178ce3a6055a0995f8093'),
      blob('config.json', 683, '0c4d86248983ce46dfc09a9091b6f56bb0224550'),
    ],
  },
  granite: {
    id: 'onnx-community/granite-embedding-small-english-r2-ONNX',
    revision: '1dc7835ba0cb9c76a3618d0bf0c427c97671b3c8',
    label: 'Granite',
    dim: 384,
    pooling: 'sentence_embedding',
    queryPrefix: '',
    // The q8 model alone is about 52 MB, but the 150 MB budget applies to the shipped total (about 179 MB).
    q8Mb: 52.5,
    shippedMb: 179.1,
    files: [
      sha('onnx/model_quantized.onnx', 598902, 'a3fad524afc3f060216a8ddbb1ac89c9b6498fba8995b5718bde879076a2e9ba'),
      sha('onnx/model_quantized.onnx_data', 51885568, '1f4cf47e4adec7f7ae09db03d071ba8667e07f9a4203142c7efa8d37fe453597'),
      sha('onnx/model_fp16.onnx', 200792, 'ee200de55cb2f94e858aabca54be7697a9c0805a14c858ee26ad0922b05f57d7'),
      sha('onnx/model_fp16.onnx_data', 97402880, '28d16e29cd623f25cc6fa0968700c5bc31036466091a5fa06d1353c1777f050e'),
      blob('tokenizer.json', 2128614, '695dc19b96be8e5b3d7d7d75665ba7ead2f3a17a'),
      blob('tokenizer_config.json', 20839, '0e0ec60fe3d43c52b03038e3bd1f113e96be5b0a'),
      blob('config.json', 1526, '1390978c2ea69f1a36aa9e4fd65787ebd779b641'),
    ],
  },
};

export interface RerankerConfig {
  id: string;
  revision: string;
  label: string;
  files: readonly ModelFile[];
}

export const RERANKER: RerankerConfig = {
  id: 'Xenova/ms-marco-MiniLM-L-6-v2',
  revision: 'a09144355adeed5f58c8ed011d209bf8ee5a1fec',
  label: 'ms-marco MiniLM',
  files: [
    sha('onnx/model_quantized.onnx', 23143499, 'e9d8ebf845c413e981c175bfe49a3bfa9b3dcce2a3ba54875ee5df5a58639fbe'),
    sha('onnx/model_fp16.onnx', 45609313, 'a8b79f5c22bc717c0082cb30424365f59d6689b86cfa0c4b293832acf158c66f'),
    blob('tokenizer.json', 711396, '688882a79f44442ddc1f60d70334a7ff5df0fb47'),
    blob('tokenizer_config.json', 1242, '75305659f7795d4549f0e23688b52fa20a32f925'),
    blob('config.json', 824, 'e94e433dc05771d74530b4a5fdaf8f398da30cab'),
  ],
};

/** The model the package ships: bge-small, the D-06 rule winner, user-approved in 03-EVAL.md `## Decision`. */
export const SHIPPED_MODEL: ModelKey = 'bge-small';

/** Token cap applied to every model so comparisons are fair and per-batch time is bounded. */
export const MAX_TOKENS = 256;
/** Characters kept before tokenizing (items can hold 10,000). */
export const MAX_CHARS = 1500;

export function dtypeFamilyOf(backend: Backend): DtypeFamily {
  return backend === 'webgpu' ? 'fp16' : 'q8';
}

/**
 * The tag stored with every vector: model + text version. WebGPU fp16 and WASM q8 share ONE space (D-08):
 * the user approved this in 03-EVAL.md `## Decision` after bge-small passed parity (93.2% WebGPU, 93.8% WASM
 * top-10 overlap against the Node q8 lists, threshold 90%). Parity was measured at floor 0.30, not 0.55.
 * Bumping the text version or changing the model still starts a new space (stale rows are re-embedded).
 */
export function embedderIdFor(modelKey: ModelKey, textVersion: number): string {
  return `${modelKey}:t${textVersion}`;
}
