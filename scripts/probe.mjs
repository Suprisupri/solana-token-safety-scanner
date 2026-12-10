// Live probe: verifies the exact RPC calls the scanner app uses, against Solana mainnet.
// Usage: node scripts/probe.mjs [mintAddress...]
// No API keys. Public RPC endpoints with fallback.
import { PublicKey } from '@solana/web3.js';
import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
} from '@solana/addresses';

// Raw JSON-RPC client (public endpoints). mainnet-beta intermittently resets
// keep-alive connections from Node's fetch; publicnode is stable. Ankr's public
// endpoint 403s without an API key, so it is NOT used.
const RPCS = [
  'https://solana-rpc.publicnode.com',
  'https://api.mainnet-beta.solana.com',
];

async function rpc(method, params, attempt = 0) {
  const url = RPCS[attempt % RPCS.length];
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: attempt + 1, method, params }),
      signal: AbortSignal.timeout(15000),
    });
    const json = await res.json();
    if (json.error) throw new Error(json.error.message);
    return json.result;
  } catch (e) {
    if (attempt < RPCS.length * 2 - 1) {
      console.log(`  retry ${attempt + 1} (${url}): ${e.message?.slice(0, 60)}`);
      await new Promise((r) => setTimeout(r, 700));
      return rpc(method, params, attempt + 1);
    }
    throw e;
  }
}

const TOKEN_METADATA_PROGRAM_ID = 'metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s'; // verified on-chain + Metaplex docs
const SPL_TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

// SPL Token mint layout (82 bytes): mintAuthority COption (4+32), supply u64,
// decimals u8, isInitialized u8, freezeAuthority COption (4+32).
function parseMintAccount(buf) {
  if (buf.length !== 82 || buf[45] !== 1) return null;
  const readOption = (off) => {
    if (buf.readUInt32LE(off) !== 1) return null;
    return new PublicKey(buf.subarray(off + 4, off + 36)).toBase58();
  };
  return {
    supplyRaw: buf.readBigUInt64LE(36).toString(),
    decimals: buf[44],
    mintAuthority: readOption(0),
    freezeAuthority: readOption(46),
  };
}

function pctOf(amountRaw, supplyRaw) {
  const supply = BigInt(supplyRaw);
  if (supply === 0n) return 0;
  return Number((BigInt(amountRaw) * 10000n) / supply) / 100;
}

async function connect() {
  const slot = await rpc('getSlot', []);
  console.log(`RPC OK (slot ${slot})`);
}

function parseMetadata(buf) {
  try {
    let off = 1 + 32 + 32; // key + updateAuthority + mint
    const readStr = () => {
      const len = buf.readUInt32LE(off);
      off += 4;
      const s = buf.subarray(off, off + len).toString('utf8').replace(/\0/g, '').trim();
      off += len;
      return s;
    };
    const name = readStr();
    const symbol = readStr();
    const uri = readStr();
    return { name, symbol, uri };
  } catch {
    return null;
  }
}

async function scanMint(mintAddr) {
  // 1) Mint account — raw getAccountInfo (base64) + manual parse.
  const acc = await rpc('getAccountInfo', [mintAddr, { encoding: 'base64' }]);
  const raw = acc.value;
  if (!raw || raw.owner !== SPL_TOKEN_PROGRAM_ID || !raw.data?.[0]) {
    throw new Error('Not a token mint account (or not found)');
  }
  const info = parseMintAccount(Buffer.from(raw.data[0], 'base64'));
  if (!info) throw new Error('Not a token mint account (or not found)');
  const { supplyRaw, decimals, mintAuthority, freezeAuthority } = info;

  // 2) Top holders — optional: public RPCs often block/rate-limit this.
  let topHolders = null;
  let top10Pct = null;
  try {
    const largest = await rpc('getTokenLargestAccounts', [mintAddr]);
    const top10 = largest.value.slice(0, 10);
    topHolders = top10.map((h) => ({
      address: h.address,
      pct: pctOf(h.amount, supplyRaw),
    }));
    top10Pct = Math.round(top10.reduce((a, h) => a + pctOf(h.amount, supplyRaw), 0) * 100) / 100;
  } catch {
    topHolders = null;
  }

  // 3) Metaplex metadata — optional.
  let metadata = null;
  try {
    const encoder = getAddressEncoder();
    const programAddress = address(TOKEN_METADATA_PROGRAM_ID);
    const [pda] = await getProgramDerivedAddress({
      programAddress,
      seeds: [
        Buffer.from('metadata'),
        encoder.encode(programAddress),
        encoder.encode(address(mintAddr)),
      ],
    });
    const meta = await rpc('getAccountInfo', [pda, { encoding: 'base64' }]);
    if (meta.value?.data?.[0]) metadata = parseMetadata(Buffer.from(meta.value.data[0], 'base64'));
  } catch { /* metadata optional */ }

  // 4) Score — same weights as the app.
  let score = 100;
  if (mintAuthority) score -= 30;
  if (freezeAuthority) score -= 15;
  if (top10Pct !== null) {
    if (top10Pct > 80) score -= 30;
    else if (top10Pct > 50) score -= 15;
  }
  if (!metadata) score -= 10;
  score = Math.max(0, Math.min(100, score));
  const riskLabel = score >= 80 ? 'Low Risk' : score >= 50 ? 'Medium Risk' : 'High Risk';

  return {
    address: mintAddr,
    supplyRaw,
    decimals,
    mintAuthority,
    freezeAuthority,
    top10Pct,
    topHolders,
    metadata,
    score,
    riskLabel,
  };
}

const conn = await connect();
const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.log('Usage: node scripts/probe.mjs <mint> [mint...] [--hunt]');
  process.exit(0);
}

for (const t of targets) {
  if (t === '--hunt') continue;
  try {
    const r = await scanMint(t);
    console.log(JSON.stringify(r, null, 2));
  } catch (e) {
    console.log(`ERROR ${t}: ${e.message}`);
  }
}

// Risky-token hunt mode: node scripts/probe.mjs --hunt
if (targets.includes('--hunt')) {
  console.log('\n--- hunting tokens with active mint authority (DexScreener latest profiles) ---');
  const res = await fetch('https://api.dexscreener.com/token-profiles/latest/v1');
  const profiles = await res.json();
  const sol = profiles.filter((p) => p.chainId === 'solana').slice(0, 15);
  for (const p of sol) {
    try {
      const r = await scanMint(p.tokenAddress);
      const risky = r.mintAuthority !== null;
      console.log(`${risky ? 'RISKY ' : 'clean '} ${p.tokenAddress} mintAuth=${r.mintAuthority ?? 'null'} freezeAuth=${r.freezeAuthority ?? 'null'} top10=${r.top10Pct}% meta=${r.metadata ? r.metadata.symbol : 'none'}`);
      if (risky && r.freezeAuthority !== null && r.top10Pct > 50) {
        console.log(`  >>> CANDIDATE: ${p.tokenAddress} (mint+freeze active, top10 ${r.top10Pct}%)`);
      }
    } catch (e) {
      console.log(`skip ${p.tokenAddress}: ${e.message?.slice(0, 60)}`);
    }
  }
}
