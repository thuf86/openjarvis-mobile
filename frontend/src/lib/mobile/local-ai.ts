import { CapacitorHttp, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { ModelInfo, SSEEvent } from '../../types';
import { getLanguage, tx } from '../i18n';
import { isMobileApp } from './platform';

// ── Native plugin (android/app/.../llm/LocalAiPlugin.java) ─────────────

export interface DeviceInfo {
  model: string;
  totalRam: number;
  availableRam: number;
  freeStorage: number;
  supported: boolean;
}

export interface LocalModel {
  name: string;
  size: number;
}

export interface ModelDownload {
  name: string;
  state: 'queued' | 'downloading' | 'paused' | 'waiting-wifi' | 'failed';
  received: number;
  total: number;
  errorCode: number;
}

interface GenerationResult {
  promptTokens: number;
  completionTokens: number;
  promptMs: number;
  generationMs: number;
  finishReason: 'stop' | 'length' | 'cancelled';
}

export interface LocalAiPlugin {
  deviceInfo(): Promise<DeviceInfo>;
  listModels(): Promise<{ models: LocalModel[]; downloads: ModelDownload[] }>;
  startDownload(options: { url: string; name: string; wifiOnly: boolean }): Promise<void>;
  cancelDownload(options: { name: string }): Promise<void>;
  deleteModel(options: { name: string }): Promise<void>;
  importModel(): Promise<LocalModel>;
  loadModel(options: { name: string; contextSize: number }): Promise<void>;
  unloadModel(): Promise<void>;
  generate(options: {
    requestId: string;
    name: string;
    contextSize: number;
    messages: Array<{ role: string; content: string }>;
    temperature: number;
    maxTokens: number;
  }): Promise<GenerationResult>;
  cancelGeneration(options: { requestId: string }): Promise<void>;
  addListener(event: 'token', listener: (e: { requestId: string; text: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'loadProgress', listener: (e: { percent: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'importProgress', listener: (e: { received: number; total: number }) => void): Promise<PluginListenerHandle>;
}

export const LocalAi = registerPlugin<LocalAiPlugin>('LocalAi');

export function localAiError(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  const known: Record<string, string> = {
    model_load_failed: tx('This file could not be opened. The model may be too new or damaged.'),
    context_alloc_failed: tx('Not enough memory for this model. Choose a smaller one or reduce the context.'),
    prompt_too_long: tx('The message is too long for this model. Shorten it or increase the context.'),
    decode_failed: tx('The model stopped unexpectedly. Try again.'),
    model_missing: tx('This model is no longer on the phone.'),
    unsupported_cpu: tx('This phone is not compatible: it needs a 64-bit processor.'),
    storage_unavailable: tx('The phone storage is not available.'),
    already_installed: tx('There is already a model with this name.'),
    not_gguf: tx('This file is not a GGUF model.'),
    unreadable_file: tx('This file could not be read.'),
    https_required: tx('Only https:// addresses can be downloaded.'),
    invalid_name: tx('This file name is not valid.'),
  };
  return known[code] ?? code;
}

// ── Model ids ──────────────────────────────────────────────────────────

const PREFIX = 'device/';

export const isDeviceModel = (id: string): boolean => id.startsWith(PREFIX);
export const deviceModelId = (file: string): string => `${PREFIX}${file}`;
const deviceModelFile = (id: string): string => id.slice(PREFIX.length);

/** "device/Qwen3.5-2B-Q4_K_M.gguf" → "Qwen3.5-2B-Q4_K_M"; other ids unchanged. */
export const modelLabel = (id: string): string =>
  isDeviceModel(id) ? deviceModelFile(id).replace(/\.gguf$/i, '') : id;

export async function listDeviceModels(): Promise<ModelInfo[]> {
  if (!isMobileApp()) return [];
  try {
    const { models } = await LocalAi.listModels();
    return models.map((m) => ({
      id: deviceModelId(m.name), object: 'model', created: 0, owned_by: 'device',
    }));
  } catch {
    return [];
  }
}

// ── Does it fit? ───────────────────────────────────────────────────────

export type Fit = 'good' | 'tight' | 'no';

const GB = 1e9;

/** Memory a model needs: its weights plus context and working buffers. */
export const requiredRam = (fileSize: number): number => fileSize * 1.1 + 0.4 * GB;

/**
 * Compared with total rather than free memory: Android frees background apps on
 * demand, but keeps a few gigabytes for itself.
 */
export function modelFit(fileSize: number, totalRam: number): Fit {
  const share = requiredRam(fileSize) / totalRam;
  if (share <= 0.5) return 'good';
  return share <= 0.7 ? 'tight' : 'no';
}

export const formatSize = (bytes: number): string => {
  const [value, unit] = bytes >= GB ? [bytes / GB, 'GB'] : [bytes / 1e6, 'MB'];
  return `${value.toLocaleString(getLanguage(), { maximumFractionDigits: unit === 'GB' ? 1 : 0 })} ${unit}`;
};

// ── Catalogue ──────────────────────────────────────────────────────────

export interface CatalogueModel {
  title: string;
  description: string;
  repo: string;
  file: string;
  size: number;
}

export const CATALOGUE: CatalogueModel[] = [
  {
    title: 'Qwen 3.5 0.8B', description: tx('Lightest: quick answers on simple phones'),
    repo: 'unsloth/Qwen3.5-0.8B-GGUF', file: 'Qwen3.5-0.8B-Q4_K_M.gguf', size: 0.53e9,
  },
  {
    title: 'Qwen 3.5 2B', description: tx('Balance between speed and quality'),
    repo: 'unsloth/Qwen3.5-2B-GGUF', file: 'Qwen3.5-2B-Q4_K_M.gguf', size: 1.28e9,
  },
  {
    title: 'Qwen 3.5 4B', description: tx('Better answers, slower'),
    repo: 'unsloth/Qwen3.5-4B-GGUF', file: 'Qwen3.5-4B-Q4_K_M.gguf', size: 2.74e9,
  },
  {
    title: 'Gemma 4 E2B', description: tx('From Google, good at everyday text'),
    repo: 'unsloth/gemma-4-E2B-it-GGUF', file: 'gemma-4-E2B-it-Q4_K_M.gguf', size: 3.11e9,
  },
];

export const downloadUrl = (repo: string, file: string): string =>
  `https://huggingface.co/${repo}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`;

export interface HubRepo {
  id: string;
  downloads: number;
}

export interface HubFile {
  path: string;
  size: number;
}

async function hub<T>(path: string): Promise<T> {
  // Native request: works regardless of the site's CORS policy.
  const res = await CapacitorHttp.get({
    url: `https://huggingface.co/api/${path}`, connectTimeout: 15000, readTimeout: 20000,
  });
  if (res.status !== 200) throw new Error(tx('Hugging Face did not answer ({0}). Try again.', res.status));
  return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
}

export async function searchHub(query: string): Promise<HubRepo[]> {
  const list = await hub<Array<{ id: string; downloads?: number; gated?: unknown }>>(
    `models?search=${encodeURIComponent(query)}&filter=gguf&sort=downloads&direction=-1&limit=25`,
  );
  // Gated repositories need a login the app does not have.
  return list.filter((m) => !m.gated).map((m) => ({ id: m.id, downloads: m.downloads ?? 0 }));
}

/** Single-file chat models of a repository, smallest first. */
export function usableFiles(entries: Array<{ type?: string; path: string; size?: number }>): HubFile[] {
  return entries
    .filter((e) => e.type !== 'directory' && /\.gguf$/i.test(e.path)
      // Image projectors, calibration data and multi-part files do not chat alone.
      && !/mmproj|imatrix|-\d{5}-of-\d{5}/i.test(e.path))
    .map((e) => ({ path: e.path, size: e.size ?? 0 }))
    .sort((a, b) => a.size - b.size);
}

export async function listHubFiles(repo: string): Promise<HubFile[]> {
  return usableFiles(await hub(`models/${repo}/tree/main?recursive=true`));
}

/** Local file name for a repository path; the native side validates it again. */
export const localFileName = (path: string): string =>
  (path.split('/').pop() ?? path).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z0-9]+/, '');

// ── Chat ───────────────────────────────────────────────────────────────

const PREFS_KEY = 'openjarvis-device-ai';

export interface DeviceAiPrefs {
  systemPrompt: string;
  contextSize: number;
  wifiOnly: boolean;
}

export const defaultSystemPrompt = (): string => getLanguage() === 'pt-BR'
  ? 'Você é o Jarvis, um assistente pessoal. Responda em português do Brasil, de forma clara e direta. Se não souber algo, diga que não sabe.'
  : 'You are Jarvis, a personal assistant. Answer clearly and directly. If you do not know something, say so.';

export function loadPrefs(): DeviceAiPrefs {
  const defaults = { systemPrompt: defaultSystemPrompt(), contextSize: 4096, wifiOnly: true };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return defaults;
  }
}

export function savePrefs(prefs: DeviceAiPrefs): void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

const chunk = (delta: object, extra: object = {}): SSEEvent => ({
  data: JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }], ...extra }),
});

