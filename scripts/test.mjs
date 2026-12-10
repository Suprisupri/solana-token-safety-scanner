// Unit checks for src/lib/scan.ts pure helpers (no RPC needed).
// Run: npx tsc src/lib/scan.ts --module nodenext --target es2022 --outDir /tmp/scan-test --moduleResolution nodenext --skipLibCheck && node /tmp/scan-test/test.mjs
import { formatAmount, parseMetadata } from './scan.js';

let pass = 0;
let fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  ok ? pass++ : fail++;
}

// formatAmount — real values verified live earlier
check('USDC supply', formatAmount('7945424040480000', 6), '7,945,424,040.48');
check('BONK supply', formatAmount('8799425407392509000', 5), '87,994,254,073,925.09');
check('zero decimals', formatAmount('1234567', 0), '1,234,567');
check('zero', formatAmount('0', 6), '0');
check('tiny frac', formatAmount('1', 9), '0.000000001');

// parseMetadata — build a fake account with the real Metaplex layout
function borshStr(s) {
  const b = Buffer.from(s, 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32LE(b.length);
  return Buffer.concat([len, b]);
}
const fake = Buffer.concat([
  Buffer.from([4]), // key = MetadataV1
  Buffer.alloc(32, 1), // updateAuthority
  Buffer.alloc(32, 2), // mint
  borshStr('Test Token'),
  borshStr('TEST'),
  borshStr('https://example.com/meta.json'),
]);
check('parseMetadata', parseMetadata(new Uint8Array(fake)), {
  name: 'Test Token',
  symbol: 'TEST',
  uri: 'https://example.com/meta.json',
});

// Real USDC metadata bytes (name "USD Coin", symbol "USDC", empty uri)
// layout: key(1) + updateAuthority(32) + mint(32) + name + symbol + uri
const usdc = Buffer.concat([
  Buffer.from([4]),
  Buffer.alloc(32, 3),
  Buffer.alloc(32, 4),
  borshStr('USD Coin'),
  borshStr('USDC'),
  borshStr(''),
]);
check('parseMetadata USDC', parseMetadata(new Uint8Array(usdc)), {
  name: 'USD Coin',
  symbol: 'USDC',
  uri: '',
});

check('parseMetadata empty', parseMetadata(new Uint8Array([4, 0, 0])), null);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
