import { useEffect, useState } from 'react';
import {
  EXAMPLE_TOKENS,
  ScanError,
  scanToken,
  type CheckStatus,
  type ScanResult,
} from './lib/scan';

const CUSTOM_RPC_KEY = 'sts-custom-rpc';

function shortAddr(addr: string): string {
  return addr.length > 14 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

function statusClass(status: CheckStatus): string {
  switch (status) {
    case 'PASS':
      return 'badge pass';
    case 'WARN':
      return 'badge warn';
    case 'FAIL':
      return 'badge fail';
    case 'INFO':
      return 'badge info';
    default:
      return 'badge unknown';
  }
}

function scoreColor(score: number): string {
  if (score >= 80) return 'var(--green)';
  if (score >= 50) return 'var(--amber)';
  return 'var(--red)';
}

export default function App() {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingStep, setLoadingStep] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [customRpc, setCustomRpc] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [copied, setCopied] = useState('');

  useEffect(() => {
    try {
      setCustomRpc(localStorage.getItem(CUSTOM_RPC_KEY) ?? '');
    } catch {
      /* storage unavailable */
    }
  }, []);

  const saveCustomRpc = (value: string) => {
    setCustomRpc(value);
    try {
      if (value.trim()) localStorage.setItem(CUSTOM_RPC_KEY, value.trim());
      else localStorage.removeItem(CUSTOM_RPC_KEY);
    } catch {
      /* storage unavailable */
    }
  };

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(''), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  const runScan = async (address: string) => {
    const addr = address.trim();
    if (!addr) return;
    setLoading(true);
    setError('');
    setResult(null);
    setLoadingStep('Fetching mint account…');
    try {
      const res = await scanToken(addr, customRpc.trim() || undefined);
      setResult(res);
    } catch (e) {
      setError(
        e instanceof ScanError
          ? e.message
          : 'Scan failed. The public RPC may be rate-limited — wait a few seconds and try again.',
      );
    } finally {
      setLoading(false);
      setLoadingStep('');
    }
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runScan(input);
  };

  return (
    <div className="page">
      <header className="hero">
        <div className="logo-mark">S</div>
        <h1>Solana Token Safety Scanner</h1>
        <p className="tagline">
          Read-only risk check for any SPL token. Paste a mint address and see
          who controls it — before you ape in.
        </p>
        <p className="no-wallet">No wallet needed. No sign-up. No data leaves your browser except RPC queries.</p>
      </header>

      <main className="container">
        <form className="scan-card" onSubmit={onSubmit}>
          <label htmlFor="mint-input">Token mint address</label>
          <div className="scan-row">
            <input
              id="mint-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="e.g. EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
              autoComplete="off"
              spellCheck={false}
              disabled={loading}
            />
            <button type="submit" disabled={loading || !input.trim()}>
              {loading ? 'Scanning…' : 'Scan'}
            </button>
          </div>
          <div className="examples">
            <span>Try:</span>
            {EXAMPLE_TOKENS.map((t) => (
              <button
                key={t.address}
                type="button"
                className="chip"
                disabled={loading}
                title={`${t.name} — ${t.note}`}
                onClick={() => {
                  setInput(t.address);
                  void runScan(t.address);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </form>

        {loading && (
          <div className="status-card loading">
            <div className="spinner" aria-label="Loading" />
            <p>{loadingStep || 'Querying Solana mainnet…'}</p>
            <p className="muted">Public RPCs can be slow — this usually takes a few seconds.</p>
          </div>
        )}

        {error && !loading && (
          <div className="status-card error" role="alert">
            <strong>Scan failed</strong>
            <p>{error}</p>
          </div>
        )}

        {result && !loading && (
          <section className="results">
            <div className="token-card">
              <div className="token-head">
                <div>
                  <h2>
                    {result.metadata
                      ? `${result.metadata.name} (${result.metadata.symbol})`
                      : 'Unknown token'}
                  </h2>
                  <button
                    type="button"
                    className="addr"
                    title="Copy full mint address"
                    onClick={() => void copy(result.mint, 'mint')}
                  >
                    {shortAddr(result.mint)} {copied === 'mint' ? '· copied' : '· copy'}
                  </button>
                </div>
                <div className="score-block">
                  <div className="score-num" style={{ color: scoreColor(result.score) }}>
                    {result.score}
                    <span className="score-max">/100</span>
                  </div>
                  <div className="score-label" style={{ color: scoreColor(result.score) }}>
                    {result.riskLabel}
                  </div>
                </div>
              </div>
              <div
                className="score-bar"
                role="progressbar"
                aria-valuenow={result.score}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className="score-fill"
                  style={{ width: `${result.score}%`, background: scoreColor(result.score) }}
                />
              </div>
              <p className="summary">{result.summary}</p>
              <dl className="facts">
                <div>
                  <dt>Total supply</dt>
                  <dd>{result.supply}</dd>
                </div>
                <div>
                  <dt>Decimals</dt>
                  <dd>{result.decimals}</dd>
                </div>
                <div>
                  <dt>Mint authority</dt>
                  <dd className={result.mintAuthority ? 'bad' : 'good'}>
                    {result.mintAuthority ? shortAddr(result.mintAuthority) : 'Renounced ✓'}
                  </dd>
                </div>
                <div>
                  <dt>Freeze authority</dt>
                  <dd className={result.freezeAuthority ? 'warn-text' : 'good'}>
                    {result.freezeAuthority ? shortAddr(result.freezeAuthority) : 'Renounced ✓'}
                  </dd>
                </div>
              </dl>
            </div>

            <h3>Risk checks</h3>
            <ul className="checks">
              {result.checks.map((c) => (
                <li key={c.id} className="check">
                  <span className={statusClass(c.status)}>{c.status}</span>
                  <div>
                    <strong>{c.title}</strong>
                    <p>{c.detail}</p>
                  </div>
                </li>
              ))}
            </ul>

            <h3>Top 10 holders</h3>
            {result.topHolders ? (
              <>
                <p className="muted">
                  Top 10 holders own{' '}
                  <strong>{result.top10Pct ?? 0}%</strong> of total supply.
                </p>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Holder</th>
                        <th>Amount</th>
                        <th>Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.topHolders.map((h, i) => (
                        <tr key={h.address}>
                          <td>{i + 1}</td>
                          <td>
                            <button
                              type="button"
                              className="addr"
                              title="Copy holder address"
                              onClick={() => void copy(h.address, `h${i}`)}
                            >
                              {shortAddr(h.address)} {copied === `h${i}` ? '· copied' : ''}
                            </button>
                          </td>
                          <td>{h.amount}</td>
                          <td>{h.pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <div className="status-card unknown-box">
                <strong>Holder data unavailable</strong>
                <p>
                  The public RPC rate-limited the top-holders query. The rest
                  of the scan is unaffected. Wait a few seconds and scan again,
                  or set a custom RPC below.
                </p>
              </div>
            )}

            <p className="muted small">
              Data from Solana mainnet via {result.rpcEndpoint}. This tool only
              reads public on-chain data — it is not financial advice.
            </p>
          </section>
        )}

        <details
          className="advanced"
          open={showAdvanced}
          onToggle={(e) => setShowAdvanced((e.target as HTMLDetailsElement).open)}
        >
          <summary>Advanced: custom RPC endpoint (optional)</summary>
          <p className="muted">
            Public RPCs sometimes rate-limit. Paste your own free Solana RPC
            endpoint (for example a free Helius endpoint) to make scans more
            reliable. It is stored only in your browser.
          </p>
          <input
            type="text"
            value={customRpc}
            onChange={(e) => saveCustomRpc(e.target.value)}
            placeholder="https://your-free-rpc-endpoint"
            autoComplete="off"
            spellCheck={false}
          />
        </details>
      </main>

      <footer>
        Built for the Superteam Build Station Winter Challenge · Onchain Data &amp;
        Infra track ·{' '}
        <a
          href="https://github.com/Suprisupri/solana-token-safety-scanner"
          target="_blank"
          rel="noreferrer"
        >
          Source on GitHub
        </a>
      </footer>
    </div>
  );
}
