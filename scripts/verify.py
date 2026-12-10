#!/usr/bin/env python3
"""Live verification of scanner data via public Solana RPC (curl-like, stdlib only).
Retries with delays because public endpoints rate-limit shared IPs.
Usage: python3 scripts/verify.py [mint ...] [--hunt]
"""
import json, sys, time, urllib.request

RPCS = [
    "https://api.mainnet-beta.solana.com",
    "https://solana-rpc.publicnode.com",
]

def rpc(method, params, tries=6):
    payload = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    last = None
    for i in range(tries):
        url = RPCS[i % len(RPCS)]
        req = urllib.request.Request(url, data=payload, headers={
            "Content-Type": "application/json",
            "User-Agent": "solana-token-safety-scanner/1.0",
        })
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                j = json.load(r)
            if "error" in j:
                raise RuntimeError(j["error"].get("message", j["error"]))
            return j["result"]
        except Exception as e:
            last = e
            print(f"  retry {i+1} {url} {method}: {str(e)[:90]}", flush=True)
            time.sleep(2.5)
    raise last

def scan(address):
    info = rpc("getAccountInfo", [address, {"encoding": "jsonParsed"}])
    parsed = (info.get("value") or {}).get("data", {}).get("parsed", {}).get("info")
    if not parsed:
        raise RuntimeError("not a token mint account")
    dec = parsed["decimals"]
    supply = int(parsed["supply"]) / 10 ** dec
    largest = rpc("getTokenLargestAccounts", [address])
    top10 = largest["value"][:10]
    top10_pct = sum(int(h["amount"]) / 10 ** dec for h in top10) / supply * 100
    return {
        "address": address,
        "supply": round(supply, 2),
        "decimals": dec,
        "mintAuthority": parsed.get("mintAuthority"),
        "freezeAuthority": parsed.get("freezeAuthority"),
        "top10Pct": round(top10_pct, 2),
        "top1Pct": round(int(top10[0]["amount"]) / 10 ** dec / supply * 100, 2) if top10 else 0,
    }

def main():
    args = [a for a in sys.argv[1:] if a != "--hunt"]
    for a in args:
        try:
            print(json.dumps(scan(a), indent=2), flush=True)
        except Exception as e:
            print(f"ERROR {a}: {e}", flush=True)
        time.sleep(1)
    if "--hunt" in sys.argv:
        print("\n--- hunting tokens with active mint authority ---", flush=True)
        req = urllib.request.Request(
            "https://api.dexscreener.com/token-profiles/latest/v1",
            headers={"User-Agent": "solana-token-safety-scanner/1.0"})
        profiles = json.load(urllib.request.urlopen(req, timeout=20))
        sol = [p for p in profiles if p.get("chainId") == "solana"][:15]
        for p in sol:
            addr = p["tokenAddress"]
            try:
                r = scan(addr)
                flag = "RISKY " if r["mintAuthority"] else "clean "
                print(f"{flag} {addr} mint={r['mintAuthority'] or 'null'} freeze={r['freezeAuthority'] or 'null'} top10={r['top10Pct']}% top1={r['top1Pct']}%", flush=True)
                if r["mintAuthority"] and r["freezeAuthority"] and r["top10Pct"] > 50:
                    print(f">>> CANDIDATE {addr}", flush=True)
            except Exception as e:
                print(f"skip {addr}: {str(e)[:70]}", flush=True)
            time.sleep(1)

main()
