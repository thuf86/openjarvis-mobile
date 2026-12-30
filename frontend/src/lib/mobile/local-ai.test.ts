import { describe, expect, it, vi } from 'vitest';
import {
  CATALOGUE, isDeviceModel, localFileName, modelFit, modelLabel, streamDeviceChat, usableFiles,
  type LocalAiPlugin,
} from './local-ai';
import { splitForSpeech } from './voice';

type TokenListener = (e: { requestId: string; text: string }) => void;

function fakePlugin(run: (emit: (text: string, id?: string) => void, id: string) => Promise<unknown>) {
  let listener: TokenListener = () => {};
  const remove = vi.fn(async () => {});
  const plugin = {
    addListener: vi.fn(async (_: string, l: TokenListener) => { listener = l; return { remove }; }),
    cancelGeneration: vi.fn(async () => {}),
    generate: vi.fn((o: { requestId: string }) => run((text, id = o.requestId) => listener({ requestId: id, text }), o.requestId)),
  };
  return { plugin: plugin as unknown as LocalAiPlugin, mocks: plugin, remove };
}

const request = { model: 'device/m.gguf', messages: [{ role: 'user', content: 'oi' }] };
const totals = { promptTokens: 5, completionTokens: 2, promptMs: 1, generationMs: 1, finishReason: 'stop' };
const tick = () => new Promise((r) => setTimeout(r, 1));

describe('chat with a model on the phone', () => {
  it('streams like the server and closes with the usage', async () => {
    const { plugin, mocks, remove } = fakePlugin(async (emit) => {
      emit('Ol'); emit('á'); emit('intruso', 'other'); await tick(); emit('!');
      return totals;
    });
    let text = '';
    let last: any;
    for await (const event of streamDeviceChat(request, undefined, plugin)) {
      last = JSON.parse(event.data);
      text += last.choices?.[0]?.delta?.content ?? '';
    }
    expect(text).toBe('Olá!');
    expect(last.usage).toEqual({ prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 });
    expect(last.choices[0].finish_reason).toBe('stop');
    expect(remove).toHaveBeenCalledOnce();
    expect(mocks.cancelGeneration).not.toHaveBeenCalled();
    const sent = mocks.generate.mock.calls[0][0] as any;
    expect(sent.name).toBe('m.gguf');
    expect(sent.messages[0].role).toBe('system');
  });

  it('stops the engine when the user stops', async () => {
    const { plugin, mocks, remove } = fakePlugin((emit) => { emit('a'); return new Promise(() => {}); });
    const controller = new AbortController();
    const read = async () => {
      for await (const event of streamDeviceChat(request, controller.signal, plugin)) {
        if (event.data.includes('"a"')) setTimeout(() => controller.abort(), 1);
      }
    };
    await expect(read()).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.cancelGeneration).toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
  });

  it('explains native errors', async () => {
    const { plugin } = fakePlugin(async () => { throw new Error('context_alloc_failed'); });
    await expect((async () => { for await (const _ of streamDeviceChat(request, undefined, plugin)); })())
      .rejects.toThrow('Not enough memory');
  });
});

describe('models', () => {
  it('judges whether a file fits the phone', () => {
    const s24fe = 7.4e9;
    expect(CATALOGUE.map((m) => modelFit(m.size, s24fe))).toEqual(['good', 'good', 'good', 'tight']);
    expect(modelFit(5.7e9, s24fe)).toBe('no');
    expect(modelFit(0.53e9, 3.7e9)).toBe('good');
    expect(modelFit(2.74e9, 3.7e9)).toBe('no');
  });

  it('labels device models and leaves server ids alone', () => {
    expect(modelLabel('device/Qwen3.5-2B-Q4_K_M.gguf')).toBe('Qwen3.5-2B-Q4_K_M');
    expect(modelLabel('qwen3.5:4b')).toBe('qwen3.5:4b');
    expect(isDeviceModel('qwen3.5:4b')).toBe(false);
  });

  it('lists only files that can chat on their own', () => {
    expect(usableFiles([
      { path: 'big-Q8_0.gguf', size: 9 }, { path: 'sub/small-Q4_0.gguf', size: 2 },
      { path: 'mmproj-F16.gguf', size: 1 }, { path: 'x-00001-of-00002.gguf', size: 1 },
      { path: 'README.md', size: 1 }, { type: 'directory', path: 'dir.gguf' },
    ])).toEqual([{ path: 'sub/small-Q4_0.gguf', size: 2 }, { path: 'big-Q8_0.gguf', size: 9 }]);
  });

  it('builds names the native side accepts', () => {
    // Same pattern as ModelStore.SAFE_NAME.
    const safe = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.gguf$/i;
    for (const path of ['a/b/Modelo Ação (v2).gguf', '../../x.gguf', '..gguf.gguf', ...CATALOGUE.map((m) => m.file)]) {
      expect(localFileName(path), path).toMatch(safe);
    }
  });
});

describe('reading aloud', () => {
  it('splits long text at sentences without losing any', () => {
    const text = 'Uma frase curta. '.repeat(50).trim();
    const parts = splitForSpeech(text, 100);
    expect(parts.every((p) => p.length <= 100 && p.endsWith('.'))).toBe(true);
    expect(parts.join(' ')).toBe(text);
    expect(splitForSpeech('x'.repeat(250), 100).join('')).toBe('x'.repeat(250));
  });
});
