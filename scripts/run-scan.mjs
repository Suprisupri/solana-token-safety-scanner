// End-to-end check of the REAL app code path (src/lib/scan.ts -> scanToken).
// Run: npx tsc src/lib/scan.ts --ignoreConfig --module nodenext --target es2022 \
//        --outDir .tmp-scan-test --moduleResolution nodenext --skipLibCheck \
//      && cp scripts/run-scan.mjs .tmp-scan-test/run-scan.mjs \
//      && node .tmp-scan-test/run-scan.mjs
import { scanToken } from './scan.js';

const tokens = [
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', // BONK
  'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE', // ORCA
];

for (const t of tokens) {
  try {
    const r = await scanToken(t);
    console.log(
      JSON.stringify(
        {
          mint: r.mint.slice(0, 8) + '…',
          name: r.metadata ? `${r.metadata.name} (${r.metadata.symbol})` : null,
          supply: r.supply,
          decimals: r.decimals,
          mintAuthority: r.mintAuthority ? r.mintAuthority.slice(0, 8) + '…' : null,
          freezeAuthority: r.freezeAuthority ? r.freezeAuthority.slice(0, 8) + '…' : null,
          top10Pct: r.top10Pct,
          topHolders: r.topHolders ? r.topHolders.length : null,
          score: r.score,
          riskLabel: r.riskLabel,
          checks: r.checks.map((c) => `${c.id}:${c.status}`),
          rpc: r.rpcEndpoint,
        },
        null,
        2,
      ),
    );
  } catch (e) {
    console.log(`ERROR ${t}: ${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 2000));
}
