import { Connection, PublicKey } from '@solana/web3.js';
import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
} from '@solana/addresses';

// ---------------------------------------------------------------------------
// Solana Token Safety Scanner — read-only, no wallet, no API keys.
// Data comes from Solana mainnet via public JSON-RPC endpoints.
// ---------------------------------------------------------------------------

export const SPL_TOKEN_PROGRAM_ID =
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

export const TOKEN_METADATA_PROGRAM_ID =
  'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'; // verified on-chain + Metaplex docs

/** SPL Token mint account layout (82 bytes):
 *  mintAuthority: COption<Pubkey> (4 + 32), supply: u64 (8),
 *  decimals: u8 (1), isInitialized: u8 (1), freezeAuthority: COption<Pubkey> (4 + 32).
 * Parsed manually so the app only needs raw getAccountInfo, which public
 * RPCs rate-limit far less than getParsedAccountInfo. */
export function parseMintAccount(data: Uint8Array): {
  supplyRaw: string;
  decimals: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
} | null {
  if (data.length !== 82) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const readOption = (off: number): string | null => {
    if (view.getUint32(off, true) !== 1) return null;
    return new PublicKey(data.subarray(off + 4, off + 36)).toBase58();
  };
  if (view.getUint8(45) !== 1) return null; // not initialized
  return {
    supplyRaw: view.getBigUint64(36, true).toString(),
    decimals: view.getUint8(44),
    mintAuthority: readOption(0),
    freezeAuthority: readOption(46),
  };
}

export const PUBLIC_RPCS = [
  'https://api.mainnet-beta.solana.com',
  'https://solana-rpc.publicnode.com',
];

export const EXAMPLE_TOKENS = [
  {
    label: 'USDC',
    name: 'USD Coin',
    address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    note: 'Stablecoin — mint & freeze controlled by the issuer',
  },
  {
    label: 'BONK',
    name: 'Bonk',
    address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    note: 'Memecoin — authorities renounced',
  },
  {
    label: 'ORCA',
    name: 'Orca',
    address: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
    note: 'DEX token — mint authority still active',
  },
];

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'INFO' | 'UNKNOWN';

export interface RiskCheck {
  id: string;
  title: string;
  status: CheckStatus;
  detail: string;
}

export interface TopHolder {
  address: string;
  amount: string; // formatted human-readable amount
  pct: number; // percent of total supply
}

export interface TokenMetadata {
  name: string;
  symbol: string;
  uri: string;
}

export interface ScanResult {
  mint: string;
  metadata: TokenMetadata | null;
  supply: string; // formatted
  supplyRaw: string;
  decimals: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  topHolders: TopHolder[] | null; // null = RPC unavailable, not an error
  top10Pct: number | null;
  checks: RiskCheck[];
  score: number; // 0-100
  riskLabel: 'Low Risk' | 'Medium Risk' | 'High Risk';
  summary: string;
  rpcEndpoint: string;
}

export class ScanError extends Error {}

// --- helpers ---------------------------------------------------------------

function fetchWithTimeout(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  return fetch(input, { ...init, signal: AbortSignal.timeout(15000) });
}

function connectionFor(endpoint: string): Connection {
  return new Connection(endpoint, {
    commitment: 'confirmed',
    fetch: fetchWithTimeout,
  });
}

/** Format a raw token amount (string) with decimals into a human string. */
export function formatAmount(raw: string, decimals: number): string {
  const value = BigInt(raw);
  const divisor = 10n ** BigInt(decimals);
  const whole = value / divisor;
  const frac = value % divisor;
  const wholeStr = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  if (decimals === 0) return wholeStr;
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return fracStr ? `${wholeStr}.${fracStr}` : wholeStr;
}

/** Percent (2 decimals) of amountRaw vs supplyRaw, using BigInt math. */
function pctOf(amountRaw: string, supplyRaw: string): number {
  const supply = BigInt(supplyRaw);
  if (supply === 0n) return 0;
  const scaled = (BigInt(amountRaw) * 10000n) / supply; // basis points
  return Number(scaled) / 100;
}

