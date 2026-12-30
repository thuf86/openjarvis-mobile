import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { ClipboardPaste, Loader2, MonitorSmartphone, QrCode, Unplug } from 'lucide-react';
import { Button, Card, Notice, Page, inputClass, inputStyle } from '../components/Mobile/ui';
import { useAppStore } from '../lib/store';
import { tx } from '../lib/i18n';
import {
  connectionMessage, decodePairing, findWorkingUrl, normalizeServerUrl, testConnection,
  type ConnectionResult,
} from '../lib/mobile/connection';
import { refreshConnection } from '../lib/mobile/session';

export function ConnectPage() {
  const navigate = useNavigate();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const setApiReachable = useAppStore((s) => s.setApiReachable);

  const [mode, setMode] = useState<'choose' | 'paste' | 'manual'>('choose');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState(settings.apiUrl);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<ConnectionResult | null>(null);

  useEffect(() => {
    if (!settings.apiUrl) return;
    let active = true;
    testConnection(settings.apiUrl, settings.apiKey).then((r) => { if (active) setStatus(r); });
    return () => { active = false; };
  }, [settings.apiUrl, settings.apiKey]);

  const connect = async (urls: string[], apiKey: string) => {
    setBusy(true);
    setError('');
    try {
      const { url, result } = await findWorkingUrl(urls, apiKey);
      if (result !== 'ok') {
        setError(connectionMessage(result));
        return;
      }
      updateSettings({ apiUrl: url, apiKey });
      setApiReachable(true);
      await refreshConnection();
      navigate('/');
    } finally {
      setBusy(false);
    }
  };

  const connectWithCode = async (text: string) => {
    const pairing = decodePairing(text);
    if (!pairing) {
      setError(tx('This is not an OpenJarvis code. Run "jarvis mobile" on the computer and use the code it shows.'));
      return;
    }
    await connect(pairing.urls, pairing.key);
  };

  const scan = async () => {
    setError('');
    try {
      const { CapacitorBarcodeScanner, CapacitorBarcodeScannerTypeHint } = await import('@capacitor/barcode-scanner');
      const { ScanResult } = await CapacitorBarcodeScanner.scanBarcode({
        hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
        scanInstructions: tx('Point at the QR code on the computer screen'),
      });
      if (ScanResult) await connectWithCode(ScanResult);
    } catch (e) {
      // Closing the camera also rejects; only a missing permission needs words.
      if (/permission|access|denied/i.test(String((e as Error)?.message))) {
        setError(tx('Allow the camera in the phone settings, or paste the code instead.'));
      }
    }
  };

  const connectManually = async () => {
    const url = normalizeServerUrl(address);
    if (!url) {
      setError(tx('Type the computer address, for example 192.168.0.10:8000.'));
      return;
    }
    await connect([url], key.trim());
  };

  const disconnect = () => {
    updateSettings({ apiUrl: '', apiKey: '' });
    setApiReachable(false);
    setStatus(null);
    void refreshConnection();
  };

  return (
    <Page
      title={tx('Connect to the computer')}
      subtitle={tx('Agents, data sources, research and the dashboard run on your computer. The phone uses them over your network.')}
    >
      {settings.apiUrl && (
        <Card title={tx('Current connection')}>
          <div className="text-sm break-all" style={{ color: 'var(--color-text-secondary)' }}>{settings.apiUrl}</div>
          {status === null
            ? <Notice tone="info">{tx('Checking...')}</Notice>
            : status === 'ok'
              ? <Notice tone="success">{tx('Connected')}</Notice>
              : <Notice tone="error">{connectionMessage(status)}</Notice>}
          <Button tone="danger" onClick={disconnect}><Unplug size={16} /> {tx('Disconnect')}</Button>
        </Card>
      )}

      <Card title={tx('On the computer')}>
        <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('Open a terminal in the OpenJarvis folder and run:')}
        </p>
        <code className="px-3 py-2 rounded-lg text-sm" style={{ background: 'var(--color-code-bg)', color: 'var(--color-text)' }}>
          uv run jarvis mobile
        </code>
        <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {tx('A QR code appears. Keep that window open while using the app.')}
        </p>
      </Card>

      <Card title={tx('On the phone')}>
        <Button tone="primary" onClick={scan} disabled={busy}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <QrCode size={16} />}
          {busy ? tx('Connecting...') : tx('Read QR code')}
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => { setMode('paste'); setError(''); }} disabled={busy}>
            <ClipboardPaste size={16} /> {tx('Paste code')}
          </Button>
          <Button onClick={() => { setMode('manual'); setError(''); }} disabled={busy}>
            <MonitorSmartphone size={16} /> {tx('Type address')}
          </Button>
        </div>

        {mode === 'paste' && (
          <>
            <textarea
              aria-label={tx('Pairing code')}
              placeholder="openjarvis-pair:..."
              value={code}
              onChange={(e) => setCode(e.target.value)}
              rows={4}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className={inputClass}
              style={inputStyle}
            />
            <Button tone="primary" onClick={() => connectWithCode(code)} disabled={busy || !code.trim()}>
              {tx('Connect')}
            </Button>
          </>
        )}

        {mode === 'manual' && (
          <form className="flex flex-col gap-3" noValidate onSubmit={(e) => { e.preventDefault(); void connectManually(); }}>
            <label className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-text-secondary)' }}>
              {tx('Computer address')}
              <input
                type="url" inputMode="url" enterKeyHint="next" value={address} placeholder="192.168.0.10:8000"
                onChange={(e) => setAddress(e.target.value)}
                autoCapitalize="off" autoCorrect="off" spellCheck={false}
                className={inputClass} style={inputStyle}
              />
            </label>
            <label className="text-sm flex flex-col gap-1" style={{ color: 'var(--color-text-secondary)' }}>
              {tx('Access key')}
              <input
                type="password" value={key} placeholder="oj_sk_..." autoComplete="off" enterKeyHint="go"
                onChange={(e) => setKey(e.target.value)}
                className={inputClass} style={inputStyle}
              />
            </label>
            <Button type="submit" tone="primary" disabled={busy || !address.trim()}>
              {tx('Connect')}
            </Button>
          </form>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </Card>
    </Page>
  );
}
