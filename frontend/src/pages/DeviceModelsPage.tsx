import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Check, Download, FolderInput, Loader2, Search, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Card, Notice, Page, inputClass, inputStyle } from '../components/Mobile/ui';
import { useAppStore } from '../lib/store';
import { tx } from '../lib/i18n';
import {
  CATALOGUE, LocalAi, defaultSystemPrompt, deviceModelId, downloadUrl, formatSize, listHubFiles,
  loadPrefs, localAiError, localFileName, modelFit, modelLabel, requiredRam, savePrefs, searchHub,
  type DeviceAiPrefs, type DeviceInfo, type Fit, type HubFile, type HubRepo, type LocalModel,
  type ModelDownload,
} from '../lib/mobile/local-ai';
import { refreshConnection } from '../lib/mobile/session';

function FitBadge({ fit }: { fit: Fit }) {
  const look: Record<Fit, [string, string]> = {
    good: ['var(--color-success)', tx('Runs well')],
    tight: ['var(--color-warning)', tx('Tight on memory')],
    no: ['var(--color-error)', tx('Does not fit')],
  };
  const [color, label] = look[fit];
  return (
    <span className="text-xs px-2 py-0.5 rounded-full whitespace-nowrap" style={{ color, background: `color-mix(in srgb, ${color} 14%, transparent)` }}>
      {label}
    </span>
  );
}

function downloadText(d: ModelDownload): string {
  switch (d.state) {
    case 'queued': return tx('In line...');
    case 'waiting-wifi': return tx('Waiting for Wi-Fi');
    case 'paused': return tx('Paused, waiting for the network');
    case 'failed':
      if (d.errorCode === 1006) return tx('Failed: not enough storage');
      return d.errorCode ? tx('Download failed ({0})', d.errorCode) : tx('The downloaded file is damaged. Remove it and try again.');
    case 'downloading':
      return d.total > 0
        ? `${Math.floor((d.received / d.total) * 100)}% · ${formatSize(d.received)} / ${formatSize(d.total)}`
        : formatSize(d.received);
  }
}

