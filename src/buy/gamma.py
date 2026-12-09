"""Subnet Ledger Gamma test purchases, written down as receipts.

    python src/buy/gamma.py show            # read-only: services, prices, wallet balance
    python src/buy/gamma.py buy 64 2.00     # mint about $2 of Gamma on SN64 and spend it at Chutes, then use it

Uses the pre-release Bittensor kit (pip install --pre bittensor==11.3.9rc90), whose btcli has
`gamma` and `service` commands. Wallet "buyer" (coldkey) with hotkey "spend" must already exist.

Limits, checked before anything is bought: at most PER_SUBNET_CAP_USD per subnet per run and
RUN_CAP_USD per run. Gamma is non-refundable, so amounts stay small. One request at a time.
Mnemonics and keys are never printed.
"""

import json
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

WALLET = ["-w", "buyer", "-H", "spend"]
PER_SUBNET_CAP_USD = 5.0
RUN_CAP_USD = 10.0
PROMPT = "In two short sentences, explain what a checksum is and why it is useful."
OUT_DIR = os.environ.get("RECEIPT_DIR", "purchases")

SERVICES = {
    64: "Chutes",
    22: "Desearch",
    90: "KubeTEE",
    110: "Green Compute",
    75: "Hippius",
    51: "Lium",
    19: "Blockmachine",
}


