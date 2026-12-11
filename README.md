# Solana Token Safety Scanner

Read-only risk check for any SPL token. Paste a mint address and see who
controls it — before you ape in.

Built for the **Superteam Build Station Winter Challenge** (Onchain Data &
Infra track). No wallet, no sign-up, no API keys, no backend — the app talks
directly to public Solana mainnet RPCs from your browser.

## What it checks

| Check | Result |
| --- | --- |
| Mint authority | FAIL if still active — the issuer can mint unlimited new tokens |
| Freeze authority | WARN if still active — the issuer can freeze any holder's tokens |
| Top 10 holders | WARN if > 50% of supply, FAIL if > 80% |
| Supply & decimals | Info |
| On-chain metadata | WARN if no Metaplex metadata found |

Each scan produces a **risk score (0–100)** with a label (Low / Medium /
High Risk) and a one-sentence summary.

## Example tokens

| Token | Mint address |
| --- | --- |
| USDC | `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| BONK | `DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263` |
| ORCA | `orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE` |

- **USDC — 55/100 Medium Risk.** Mint and freeze authorities are active
  (Circle, the issuer). Top-holders data depends on RPC availability.
- **BONK — 100/100 Low Risk.** Both authorities renounced, metadata found.
- **ORCA — 70/100 Medium Risk.** Mint authority still active, freeze
  authority renounced, metadata found.

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:5173.

## Build

```bash
npm run build   # type-check + production build into dist/
npm run preview # serve the production build locally
```

## Deploy (GitHub Pages)

The repo is configured for GitHub Pages via Actions
(`.github/workflows/deploy.yml`). `vite.config.ts` sets
`base: '/solana-token-safety-scanner/'`.

1. Create a repo named `solana-token-safety-scanner` on GitHub (account:
   Suprisupri).
2. Push this project to `main`.
3. In repo Settings → Pages, set Source to **GitHub Actions**.
4. The site deploys automatically on every push to `main`:
   https://Suprisupri.github.io/solana-token-safety-scanner/

## Notes

- **Public RPC rate limits:** `getTokenLargestAccounts` is rate-limited on
  free public endpoints. If holder data is unavailable, the scan still
  completes — that check shows UNKNOWN and is excluded from the score. You
  can paste your own free Solana RPC endpoint in the "Advanced" section of
  the app (stored only in your browser's localStorage). Mint data is read
  with raw `getAccountInfo` and parsed locally, which public RPCs
  rate-limit far less than `getParsedAccountInfo`. Probed 11 Dec 2026:
  from datacenter/cloud IPs the holders query is blocked outright on every
  free public RPC tried (publicnode, mainnet-beta, GenesysGo, BlockPI,
  ExtrNode, Lavender Five, solana.public-rpc.com, Omniatech, Metaplex RPC)
  — retries and endpoint rotation do not help there. A free Helius RPC
  endpoint (free tier, no card required) pasted in Advanced restores it;
  from a home/residential IP the public RPCs usually serve the query fine.
- **Browser `Buffer` gotcha (fixed 11 Dec 2026):** the metadata PDA
  derivation originally used `Buffer.from('metadata')`. `Buffer` is a Node
  global and does not exist in browsers, so metadata silently came back
  null ("Unknown token", −10 score) in the deployed app while Node scripts
  worked fine. It now uses `new TextEncoder().encode('metadata')`, which
  exists in both runtimes.
- **Metadata program ID:** `metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s`
  (verified on-chain and against the official Metaplex package).
- This tool only reads public on-chain data. It is not financial advice.