export function DeviceModelsPage() {
  const navigate = useNavigate();
  const selectedModel = useAppStore((s) => s.selectedModel);
  const setSelectedModel = useAppStore((s) => s.setSelectedModel);
  const updateSettings = useAppStore((s) => s.updateSettings);

  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [models, setModels] = useState<LocalModel[]>([]);
  const [downloads, setDownloads] = useState<ModelDownload[]>([]);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState('');
  const [importing, setImporting] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<DeviceAiPrefs>(loadPrefs);

  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [repos, setRepos] = useState<HubRepo[] | null>(null);
  const [openRepo, setOpenRepo] = useState('');
  const [files, setFiles] = useState<HubFile[] | null>(null);
  const known = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const state = await LocalAi.listModels();
      setModels(state.models);
      setDownloads(state.downloads);
      const names = state.models.map((m) => m.name).sort().join('|');
      if (known.current !== null && known.current !== names) {
        // A download just finished or a file was removed: update the chat too.
        await refreshConnection();
        setDevice(await LocalAi.deviceInfo());
      }
      known.current = names;
    } catch (e) {
      setError(localAiError(e));
    }
  }, []);

  useEffect(() => {
    LocalAi.deviceInfo().then(setDevice, (e) => setError(localAiError(e)));
    void refresh();
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, [refresh]);

  const change = (partial: Partial<DeviceAiPrefs>) => {
    const next = { ...prefs, ...partial };
    setPrefs(next);
    savePrefs(next);
  };

  const attempt = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
    } catch (e) {
      const message = localAiError(e);
      if (message !== 'cancelled') setError(message);
    }
    await refresh();
  };

  const download = (repo: string, file: string, size: number) => attempt(async () => {
    // Leave room for the system: a full disk breaks far more than this app.
    if (device && size > 0 && size + 500e6 > device.freeStorage) {
      throw new Error(tx('Not enough space: the model needs {0} and there is {1} free.', formatSize(size), formatSize(device.freeStorage)));
    }
    await LocalAi.startDownload({ url: downloadUrl(repo, file), name: localFileName(file), wifiOnly: prefs.wifiOnly });
  });

  const use = (name: string) => {
    const id = deviceModelId(name);
    setSelectedModel(id);
    updateSettings({ defaultModel: id });
    navigate('/');
  };

  const remove = (name: string) => {
    if (confirming !== name) {
      setConfirming(name);
      setTimeout(() => setConfirming((c) => (c === name ? '' : c)), 3000);
      return;
    }
    setConfirming('');
    void attempt(() => LocalAi.deleteModel({ name }));
  };

  const importFile = () => attempt(async () => {
    const listener = await LocalAi.addListener('importProgress', (e) => {
      setImporting(e.total > 0 ? `${Math.floor((e.received / e.total) * 100)}%` : formatSize(e.received));
    });
    setImporting('');
    try {
      const model = await LocalAi.importModel();
      toast.success(tx('{0} added', modelLabel(deviceModelId(model.name))));
    } finally {
      setImporting(null);
      await listener.remove();
    }
  });

  const search = async () => {
    setSearching(true);
    setError('');
    setOpenRepo('');
    try {
      setRepos(await searchHub(query.trim()));
    } catch {
      setError(tx('Could not search. Check the internet connection.'));
    } finally {
      setSearching(false);
    }
  };

  const toggleRepo = async (id: string) => {
    if (openRepo === id) { setOpenRepo(''); return; }
    setOpenRepo(id);
    setFiles(null);
    try {
      setFiles(await listHubFiles(id));
    } catch {
      setOpenRepo('');
      setError(tx('Could not search. Check the internet connection.'));
    }
  };

  const installed = new Set(models.map((m) => m.name));
  const active = new Set(downloads.map((d) => d.name));
  const fitOf = (size: number): Fit | null => (device && size > 0 ? modelFit(size, device.totalRam) : null);

  const DownloadButton = ({ repo, file, size }: { repo: string; file: string; size: number }) => {
    const name = localFileName(file);
    const blocked = fitOf(size) === 'no';
    if (installed.has(name)) return <span className="text-xs flex items-center gap-1" style={{ color: 'var(--color-success)' }}><Check size={14} /> {tx('Installed')}</span>;
    return (
      <Button onClick={() => download(repo, file, size)} disabled={blocked || active.has(name)} aria-label={tx('Download {0}', name)}>
        <Download size={16} /> {active.has(name) ? tx('Downloading...') : tx('Download')}
      </Button>
    );
  };

  return (
    <Page
      title={tx('Models on the phone')}
      subtitle={tx('They answer without internet and nothing leaves the device. Tools, agents and data sources still need the computer.')}
    >
      {device && (
        <Card title={device.model}>
          <div className="grid grid-cols-2 gap-2 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            <span>{tx('Memory: {0}', formatSize(device.totalRam))}</span>
            <span>{tx('Free space: {0}', formatSize(device.freeStorage))}</span>
          </div>
          {!device.supported && <Notice tone="error">{tx('This phone is not compatible: it needs a 64-bit processor.')}</Notice>}
        </Card>
      )}
      {error && <Notice tone="error">{error}</Notice>}

      {(models.length > 0 || downloads.length > 0) && (
        <Card title={tx('Your models')}>
          {downloads.map((d) => (
            <div key={d.name} className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm truncate" style={{ color: 'var(--color-text)' }}>{d.name.replace(/\.gguf$/i, '')}</div>
                <div className="text-xs" style={{ color: d.state === 'failed' ? 'var(--color-error)' : 'var(--color-text-secondary)' }}>{downloadText(d)}</div>
                {d.state !== 'failed' && (
                  <div className="h-1 mt-1.5 rounded-full overflow-hidden" style={{ background: 'var(--color-bg-tertiary)' }}>
                    <div className="h-full" style={{ width: `${d.total > 0 ? (d.received / d.total) * 100 : 0}%`, background: 'var(--color-accent)' }} />
                  </div>
                )}
              </div>
              <Button onClick={() => attempt(() => LocalAi.cancelDownload({ name: d.name }))} aria-label={tx('Cancel {0}', d.name)}><X size={16} /></Button>
            </div>
          ))}
          {models.map((m) => (
            <div key={m.name} className="flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <div className="text-sm truncate" style={{ color: 'var(--color-text)' }}>{m.name.replace(/\.gguf$/i, '')}</div>
                <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
                  {formatSize(m.size)}{selectedModel === deviceModelId(m.name) && ` · ${tx('In use')}`}
                </div>
              </div>
              <Button tone="primary" onClick={() => use(m.name)}>
                {selectedModel === deviceModelId(m.name) ? tx('Start chatting') : tx('Use')}
              </Button>
              <Button tone={confirming === m.name ? 'danger' : 'plain'} onClick={() => remove(m.name)} aria-label={tx('Delete {0}', m.name)}>
                {confirming === m.name ? tx('Confirm') : <Trash2 size={16} />}
              </Button>
            </div>
          ))}
        </Card>
      )}

      <Card title={tx('Recommended')}>
        {CATALOGUE.map((m) => {
          const fit = fitOf(m.size);
          return (
            <div key={m.file} className="flex items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium flex flex-wrap items-center gap-2" style={{ color: 'var(--color-text)' }}>
                  {m.title} {fit && <FitBadge fit={fit} />}
                </div>
                <div className="text-xs mt-0.5" style={{ color: 'var(--color-text-secondary)' }}>{m.description} · {formatSize(m.size)}</div>
              </div>
              <DownloadButton repo={m.repo} file={m.file} size={m.size} />
            </div>
          );
        })}
        <label className="flex items-center gap-3 min-h-11 text-sm" style={{ color: 'var(--color-text)' }}>
          <input type="checkbox" className="size-5 accent-[var(--color-accent)]" checked={prefs.wifiOnly} onChange={(e) => change({ wifiOnly: e.target.checked })} />
          {tx('Download only on Wi-Fi')}
        </label>
      </Card>

      <Card title={tx('Other models')}>
        <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('Search any GGUF model on Hugging Face. The app shows which files fit this phone.')}
        </p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (query.trim()) void search(); }}>
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tx('e.g. Qwen 3.5 uncensored')}
            aria-label={tx('Search models')} className={inputClass} style={inputStyle}
          />
          <Button type="submit" tone="primary" disabled={searching || !query.trim()} aria-label={tx('Search')}>
            {searching ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
          </Button>
        </form>
        {repos?.length === 0 && <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>{tx('No model found with this name.')}</p>}
        {repos?.map((r) => (
          <div key={r.id} className="rounded-lg" style={{ border: '1px solid var(--color-border)' }}>
            <button type="button" onClick={() => toggleRepo(r.id)} aria-expanded={openRepo === r.id} className="w-full text-left px-3 py-2.5 cursor-pointer">
              <div className="text-sm break-all" style={{ color: 'var(--color-text)' }}>{r.id}</div>
              <div className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>{tx('{0} downloads', r.downloads.toLocaleString())}</div>
            </button>
            {openRepo === r.id && (
              <div className="px-3 pb-3 flex flex-col gap-3">
                {files === null && <Loader2 size={16} className="animate-spin" />}
                {files?.length === 0 && <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>{tx('No file here can be used on the phone.')}</p>}
                {files?.map((f) => {
                  const fit = fitOf(f.size);
                  return (
                    <div key={f.path} className="flex items-center gap-2">
                      <div className="flex-1 min-w-0">
                        <div className="text-xs break-all" style={{ color: 'var(--color-text)' }}>{localFileName(f.path)}</div>
                        <div className="text-xs mt-1 flex items-center gap-2" style={{ color: 'var(--color-text-secondary)' }}>{formatSize(f.size)} {fit && <FitBadge fit={fit} />}</div>
                      </div>
                      <DownloadButton repo={r.id} file={f.path} size={f.size} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        <Button onClick={importFile} disabled={importing !== null}>
          {importing !== null ? <Loader2 size={16} className="animate-spin" /> : <FolderInput size={16} />}
          {importing !== null ? tx('Copying... {0}', importing) : tx('Use a .gguf file from the phone')}
        </Button>
      </Card>

      <Card title={tx('Behavior')}>
        <label className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('Instructions for the model (system prompt)')}
          <textarea
            rows={5} value={prefs.systemPrompt} onChange={(e) => change({ systemPrompt: e.target.value })}
            className={inputClass} style={inputStyle}
          />
        </label>
        <Button onClick={() => change({ systemPrompt: defaultSystemPrompt() })}>{tx('Restore default text')}</Button>
        <label className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('Context: how much of the conversation the model sees')}
          <select value={prefs.contextSize} onChange={(e) => change({ contextSize: Number(e.target.value) })} className={inputClass} style={inputStyle}>
            <option value={2048}>{tx('2,048 tokens (uses less memory)')}</option>
            <option value={4096}>{tx('4,096 tokens (recommended)')}</option>
            <option value={8192}>{tx('8,192 tokens (uses more memory)')}</option>
          </select>
        </label>
        {device && models.length > 0 && (
          <p className="text-xs" style={{ color: 'var(--color-text-secondary)' }}>
            {tx('Your largest model needs about {0} of memory.', formatSize(requiredRam(Math.max(...models.map((m) => m.size)))))}
          </p>
        )}
      </Card>
    </Page>
  );
}