def btcli(*args, wallet=False, timeout=300):
    cmd = ["btcli", "--json", "-y", *args] + (WALLET if wallet else [])
    started = time.time()
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
    out = proc.stdout.strip()
    try:
        body = json.loads(out) if out else None
    except json.JSONDecodeError:
        body = out[:4000]
    err = proc.stderr.strip()[-2000:]
    if "mnemonic" in (err or "").lower():
        err = "<stderr hidden: mentioned a mnemonic>"
    return {"cmd": " ".join(a for a in args), "rc": proc.returncode, "secs": round(time.time() - started, 2), "body": body, "stderr": err}


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def save(receipt, name):
    os.makedirs(OUT_DIR, exist_ok=True)
    path = os.path.join(OUT_DIR, f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H%M')}-{name}.json")
    with open(path, "w") as f:
        json.dump(receipt, f, indent=2, default=str)
    print(f"Receipt saved: {path}")
    return path


def coldkey_address():
    with open(os.path.expanduser("~/.bittensor/wallets/buyer/coldkeypub.txt")) as f:
        text = f.read()
    try:
        return json.loads(text).get("ss58Address")
    except json.JSONDecodeError:
        return text.strip()


def show():
    receipt = {"kind": "read-only check", "at": now(), "buyer_coldkey": coldkey_address()}
    receipt["wallet_balance"] = btcli("wallet", "balance", wallet=True)
    receipt["gamma_deposits"] = btcli("gamma", "list", wallet=True)
    receipt["services_list"] = btcli("service", "list")
    receipt["services"] = {}
    for netuid, name in SERVICES.items():
        receipt["services"][name] = {"netuid": netuid, "show": btcli("service", "show", "--netuid", str(netuid), "--schemas")}
    save(receipt, "show")
    print(f"Buyer wallet address: {receipt['buyer_coldkey']}")
    print(json.dumps(receipt["wallet_balance"]["body"], default=str)[:800])
    for name, s in receipt["services"].items():
        body = s["show"]["body"]
        ops = []
        if isinstance(body, dict):
            for op in body.get("operations", []) or []:
                ops.append(op.get("name") or op.get("operation") or str(op)[:60])
        print(f"- {name} (SN{s['netuid']}): rc={s['show']['rc']} ops={ops[:25]}")


def credited(body):
    try:
        return float((body or {}).get("credited_usd", 0))
    except (TypeError, ValueError, AttributeError):
        return 0.0


def find_service_hotkey(netuid):
    res = btcli("service", "show", "--netuid", str(netuid))
    body = res["body"]
    if isinstance(body, dict):
        for key in ("hotkey", "service_hotkey", "hotkey_ss58"):
            if isinstance(body.get(key), str):
                return body[key], res
        pubs = body.get("publishers") or []
        if pubs and isinstance(pubs[0], dict):
            return pubs[0].get("hotkey"), res
    return None, res


def tao_for_usd(netuid, usd):
    """Ask the chain for a quote with a tiny dry run, then scale to the dollar target."""
    probe_tao = 0.01
    res = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", "buyer/spend", "--amount-tao", str(probe_tao), "--dry-run", wallet=True)
    gamma = None
    body = res["body"]

    def dig(node):
        nonlocal gamma
        if isinstance(node, dict):
            for k, v in node.items():
                if k in ("gamma", "quote_gamma", "expected_gamma") and gamma is None:
                    try:
                        gamma = float(v)
                    except (TypeError, ValueError):
                        pass
                dig(v)
        elif isinstance(node, list):
            for v in node:
                dig(v)

    dig(body)
    if not gamma:
        return None, res
    return round(probe_tao * usd / gamma, 6), res


def use_service(netuid, receipt):
    """One ordinary request at each service, paid from the Gamma just spent there."""
    calls = []
    if netuid == 64:
        models = btcli("service", "call", "--netuid", "64", "list-gamma-models")
        calls.append({"step": "list models", **models})
        model = os.environ.get("CHUTES_MODEL")
        if not model and isinstance(models["body"], dict):
            data = models["body"].get("body", models["body"])
            data = data.get("data", data) if isinstance(data, dict) else data
            priced = []
            for m in data if isinstance(data, list) else []:
                p = m.get("pricing") or m.get("price") or {}
                try:
                    total = float(p.get("prompt", p.get("input", 0))) + float(p.get("completion", p.get("output", 0)))
                except (TypeError, ValueError):
                    continue
                if total > 0 and not any(w in m.get("id", "").lower() for w in ("uncensored", "embed", "abliterat")):
                    priced.append((total, m.get("id")))
            priced.sort()
            model = priced[0][1] if priced else None
        if model:
            inputs = json.dumps({"model": model, "max_tokens": 200, "messages": [{"role": "user", "content": PROMPT}]})
            calls.append({"step": f"chat with {model}", **btcli("service", "call", "--netuid", "64", "create-chat-completion", "--inputs", inputs, wallet=True)})
    elif netuid == 90:
        model = os.environ.get("KUBETEE_MODEL", "z-ai/glm-5.3-flash-tee")
        inputs = json.dumps({"model": model, "max_tokens": 200, "messages": [{"role": "user", "content": PROMPT}]})
        calls.append({"step": f"chat with {model}", **btcli("service", "call", "--netuid", "90", "create-chat-completion", "--inputs", inputs, wallet=True)})
    elif netuid == 22:
        inputs = json.dumps({"query": "What is a checksum?", "mode": "fast", "count": 10})
        calls.append({"step": "web search", **btcli("service", "call", "--netuid", "22", "search-api-search-post", "--inputs", inputs, wallet=True)})
    receipt["calls"] = calls
    receipt["balance_at_service_after"] = btcli("service", "balance", "--netuid", str(netuid), wallet=True)


def buy(netuid, usd):
    if usd > PER_SUBNET_CAP_USD:
        sys.exit(f"${usd} is over the ${PER_SUBNET_CAP_USD} per-subnet cap. Nothing bought.")
    receipt = {"kind": "gamma purchase", "service": SERVICES.get(netuid, f"SN{netuid}"), "netuid": netuid, "target_usd": usd, "started": now(), "buyer_coldkey": coldkey_address()}
    receipt["wallet_before"] = btcli("wallet", "balance", wallet=True)
    hotkey, show_res = find_service_hotkey(netuid)
    receipt["service_hotkey"] = hotkey
    if not hotkey:
        receipt["stopped"] = "could not find the service hotkey"
        receipt["service_show"] = show_res
        save(receipt, f"sn{netuid}-stopped")
        sys.exit("Stopped: no service hotkey found. Nothing bought.")
    tao, quote = tao_for_usd(netuid, usd)
    receipt["quote"] = quote
    if not tao:
        save(receipt, f"sn{netuid}-stopped")
        sys.exit("Stopped: could not read a mint quote. Nothing bought.")
    receipt["amount_tao"] = tao
    receipt["balance_at_service_before"] = btcli("service", "balance", "--netuid", str(netuid), wallet=True)
    mint = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", "buyer/spend", "--amount-tao", str(tao), wallet=True)
    receipt["mint"] = mint
    if mint["rc"] != 0:
        save(receipt, f"sn{netuid}-mint-failed")
        sys.exit("Mint failed. See receipt.")
    deposit = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", "buyer/spend")
    receipt["deposit_after_mint"] = deposit
    spend = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", hotkey, "--amount-gamma", "all", wallet=True)
    if spend["rc"] != 0:  # "all" may not be accepted; fall back to the dollar target less 1%
        spend = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", hotkey, "--amount-gamma", f"{usd * 0.99:.2f}", wallet=True)
    receipt["spend"] = spend
    # The service credits the spend after a few finalized blocks.
    for wait in (30, 60, 90):
        time.sleep(wait)
        bal = btcli("service", "balance", "--netuid", str(netuid), wallet=True)
        receipt.setdefault("credit_checks", []).append({"after_secs": wait, **bal})
        if bal["rc"] == 0 and credited(bal["body"]) > 0:
            break
    use_service(netuid, receipt)
    receipt["wallet_after"] = btcli("wallet", "balance", wallet=True)
    receipt["finished"] = now()
    save(receipt, f"sn{netuid}")


def use(netuids):
    """Use credit already at a service: balance, one ordinary request, balance again."""
    for netuid in netuids:
        receipt = {"kind": "use existing credit", "service": SERVICES.get(netuid, f"SN{netuid}"), "netuid": netuid, "started": now()}
        receipt["balance_at_service_before"] = btcli("service", "balance", "--netuid", str(netuid), wallet=True)
        use_service(netuid, receipt)
        time.sleep(30)
        receipt["balance_at_service_30s_later"] = btcli("service", "balance", "--netuid", str(netuid), wallet=True)
        receipt["finished"] = now()
        save(receipt, f"sn{netuid}-use")
        print(f"{receipt['service']}: before {receipt['balance_at_service_before']['body']} after {receipt['balance_at_service_30s_later']['body']}")
        for c in receipt.get("calls", []):
            print(f"  {c['step']}: rc={c['rc']} {c['secs']}s {str(c['body'])[:300] if c['rc'] else ''} {c['stderr'][:300]}")


if __name__ == "__main__":
    if len(sys.argv) < 2 or sys.argv[1] not in ("show", "buy", "use"):
        sys.exit(__doc__)
    if sys.argv[1] == "show":
        show()
    elif sys.argv[1] == "use":
        use([int(n) for n in sys.argv[2:]])
    else:
        total = 0.0
        pairs = sys.argv[2:]
        for i in range(0, len(pairs), 2):
            total += float(pairs[i + 1])
        if total > RUN_CAP_USD:
            sys.exit(f"${total} is over the ${RUN_CAP_USD} run cap. Nothing bought.")
        for i in range(0, len(pairs), 2):
            buy(int(pairs[i]), float(pairs[i + 1]))