/** Parse a Metaplex Token Metadata account (name/symbol/uri). Exported for tests. */
export function parseMetadata(data: Uint8Array): TokenMetadata | null {
  try {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    let off = 1 + 32 + 32; // key + updateAuthority + mint
    const readStr = (): string => {
      const len = view.getUint32(off, true);
      off += 4;
      const bytes = data.subarray(off, off + len);
      off += len;
      return new TextDecoder().decode(bytes).replace(/\0/g, '').trim();
    };
    const name = readStr();
    const symbol = readStr();
    const uri = readStr();
    if (!name && !symbol) return null;
    return { name, symbol, uri };
  } catch {
    return null;
  }
}

/** Try each RPC endpoint in order until one succeeds. */
async function withFallback<T>(
  endpoints: string[],
  fn: (conn: Connection) => Promise<T>,
): Promise<{ value: T; endpoint: string }> {
  let lastError: unknown = null;
  for (const endpoint of endpoints) {
    try {
      const value = await fn(connectionFor(endpoint));
      return { value, endpoint };
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('All RPC endpoints failed');
}

// --- main scan -------------------------------------------------------------

export async function scanToken(
  mintAddress: string,
  customRpc?: string,
): Promise<ScanResult> {
  const trimmed = mintAddress.trim();
  let mint: PublicKey;
  try {
    mint = new PublicKey(trimmed);
  } catch {
    throw new ScanError('Invalid Solana address. Paste a token mint address.');
  }

  const endpoints = [
    ...(customRpc ? [customRpc] : []),
    ...PUBLIC_RPCS,
  ];

  // 1) Mint account — raw getAccountInfo + manual parse (public RPCs
  // rate-limit getParsedAccountInfo much more aggressively).
  let mintRes;
  try {
    mintRes = await withFallback(endpoints, (c) => c.getAccountInfo(mint));
  } catch {
    throw new ScanError(
      'Could not reach Solana mainnet. Public RPCs are rate-limited right now — wait a few seconds and try again, or set a custom RPC below.',
    );
  }
  const account = mintRes.value;
  const isTokenMint =
    account?.owner.toBase58() === SPL_TOKEN_PROGRAM_ID &&
    account.data.length === 82;
  const info = account && isTokenMint ? parseMintAccount(account.data) : null;
  if (!account || !info) {
    throw new ScanError(
      'Account not found or not a token mint. Check the address and try again.',
    );
  }
  const { supplyRaw, decimals } = info;
  const mintAuthority = info.mintAuthority ?? null;
  const freezeAuthority = info.freezeAuthority ?? null;
  const rpcEndpoint = mintRes.endpoint;

  // 2) Top holders (may fail on rate-limited public RPCs — degrade gracefully).
  // Probed 11 Dec 2026 from a datacenter IP: getTokenLargestAccounts is
  // blocked/429 on EVERY free public RPC tried (publicnode "Request blocked",
  // mainnet-beta 429 even after 3 retries 10s apart, GenesysGo timeout,
  // BlockPI needs a key, ExtrNode unreachable, Lavender Five 503,
  // solana.public-rpc.com unreachable, Omniatech timeout, Metaplex RPC
  // timeout). The method is IP-blocked for datacenter ranges, not flaky —
  // retries and endpoint rotation do not help here. Residential IPs
  // (a home laptop) are usually served fine. Workaround without any code
  // change: paste a free RPC endpoint (e.g. Helius free tier, no card) in
  // the app's Advanced section — it is tried first via customRpc.
  let topHolders: TopHolder[] | null = null;
  let top10Pct: number | null = null;
  try {
    const largest = await withFallback(endpoints, (c) =>
      c.getTokenLargestAccounts(mint),
    );
    const list = largest.value.value.slice(0, 10);
    topHolders = list.map((h) => ({
      address: h.address.toBase58(),
      amount: formatAmount(h.amount, decimals),
      pct: pctOf(h.amount, supplyRaw),
    }));
    top10Pct =
      Math.round(
        list.reduce((sum, h) => sum + pctOf(h.amount, supplyRaw), 0) * 100,
      ) / 100;
  } catch {
    topHolders = null; // unknown — shown as such, excluded from scoring
  }

  // 3) Metaplex metadata (optional — missing metadata is a WARN, not an error)
  let metadata: TokenMetadata | null = null;
  try {
    const encoder = getAddressEncoder();
    const programAddress = address(TOKEN_METADATA_PROGRAM_ID);
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [
        // NOTE: Buffer is a Node global — it does NOT exist in browsers, so
        // the PDA derivation threw here and metadata silently came back null.
        // TextEncoder is available in both Node and browsers.
        new TextEncoder().encode('metadata'),
        encoder.encode(programAddress),
        encoder.encode(address(trimmed)),
      ],
    });
    const metaRes = await withFallback(endpoints, (c) =>
      c.getAccountInfo(new PublicKey(pda)),
    );
    const data = metaRes.value;
    if (data) metadata = parseMetadata(data.data);
  } catch {
    metadata = null;
  }

  // 4) Risk checks + score
  const checks: RiskCheck[] = [];
  let score = 100;

  if (mintAuthority) {
    score -= 30;
    checks.push({
      id: 'mint-authority',
      title: 'Mint authority',
      status: 'FAIL',
      detail:
        'Mint authority is still active — the issuer can mint unlimited new tokens.',
    });
  } else {
    checks.push({
      id: 'mint-authority',
      title: 'Mint authority',
      status: 'PASS',
      detail: 'Mint authority is renounced — no new tokens can ever be minted.',
    });
  }

  if (freezeAuthority) {
    score -= 15;
    checks.push({
      id: 'freeze-authority',
      title: 'Freeze authority',
      status: 'WARN',
      detail:
        'Freeze authority is still active — the issuer can freeze any holder’s tokens.',
    });
  } else {
    checks.push({
      id: 'freeze-authority',
      title: 'Freeze authority',
      status: 'PASS',
      detail: 'Freeze authority is renounced — no holder can be frozen.',
    });
  }

  if (top10Pct === null) {
    checks.push({
      id: 'concentration',
      title: 'Top 10 holders',
      status: 'UNKNOWN',
      detail:
        'Holder data unavailable — the public RPC rate-limited this query. Try again or set a custom RPC below.',
    });
  } else if (top10Pct > 80) {
    score -= 30;
    checks.push({
      id: 'concentration',
      title: 'Top 10 holders',
      status: 'FAIL',
      detail: `Top 10 holders own ${top10Pct}% of supply — extreme concentration.`,
    });
  } else if (top10Pct > 50) {
    score -= 15;
    checks.push({
      id: 'concentration',
      title: 'Top 10 holders',
      status: 'WARN',
      detail: `Top 10 holders own ${top10Pct}% of supply — high concentration.`,
    });
  } else {
    checks.push({
      id: 'concentration',
      title: 'Top 10 holders',
      status: 'PASS',
      detail: `Top 10 holders own ${top10Pct}% of supply — reasonably distributed.`,
    });
  }

  checks.push({
    id: 'supply',
    title: 'Supply & decimals',
    status: 'INFO',
    detail: `Total supply ${formatAmount(supplyRaw, decimals)} (${decimals} decimals).`,
  });

  if (metadata) {
    checks.push({
      id: 'metadata',
      title: 'On-chain metadata',
      status: 'PASS',
      detail: `Metaplex metadata found: “${metadata.name}” (${metadata.symbol}).`,
    });
  } else {
    score -= 10;
    checks.push({
      id: 'metadata',
      title: 'On-chain metadata',
      status: 'WARN',
      detail:
        'No Metaplex metadata found — name and symbol are unverified on-chain.',
    });
  }

  score = Math.max(0, Math.min(100, score));
  const riskLabel =
    score >= 80 ? 'Low Risk' : score >= 50 ? 'Medium Risk' : 'High Risk';
  const summary =
    riskLabel === 'Low Risk'
      ? 'Authorities are renounced and ownership looks distributed — no major on-chain red flags found.'
      : riskLabel === 'Medium Risk'
        ? 'Some centralization risk remains — check the failed and warning items before trusting this token.'
        : 'Multiple serious red flags — the issuer keeps strong control over this token. Treat it as high risk.';

  return {
    mint: trimmed,
    metadata,
    supply: formatAmount(supplyRaw, decimals),
    supplyRaw,
    decimals,
    mintAuthority,
    freezeAuthority,
    topHolders,
    top10Pct,
    checks,
    score,
    riskLabel,
    summary,
    rpcEndpoint,
  };
}