let nextRequest = 0;

/**
 * Same event stream as the server's /v1/chat/completions, so the chat screen
 * does not need to know where the model runs.
 */
export async function* streamDeviceChat(
  request: {
    model: string;
    messages: Array<{ role: string; content: string }>;
    temperature?: number;
    max_tokens?: number;
  },
  signal?: AbortSignal,
  plugin: LocalAiPlugin = LocalAi,
): AsyncGenerator<SSEEvent> {
  const aborted = () => new DOMException('Aborted', 'AbortError');
  if (signal?.aborted) throw aborted();

  const requestId = `${Date.now()}-${++nextRequest}`;
  const queue: string[] = [];
  let wake: () => void = () => {};
  let outcome: { result?: GenerationResult; error?: unknown } | null = null;

  const listener = await plugin.addListener('token', (e) => {
    if (e.requestId !== requestId) return;
    queue.push(e.text);
    wake();
  });
  const onAbort = () => {
    void plugin.cancelGeneration({ requestId });
    wake();
  };
  signal?.addEventListener('abort', onAbort);

  const prefs = loadPrefs();
  const system = prefs.systemPrompt.trim();
  plugin.generate({
    requestId,
    name: deviceModelFile(request.model),
    contextSize: prefs.contextSize,
    messages: system ? [{ role: 'system', content: system }, ...request.messages] : request.messages,
    temperature: request.temperature ?? 0.7,
    maxTokens: request.max_tokens ?? 1024,
  }).then((result) => { outcome = { result }; }, (error) => { outcome = { error }; }).finally(() => wake());

  try {
    yield { event: 'inference_start', data: '{}' };
    while (true) {
      if (signal?.aborted) throw aborted();
      if (queue.length > 0) {
        yield chunk({ content: queue.splice(0).join('') });
        continue;
      }
      const done = outcome as { result?: GenerationResult; error?: unknown } | null;
      if (done) {
        if (!done.result) throw new Error(localAiError(done.error));
        const r = done.result;
        yield {
          data: JSON.stringify({
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: r.promptTokens,
              completion_tokens: r.completionTokens,
              total_tokens: r.promptTokens + r.completionTokens,
            },
            telemetry: { engine: tx('phone') },
          }),
        };
        return;
      }
      await new Promise<void>((resolve) => { wake = resolve; });
      wake = () => {};
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    // Leaving early for any other reason must not keep the CPU busy.
    if (!outcome) void plugin.cancelGeneration({ requestId });
    await listener.remove();
  }
}
