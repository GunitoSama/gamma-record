"""Subnet Ledger Gamma test purchases, written down as receipts.

    python src/buy/gamma.py show            # read-only: services, prices, wallet balance
    python src/buy/gamma.py buy 64 2.00     # mint about $2 of Gamma on SN64 and spend it at Chutes, then use it

Uses the released Bittensor kit (pip install bittensor==11.3.11), whose btcli has
`gamma` and `service` commands. Wallet "buyer" (coldkey) with hotkey "spend" must already exist;
"hk=<name>" as the first argument uses (and if needed creates) another hotkey of that wallet.

Limits, checked before anything is bought: at most PER_SUBNET_CAP_USD per subnet per run and
RUN_CAP_USD per run. Gamma is non-refundable, so amounts stay small. One request at a time.
Mnemonics and keys are never printed.
"""

import json
import re
import os
import subprocess
import sys
import time
from datetime import datetime, timezone

# Hotkey that holds deposits and signs service calls. "spend" is the usual one; a request line
# can start with "hk=<name>" to use another (e.g. a fresh zero-balance key for a re-test).
# A named hotkey that does not exist yet is created, and its recovery words kept beside it
# inside the encrypted wallet (the workflow re-saves the wallet when it changes).
HOTKEY = os.environ.get("BUYER_HOTKEY", "spend")
WALLET = ["-w", "buyer", "-H", HOTKEY]
PER_SUBNET_CAP_USD = 10.0  # $10 single mint at Chutes approved by Anthony Dec 10 (buy plan C6); keep others small
RUN_CAP_USD = 15.0
PROMPT = "In two short sentences, explain what a checksum is and why it is useful."
OUT_DIR = os.environ.get("RECEIPT_DIR", "purchases")

SERVICES = {
    4: "Targon", 85: "Vidaio", 64: "Chutes", 22: "Desearch", 90: "KubeTEE", 110: "Green Compute", 75: "Hippius", 51: "Lium",
    19: "Blockmachine", 24: "ms.computer", 25: "BringYour", 28: "saygm", 34: "Yugos", 53: "Engy",
    58: "Robotensor", 76: "Ormas", 80: "OpenRoboto", 81: "Reliqua", 91: "Cascade", 94: "Cathedral",
    103: "Terza", 105: "B1M", 117: "EveryFrame", 118: "Ditto", 127: "Zils", 130: "Atlasbox", 67: "Harnyx", 84: "Soren", 134: "Chain Insights", 23: "Trishool", 26: "Pocket", 36: "Weir", 116: "Carbon", 31: "Recall",
}

# Service hotkeys as published on chain (SubtensorModule.Services, runtime 499, read Dec 9 2026).
SERVICE_HOTKEYS = {
    4: "5ERJLYPFSqWb7pv2NF64AnGjz5dL6DmJrsQ9WjiWy7ANrsJ8",  # Targon direct Gamma route (docs.targon.com/guides/how-to-pay, Dec 23)
    19: "5F74XGivtcYHShWybigRAuqFzdUqp4XxwK6G29rsfT6WNBDs", 22: "5CUu1QhvrfyMDBELUPJLt4c7uJFbi7TKqDHkS1Zz41oD4dyP",
    24: "5ELAvsvXL9kU9CMzkFcRiqFjw3QGVgA7MrvEfcHsicv5WvWX", 25: "5CyQFykVpfa9xgZVGgBsiNUpjbo1EihBTSkPvDC1FZbL1wxG",
    28: "5Evgh9QTXJLxYLusVy3tcY5S6Z3GgRSNDb9AzXUchX5dco3P", 34: "5HjBSeeoz52CLfvDWDkzupqrYLHz1oToDPHjdmJjc4TF68LQ",
    51: "5FTVrwEpjvpNeKwczFtYjs62GHKKLHLCdqCThtj2unZouKg1", 53: "5DXSBCCKH5ENuyHFNaAvtaMfbhEEWpjSJB4rzc4mJfsc1uvJ",
    58: "5DsnuvVczKJvrFphbzNnuRhiGhH48co7im1EzzvnWibWBp9S", 64: "5CS3g6nVJM6ouns8n9buN9CzFf2C1YDHVcVGRcxoirKs2xbV",
    75: "5G1Qj93Fy22grpiGKq6BEvqqmS2HVRs3jaEdMhq9absQzs6g", 76: "5CqaQ34dznCVTdrpcxoiTKcSTbZ87x3oSjJh5G1rTERmcCWK",
    80: "5HTwtytUfeUhK4p8NRCGppjUZrhJ5ckoRHeVWEQafg2N1Zo6", 81: "5H47sFL6bGi3xPLzKpHxFqjBnmRZkQh4gk5jzkCeNXn4wdDa",
    90: "5EKtGWqskt8qBqdAZ78pSWRCYRuYmDc5XbwJPDqH1EpiSTEE", 91: "5FcCsoB2R5M55RdrNrvPQv7xmLJRFzs7R7C73UUSxgUCyfsw",
    94: "5FQsFkui1UvS7S7Sf3JAqN9FPCR7RmufSEZTGuVPPN5EDmsN", 103: "5FCSL8R69CXweUjewpoGUpDnYFcFg3Q1J4tQbNHj23SbLgUc",
    105: "5HBSExJPHsaHV3TuohhRi4oajphhVXFyanhWN96Ed3DHHTY4", 110: "5CCf21ieTFDMkVMs9BHe2Tb6ysVDGVHqbgKjU21CURLPq32d",
    117: "5G9K4zDrdcAE8F1MaaZNxLGXuhMApR5ENZGTs2wAEhiptHEf", 118: "5HEouuDaDASnWdqDwYtwQATS5z916W9DyDAtK6WyB2jPRReb",
    127: "5EKrpcqVNWfVfmKiq8v3LRrgb3E3ENBwYzmAziDhMK58gtb5",
    85: "5FR392L6eKrTGwUjQurpxw89YUe7LzKANktDwRKLYYSgwxhb",
    130: "5GvNpzMt4J2MLbNveocrwvj3KLM6zNf6R2DxAVwXhMkjqjE1",
    67: "5Cm4fATsr3S1AUX9WTkwaV1qiYtzPVdRpLWSEDmvvEkoT7Rt",
    23: "5HKsvivbcTKKTJEWQpsQD5Fur8CdyibHwZb8xQzrJw5rM28H",
    84: "5CyAVeE6zUtbQxWD9eeHVVAuHtMgHr9KcCsvibTwWryK1knC",
    31: "5CDZ527X1CiStK1ViGkbC4EjVoouwiGW4ijRKRFfrLpQfftn",  # Recall (rec4ll.com), listed Dec 27
}


def svc(netuid):
    """Arguments that pick the service: its subnet and, where known, its published hotkey."""
    args = ["--netuid", str(netuid)]
    if netuid in SERVICE_HOTKEYS:
        args += ["--service-hotkey", SERVICE_HOTKEYS[netuid]]
    return args


RATE_LIMIT_MARK = "rate limited this source"


# Seconds one btcli command may take. The hourly panel sets BTCLI_TIMEOUT lower (Jan 1: one
# hung call ran the 15-minute job out and the hour lost every receipt). A command that runs out
# of time is stopped and recorded with rc 124, so the other services in the run still finish.
DEFAULT_BTCLI_TIMEOUT = int(os.environ.get("BTCLI_TIMEOUT") or 300)


def btcli(*args, wallet=False, timeout=None):
    timeout = timeout or DEFAULT_BTCLI_TIMEOUT
    cmd = ["btcli", "--json", "-y", *args] + (WALLET if wallet else [])
    started = time.time()
    # The public chain node limits new connections per minute. Hitting that limit is our
    # side, not the service's, so wait and retry instead of logging a false failure.
    for attempt in range(4):
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired:
            print(f"  timed out after {timeout}s: {' '.join(args)[:160]}", flush=True)
            return {"cmd": " ".join(a for a in args), "rc": 124, "secs": round(time.time() - started, 2), "body": None,
                    "stderr": f"no answer within {timeout} seconds; stopped by our script", "timed_out": True}
        if RATE_LIMIT_MARK not in (proc.stdout + proc.stderr):
            break
        time.sleep(60 + 15 * attempt)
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
    receipt.setdefault("buyer_hotkey_name", HOTKEY)
    if HOTKEY != "spend":
        name = f"{name}-hk-{HOTKEY}"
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
        receipt["services"][name] = {"netuid": netuid, "show": btcli("service", "show", *svc(netuid), "--schemas")}
    # Published price lists, saved raw once a day so every price change has a date.
    receipt["price_lists"] = {}
    for netuid, op in ((64, "list-gamma-models"), (28, "list-models"), (53, "list-models"), (90, "list-models"),
                       (118, "list-models"), (127, "get-v1-models"), (117, "list-speech-models")):
        receipt["price_lists"][str(netuid)] = btcli("service", "call", *svc(netuid), op, wallet=True)
    save(receipt, "show")
    print(f"Buyer wallet address: {receipt['buyer_coldkey']}")
    print(json.dumps(receipt["wallet_balance"]["body"], default=str)[:800])
    for name, s in receipt["services"].items():
        body = s["show"]["body"]
        if not isinstance(body, dict):
            print(f"- {name} (SN{s['netuid']}): rc={s['show']['rc']} {s['show']['stderr'][:300]}")
            continue
        ops = [f"{op.get('operation')}[{op.get('auth')}]({','.join(op.get('required') or [])})" for op in body.get("operations", []) or []]
        print(f"- {name} (SN{s['netuid']}): {body.get('description','')[:160]} | pricing={body.get('pricing')} | {len(ops)} ops: {'; '.join(ops[:40])}")


def credited(body):
    try:
        return float((body or {}).get("credited_usd", 0))
    except (TypeError, ValueError, AttributeError):
        return 0.0


def find_service_hotkey(netuid):
    if netuid in SERVICE_HOTKEYS:
        return SERVICE_HOTKEYS[netuid], {"rc": 0, "note": "hotkey from chain list"}
    res = btcli("service", "show", *svc(netuid))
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
    res = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}", "--amount-tao", str(probe_tao), "--dry-run", wallet=True)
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


def cheapest_model(listing):
    """Pick the cheapest priced text model from a service's model list, whatever shape it uses."""
    body = listing.get("body") if isinstance(listing, dict) else None
    data = body.get("body", body) if isinstance(body, dict) else body
    if isinstance(data, dict):
        data = data.get("data") or data.get("models") or []
    priced, first = [], None
    for m in data if isinstance(data, list) else []:
        if not isinstance(m, dict):
            continue
        mid = m.get("id") or m.get("model") or m.get("name")
        if not mid or any(w in str(mid).lower() for w in ("uncensored", "embed", "abliterat", "image", "video", "tts", "whisper", "rerank", "minilm", "sentence-transformers", "bge-", "/e5", "decisionmodels/", "reax-")):
            continue
        # Some lists mark each model's mode (KubeTEE: "chat" or "decisions"); only chat models answer a chat request.
        if m.get("mode") not in (None, "chat"):
            continue
        first = first or mid
        p = m.get("pricing") or m.get("price") or {}
        def num(v):
            if isinstance(v, dict):
                v = v.get("usd", v.get("value"))
            try:
                return float(v)
            except (TypeError, ValueError):
                return None
        a = num(p.get("prompt", p.get("input"))) if isinstance(p, dict) else None
        b = num(p.get("completion", p.get("output"))) if isinstance(p, dict) else None
        if a is not None and b is not None and a + b > 0:
            priced.append((a + b, mid))
    priced.sort()
    return priced[0][1] if priced else first


def chat(netuid, model, label=None):
    inputs = {"max_tokens": int(os.environ.get("CHAT_MAX_TOKENS", "800")), "messages": [{"role": "user", "content": PROMPT}]}
    if model:
        inputs["model"] = model
    return {"step": label or f"chat with {model or 'default model'}", **btcli("service", "call", *svc(netuid), "create-chat-completion", "--inputs", json.dumps(inputs), wallet=True)}


def inner_field(result, *keys):
    """Read a field from a service call's JSON reply, if there is one."""
    body = result.get("body") if isinstance(result, dict) else None
    inner = body.get("body") if isinstance(body, dict) else None
    if isinstance(inner, dict):
        for k in keys:
            if inner.get(k):
                return inner[k]
        for nest in ("pod", "data", "sandbox", "speech"):
            if isinstance(inner.get(nest), dict):
                for k in keys:
                    if inner[nest].get(k):
                        return inner[nest][k]
    return None


def lium_test():
    """Rent the cheapest RTX 4090 for a few minutes, see it start, then stop it. Billed by the second."""
    calls = []
    key_path = "/tmp/lium_test_key"
    if not os.path.exists(key_path):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key_path], check=True)
    pub = open(key_path + ".pub").read().strip()
    spec = {"pod_name": f"subnetledger-{int(time.time())}", "user_public_key": pub, "gpu_type": "RTX4090", "gpu_count": 1,
            "max_price_per_gpu_hour": 0.8, "termination_hours": 1, "Idempotency-Key": f"sl-{int(time.time())}"}
    calls.append({"step": "quote (dry run)", **btcli("service", "call", *svc(51), "rent-by-spec", "--inputs", json.dumps({**spec, "dry_run": True}), wallet=True)})
    started = time.time()
    rented = btcli("service", "call", *svc(51), "rent-by-spec", "--inputs", json.dumps(spec), wallet=True)
    calls.append({"step": "rent", **rented})
    pod = inner_field(rented, "id", "pod_id", "uuid")
    if not pod:
        listed = btcli("service", "call", *svc(51), "my-rentals", wallet=True)
        calls.append({"step": "my rentals", **listed})
        return calls
    try:
        for _ in range(24):  # up to about 6 minutes to start
            time.sleep(15)
            got = btcli("service", "call", *svc(51), "get-pod-by-id", "--inputs", json.dumps({"id": pod}), wallet=True)
            status = str(inner_field(got, "status", "state") or "")
            calls.append({"step": f"check pod at {int(time.time() - started)} s: {status}", "rc": got["rc"], "secs": got["secs"], "body": got["body"] if not status else {"status": status}, "stderr": got["stderr"]})
            if status.upper() in ("RUNNING", "READY", "ACTIVE") or status.upper().startswith("FAIL"):
                break
    finally:
        calls.append({"step": "stop pod", **btcli("service", "call", *svc(51), "delete-pod", "--inputs", json.dumps({"id": pod, "reason": "short billing test", "feedback_text": "Short billing test by Subnet Ledger; pod worked."}), wallet=True)})
    return calls


def use_service(netuid, receipt, repeats=1, model_override=None):
    """Ordinary requests at a service, paid from the Gamma credit there. One at a time."""
    calls = []
    if netuid in (64, 28, 53, 90, 118, 23):  # chat services with a model list
        op = "list-gamma-models" if netuid == 64 else "list-models"
        listing = btcli("service", "call", *svc(netuid), op, wallet=True)
        calls.append({"step": "list models", "rc": listing["rc"], "secs": listing["secs"], "stderr": listing["stderr"]})
        model = model_override or cheapest_model(listing)
        if netuid == 90 and not model:
            model = "z-ai/glm-5.3-flash-tee"
        if netuid == 23 and not model:
            model = "glm-5.4-abliterated-tee"  # Trishool renamed its model Dec 24 and Dec 25 (was glm-5.3-uncensored, then glm-5.3-abliterated-tee); the picker skips "uncensored" names
        for i in range(repeats):
            got = chat(netuid, model, f"chat {i + 1} with {model or 'default model'}")
            calls.append(got)
            # A service that renamed its models rejects the old name before anything is sent or charged,
            # and names the ones it takes ("takes 'model' as A|B"). Switch to the first and try once more.
            named = re.search(r"takes 'model' as ([\w./:-]+)", got.get("stderr") or "") if got.get("rc") else None
            if named and named.group(1) != model:
                model = named.group(1)
                calls.append(chat(netuid, model, f"chat {i + 1} again with {model} (the name the service asked for)"))
            time.sleep(2)
    elif netuid == 34:  # Yugos picks the model itself
        for i in range(repeats):
            calls.append(chat(34, "yugos", f"chat {i + 1} (auto model)"))
            time.sleep(2)
    elif netuid == 22:
        queries = ["What is a checksum?", "How does TCP detect corrupted packets?", "What is a Merkle tree used for?"]
        for i in range(repeats):
            inputs = json.dumps({"query": queries[i % len(queries)], "mode": "fast", "count": 10})
            calls.append({"step": f"web search {i + 1}", **btcli("service", "call", *svc(22), "search-api-search-post", "--inputs", inputs, wallet=True)})
            time.sleep(2)
    elif netuid == 19:
        for i in range(repeats):
            inputs = json.dumps({"jsonrpc": "2.0", "method": "system_health", "params": [], "id": i + 1})
            calls.append({"step": f"rpc system_health {i + 1}", **btcli("service", "call", *svc(19), "json-rpc-request", "--inputs", inputs, wallet=True)})
            time.sleep(2)
    elif netuid == 91:
        history = [100 + (i % 7) * 3 + i * 0.5 for i in range(60)]  # a simple weekly-pattern series
        inputs = json.dumps({"mode": "route", "series": [{"values": history, "freq": "D"}], "horizon": 7})
        calls.append({"step": "7-day forecast", **btcli("service", "call", *svc(91), "run-forecast", "--inputs", inputs, wallet=True)})
    elif netuid == 24:
        key = f"subnetledger-{int(time.time())}"
        made = btcli("service", "call", *svc(24), "create-sandbox", "--inputs", json.dumps({"Idempotency-Key": key, "ttl_seconds": 300}), wallet=True)
        calls.append({"step": "create sandbox", **made})
        sid = None
        try:
            inner = made["body"].get("body", {})
            sid = inner.get("id") or inner.get("sandbox_id")
        except AttributeError:
            pass
        if sid:
            calls.append({"step": "run a command", **btcli("service", "call", *svc(24), "exec-command", "--inputs", json.dumps({"sandbox_id": sid, "cmd": "echo hello && uname -a"}), wallet=True)})
            calls.append({"step": "delete sandbox", **btcli("service", "call", *svc(24), "delete-sandbox", "--inputs", json.dumps({"sandbox_id": sid}), wallet=True)})
    elif netuid == 51:
        calls += lium_test()
    elif netuid == 75:
        name = f"subnetledger-{int(time.time())}"
        calls.append({"step": "create storage token", **btcli("service", "call", *svc(75), "objectstore-master-tokens-create", "--inputs", json.dumps({"name": name}), wallet=True)})
        calls.append({"step": "create bucket", **btcli("service", "call", *svc(75), "objectstore-buckets-create", "--inputs", json.dumps({"name": name}), wallet=True)})
        with open("/tmp/sl-test.txt", "w") as f:
            f.write("Subnet Ledger storage test\n")
        calls.append({"step": "upload a small file", **btcli("service", "call", *svc(75), "objectstore-buckets-objects-create", "--inputs", json.dumps({"name": name, "key": "test.txt"}), "--file", "file=/tmp/sl-test.txt", wallet=True)})
        calls.append({"step": "list objects", **btcli("service", "call", *svc(75), "objectstore-buckets-objects-retrieve", "--inputs", json.dumps({"name": name}), wallet=True)})
        calls.append({"step": "delete file", **btcli("service", "call", *svc(75), "objectstore-buckets-objects-destroy", "--inputs", json.dumps({"name": name, "key": "test.txt"}), wallet=True)})
        calls.append({"step": "delete bucket", **btcli("service", "call", *svc(75), "objectstore-buckets-destroy", "--inputs", json.dumps({"name": name}), wallet=True)})
    elif netuid == 94:
        key = f"subnetledger-{int(time.time())}"
        made = btcli("service", "call", *svc(94), "create-sandbox-v1-sandboxes-post", "--inputs", json.dumps({"Idempotency-Key": key, "required_hardware": "amd_sev_snp", "template": "sealed-1x2", "lifetime_seconds": 300, "max_spend_usd": 0.01}), wallet=True)
        calls.append({"step": "create confidential sandbox", **made})
        sid = inner_field(made, "id", "sandbox_id")
        if sid:
            time.sleep(10)
            calls.append({"step": "run a command", **btcli("service", "call", *svc(94), "exec-sandbox-v1-sandboxes-sandbox-id-exec-post", "--inputs", json.dumps({"sandbox_id": sid, "Idempotency-Key": key + "-x"}), "--body", json.dumps({"command": ["sh", "-c", "echo hello && uname -a"]}), wallet=True)})
            calls.append({"step": "delete sandbox", **btcli("service", "call", *svc(94), "delete-sandbox-v1-sandboxes-sandbox-id-delete", "--inputs", json.dumps({"sandbox_id": sid, "Idempotency-Key": key + "-d"}), wallet=True)})
    elif netuid == 117:
        models = btcli("service", "call", *svc(117), "list-speech-models", wallet=True)
        calls.append({"step": "list speech models", "rc": models["rc"], "body": models["body"], "stderr": models["stderr"]})
        model = None
        body = models["body"].get("body") if isinstance(models["body"], dict) else None
        items = body.get("data", body.get("models", body)) if isinstance(body, dict) else body
        if isinstance(items, list) and items:
            first = items[0]
            model = first.get("id") or first.get("model") if isinstance(first, dict) else first
        if model:
            text = "This is a short test from Subnet Ledger."
            calls.append({"step": "quote speech", **btcli("service", "call", *svc(117), "quote-speech", "--inputs", json.dumps({"model": model, "text": text}), wallet=True)})
            made = btcli("service", "call", *svc(117), "create-speech", "--inputs", json.dumps({"model": model, "text": text}), wallet=True)
            calls.append({"step": f"create speech with {model}", **made})
            sid = inner_field(made, "id")
            for _ in range(6):
                if not sid:
                    break
                time.sleep(10)
                got = btcli("service", "call", *svc(117), "get-speech", "--inputs", json.dumps({"id": sid}), wallet=True)
                calls.append({"step": "check speech", **got})
                if '"completed"' in json.dumps(got["body"]) or '"succeeded"' in json.dumps(got["body"]) or '"done"' in json.dumps(got["body"]):
                    break
    elif netuid == 84:  # Soren text to speech (Gamma on Dec 22): cheapest listed model, first voice
        voices = btcli("service", "call", *svc(84), "list-voices", wallet=True)
        calls.append({"step": "list voices", "rc": voices["rc"], "body": voices["body"], "stderr": voices["stderr"]})
        vb = voices["body"].get("body") if isinstance(voices["body"], dict) else None
        vl = vb.get("voices") if isinstance(vb, dict) else None
        voice = vl[0].get("id") if isinstance(vl, list) and vl and isinstance(vl[0], dict) else None
        text = "This is a short test from Subnet Ledger. It checks that speech bought with Gamma arrives and is billed by the character."
        if voice:
            for i in range(repeats):
                made = btcli("service", "call", *svc(84), "create-speech", "--inputs",
                             json.dumps({"model": "eleven_flash_v2", "input": text, "voice": voice}), wallet=True)
                body = made.get("body")
                if isinstance(body, dict) and isinstance(body.get("body"), str) and len(body["body"]) > 600:
                    body = {**body, "body": f"<{len(body['body'])} characters of audio, cut>"}
                calls.append({"step": f"speech {i + 1} ({len(text)} chars, eleven_flash_v2 $0.02/1K = ${len(text) * 0.00002:.5f})",
                              **{**made, "body": body}})
                time.sleep(2)
    elif netuid == 85:
        calls.append({"step": "price list", **btcli("service", "call", *svc(85), "get-pricing", wallet=True)})
        calls.append({"step": "estimate 10 s compression", **btcli("service", "call", *svc(85), "estimate-cost", "--inputs", json.dumps({"operation": "compression", "duration_seconds": 10}), wallet=True)})
        key = f"subnetledger-{int(time.time())}"
        source = {"video_url": TEST_VIDEO}
        # Our own 10 s test clip, sent through Vidaio's upload route, so
        # the test never depends on a third-party host letting Vidaio download from it.
        # (A synthetic test pattern with a tone, made with ffmpeg and kept in test/fixtures.)
        clip = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "test", "fixtures", "sl-test-clip.mp4")
        if os.path.exists(clip):
            size = os.path.getsize(clip)
            up = btcli("service", "call", *svc(85), "create-upload", "--inputs", json.dumps({"size_bytes": size, "content_type": "video/mp4"}), wallet=True)
            calls.append({"step": f"create upload ({size} bytes)", **up})
            put_url = inner_field(up, "put_url")
            upload_id = inner_field(up, "upload_id", "id")
            headers = (up["body"] or {}).get("body", {}).get("headers") if isinstance(up["body"], dict) else None
            if put_url and upload_id:
                cmd = ["curl", "-sS", "-o", "/dev/null", "-w", "%{http_code}", "-X", "PUT", "--upload-file", clip]
                for hk, hv in (headers or {"Content-Type": "video/mp4"}).items():
                    cmd += ["-H", f"{hk}: {hv}"]
                sent = subprocess.run(cmd + [put_url], capture_output=True, text=True, timeout=120)
                calls.append({"step": "send the clip", "rc": sent.returncode, "secs": None, "body": {"http": sent.stdout.strip()}, "stderr": sent.stderr[-300:]})
                if sent.returncode == 0 and sent.stdout.strip().startswith("2"):
                    source = {"upload_id": upload_id}
        made = btcli("service", "call", *svc(85), "start-compression", "--inputs", json.dumps({"Idempotency-Key": key, **source, "codec": "h264", "compression_type": "Medium", "tier": "Standard"}), wallet=True)
        calls.append({"step": "start compression of a 10 s clip", **made})
        tid = inner_field(made, "task_id", "id")
        for i in range(18):
            if not tid:
                break
            time.sleep(10)
            got = btcli("service", "call", *svc(85), "get-compression", "--inputs", json.dumps({"task_id": tid}), wallet=True)
            status = str(inner_field(got, "status") or "")
            calls.append({"step": f"check job at {(i + 1) * 10} s: {status}", **got})
            if status.lower() in ("completed", "failed", "cancelled"):
                break
        if tid:
            calls.append({"step": "fetch result", **btcli("service", "call", *svc(85), "get-compression-result", "--inputs", json.dumps({"task_id": tid}), wallet=True)})
    elif netuid == 105:  # Beam: the cheapest ordinary request is one telemetry read ($0.0005 listed)
        calls.append({"step": "price list", **btcli("service", "call", *svc(105), "pricing", wallet=True)})
        calls.append({"step": "network telemetry snapshot", **btcli("service", "call", *svc(105), "network", wallet=True)})
    elif netuid == 67:
        # Harnyx Research: one cited web-research task ($0.10 when completed, $0 if failed), then poll.
        shown = btcli("service", "show", *svc(67), "--schemas")
        ops = (shown.get("body") or {}).get("operations") or [] if isinstance(shown.get("body"), dict) else []
        calls.append({"step": "service listing", "rc": shown["rc"], "ops": [(o.get("operation"), o.get("method"), o.get("auth"), o.get("required")) for o in ops]})
        create = next((o["operation"] for o in ops if o.get("method") == "POST" and "research" in o.get("operation", "")), None)
        get = next((o["operation"] for o in ops if o.get("method") == "GET" and "research" in o.get("operation", "") and o.get("required")), None)
        if create:
            inputs = {"input": "What is a Merkle tree and what is it used for in blockchains? Cite three sources.", "Idempotency-Key": f"sl-67-{int(time.time())}"}
            made = btcli("service", "call", *svc(67), create, "--inputs", json.dumps(inputs), wallet=True)
            calls.append({"step": "create research task", **made})
            body = (made.get("body") or {}).get("body") if isinstance(made.get("body"), dict) else None
            tid = (body or {}).get("id") if isinstance(body, dict) else None
            if tid and get:
                key = next(iter(o["required"] for o in ops if o["operation"] == get))[0]
                for _ in range(40):
                    time.sleep(15)
                    got = btcli("service", "call", *svc(67), get, "--inputs", json.dumps({key: tid}), wallet=True)
                    b = (got.get("body") or {}).get("body") if isinstance(got.get("body"), dict) else {}
                    if isinstance(b, dict) and b.get("status") in ("completed", "failed"):
                        calls.append({"step": "research result", **got})
                        break
                else:
                    calls.append({"step": "research result (timed out polling)", **got})
    elif netuid == 127:
        calls.append({"step": "list models", **btcli("service", "call", *svc(127), "get-v1-models", wallet=True)})
        inputs = {"model": "zils-shared", "state": {"service": "a GPU rental", "uptime_last_30_days": 0.997, "price_per_hour_usd": 0.5, "refund_policy": "none"},
                  "questions": {"reliable": {"type": "noul", "instructions": "Is this service reliable enough for a one-hour batch job?"}}}
        calls.append({"step": "ask a yes/no question", **btcli("service", "call", *svc(127), "post-v1-systemone", "--inputs", json.dumps(inputs), wallet=True)})
    elif netuid == 31:  # Recall: one embedding ($0.00002 listed), the cheapest ordinary request
        for i in range(repeats):
            inputs = json.dumps({"text": "A checksum is a short value computed from data to detect errors."})
            calls.append({"step": f"embed text {i + 1}", **btcli("service", "call", *svc(31), "embed-text", "--inputs", inputs, wallet=True)})
            time.sleep(2)
    receipt["calls"] = calls
    receipt["balance_at_service_after"] = btcli("service", "balance", *svc(netuid), wallet=True)


# Spend flags a service's own listing asks for (Vidaio: "--proxy-for self").
SPEND_EXTRA = {85: ["--proxy-for", "self"]}  # (our kit rejects "all" with this flag; buy() then spends without it)

# A short public test clip (Big Buck Bunny, CC BY 3.0, Blender Foundation), 10 s, 1 MB.
TEST_VIDEO = "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4"


# HOLD (Dec 30, 2026): the Bittensor chain was halted at 06:22 UTC after a suspected attack. No mint, spend of new
# Gamma or transfer runs until Opentensor gives an official all-clear after the restart and this is set back to False.
# Service calls on credit already loaded keep running.
MINT_HOLD = False
MINT_HOLD_REASON = "Bittensor chain halted Dec 30 06:22 UTC (suspected attack); buying held until the official all-clear"


def held(kind, netuid, usd):
    """Write a receipt saying the buy was held, and return True, when MINT_HOLD is on."""
    if not MINT_HOLD:
        return False
    save({"kind": f"{kind} held", "netuid": netuid, "target_usd": usd, "at": now(), "reason": MINT_HOLD_REASON}, f"sn{netuid}-held")
    print(f"HELD: {kind} on SN{netuid} for ${usd}: {MINT_HOLD_REASON}")
    return True


def buy(netuid, usd):
    if held("gamma purchase", netuid, usd):
        return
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
    receipt["balance_at_service_before"] = btcli("service", "balance", *svc(netuid), wallet=True)
    mint = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}", "--amount-tao", str(tao), wallet=True)
    receipt["mint"] = mint
    if mint["rc"] != 0:
        save(receipt, f"sn{netuid}-mint-failed")
        sys.exit("Mint failed. See receipt.")
    deposit = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}")
    receipt["deposit_after_mint"] = deposit
    extra = SPEND_EXTRA.get(netuid, [])
    spend = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", hotkey, "--amount-gamma", "all", *extra, wallet=True)
    if spend["rc"] != 0 and extra:  # the flag a service asks for may be unknown to this kit
        receipt["spend_with_service_flags"] = spend
        spend = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", hotkey, "--amount-gamma", "all", wallet=True)
    if spend["rc"] != 0:  # "all" may not be accepted; fall back to the dollar target less 1%
        spend = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", hotkey, "--amount-gamma", f"{usd * 0.99:.2f}", wallet=True)
    receipt["spend"] = spend
    # The service credits the spend after a few finalized blocks. Check about every 5 seconds
    # from the moment the spend returns, for up to 10 minutes, until the credited total rises
    # above what it was before the buy, so the receipt shows when the credit really appeared.
    before_bal = receipt["balance_at_service_before"]
    before_credit = credited(before_bal["body"]) if before_bal.get("rc") == 0 else 0.0
    receipt["credit_before_usd"] = before_credit
    spend_done = time.time()
    receipt["spend_returned_at"] = now()
    while time.time() - spend_done < 600:
        t_check = time.time()
        bal = btcli("service", "balance", *svc(netuid), wallet=True)
        receipt.setdefault("credit_checks", []).append({"after_secs": round(time.time() - spend_done, 1), "at": now(), **bal})
        if bal["rc"] == 0 and credited(bal["body"]) > before_credit + 1e-9:
            receipt["credit_seen_after_secs"] = round(time.time() - spend_done, 1)
            break
        time.sleep(max(0.0, 5 - (time.time() - t_check)))  # one balance call takes about 5 s itself
    use_service(netuid, receipt)
    receipt["wallet_after"] = btcli("wallet", "balance", wallet=True)
    receipt["finished"] = now()
    save(receipt, f"sn{netuid}")


def use(targets):
    """Use credit already at a service: balance, ordinary requests, balance again. "64x5" = 5 requests.
    Several services run side by side (each service still gets one request at a time), and all
    share one 30-second wait before the second balance reading, so an hourly panel stays short."""
    from concurrent.futures import ThreadPoolExecutor

    def guarded(fn, arg):
        try:
            return fn(arg)
        except Exception as exc:  # one service failing must not stop the rest of the panel
            print(f"::warning::panel item failed: {exc}")
            return None

    # PANEL_PARALLEL services side by side (default 5; 8 once hit the chain node's per-minute connection limit): the panel spends most of its time waiting
    # on the network, and a shorter run costs fewer Actions minutes. Chain-node 429s are retried.
    with ThreadPoolExecutor(max_workers=int(os.environ.get("PANEL_PARALLEL") or 5)) as pool:
        receipts = [r for r in pool.map(lambda t: guarded(use_requests, t), targets) if r]
        time.sleep(30)
        list(pool.map(lambda r: guarded(use_finish, r), receipts))


def use_requests(target):
    target, _, model_override = str(target).partition("@")
    netuid, _, rep = target.partition("x")
    netuid, repeats = int(netuid), int(rep or 1)
    receipt = {"kind": "use existing credit", "service": SERVICES.get(netuid, f"SN{netuid}"), "netuid": netuid, "started": now()}
    receipt["balance_at_service_before"] = btcli("service", "balance", *svc(netuid), wallet=True)
    use_service(netuid, receipt, repeats, model_override or None)
    receipt["requests_done"] = now()
    return receipt


def use_finish(receipt):
    netuid = receipt["netuid"]
    receipt["balance_at_service_30s_later"] = btcli("service", "balance", *svc(netuid), wallet=True)
    receipt["finished"] = now()
    save(receipt, f"sn{netuid}-use")
    lines = [f"{receipt['service']}: before {receipt['balance_at_service_before']['body']} after {receipt['balance_at_service_30s_later']['body']}"]
    for c in receipt.get("calls", []):
        lines.append(f"  {c['step']}: rc={c['rc']} {c.get('secs')}s {str(c.get('body'))[:300] if c['rc'] else ''} {(c.get('stderr') or '')[:300]}")
    print("\n".join(lines), flush=True)


# Weekly real-sized jobs (buy plan v2 Part B). The text job is the same at every model service:
# 100 summaries of 12 KB windows of a fixed corpus of open licence texts (test/fixtures), each
# window starting at a different place so no two prompts share a prefix. About 3,000 tokens in
# per request, so roughly 300,000 tokens in plus the answers: a small real customer's batch.
JOB_WINDOW = 12000
JOB_INSTRUCTION = "Summarise the following licence excerpt for a busy engineer in 5 short bullet points. Excerpt:\n\n"
SEARCH_TERMS = ["checksum", "Merkle tree", "TCP retransmission", "consistent hashing", "Bloom filter", "Raft consensus", "Paxos", "vector clock",
    "CRDT", "B-tree", "LSM tree", "write-ahead log", "two-phase commit", "gossip protocol", "erasure coding", "Reed-Solomon code",
    "SHA-256", "BLAKE2", "Ed25519", "sr25519", "Schnorr signature", "elliptic curve", "zero-knowledge proof", "zk-SNARK", "Byzantine fault tolerance",
    "proof of stake", "proof of work", "slashing", "validator", "mempool", "MEV", "front-running", "AMM liquidity pool", "constant product formula",
    "impermanent loss", "stablecoin", "oracle problem", "rollup", "optimistic rollup", "data availability", "sharding", "light client",
    "WebAssembly", "Substrate framework", "Polkadot parachain", "Bittensor subnet", "Yuma consensus", "dTAO", "alpha token", "emission schedule",
    "GPU rental", "CUDA", "tensor cores", "FP8 training", "mixture of experts", "KV cache", "speculative decoding", "quantization", "LoRA",
    "RLHF", "DPO", "context window", "retrieval augmented generation", "embedding model", "vector database", "HNSW index", "cosine similarity",
    "tokenizer", "BPE", "attention mechanism", "transformer", "diffusion model", "video codec AV1", "H.264", "HEVC", "speech to text", "diarization",
    "text to speech", "OCR", "object storage", "S3 API", "CDN", "edge caching", "rate limiting", "exponential backoff", "idempotency key",
    "webhook signature", "OAuth 2.0 PKCE", "JWT", "TLS 1.3", "certificate transparency", "DNS over HTTPS", "BGP", "anycast", "QUIC", "HTTP/3",
    "gRPC", "OpenAPI", "JSON Schema"]


def _job_record(res):
    body = res.get("body") if isinstance(res.get("body"), dict) else {}
    inner = body.get("body") if isinstance(body.get("body"), dict) else {}
    usage = inner.get("usage") if isinstance(inner, dict) else None
    content = refusal = None
    try:
        content = inner["choices"][0]["message"].get("content")
        refusal = inner["choices"][0]["message"].get("refusal")  # e.g. saygm/Claude safety block, Dec 21
    except (KeyError, IndexError, TypeError):
        pass
    return {"rc": res["rc"], "secs": res["secs"], "status": body.get("status"), "usage": usage,
            "answered": bool(content), "refusal": (refusal or None) and str(refusal)[:300],
            "error": (res.get("stderr") or "")[:1200] if res["rc"] else None}


JOB_MAX_TOKENS = int(os.environ.get("JOB_MAX_TOKENS", "3000"))  # 1,200 left reasoning models without answer text (Dec 14)


def job_text(netuid, n=100, cap=None, only=None):
    """only: window indexes (out of n) to send, for re-running single requests of a weekly job."""
    cap = cap or JOB_MAX_TOKENS
    corpus_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "test", "fixtures", "license-corpus.txt")
    corpus = open(corpus_path).read()
    receipt = {"kind": "weekly text job", "service": SERVICES.get(netuid, f"SN{netuid}"), "netuid": netuid, "started": now(), "requests": n,
               "window_chars": JOB_WINDOW, "max_tokens": cap}
    receipt["balance_before"] = btcli("service", "balance", *svc(netuid), wallet=True)
    if netuid == 34:
        model = "yugos"
    else:
        op = "list-gamma-models" if netuid == 64 else "list-models"
        model = cheapest_model(btcli("service", "call", *svc(netuid), op, wallet=True))
        if netuid == 90 and not model:
            model = "z-ai/glm-5.3-flash-tee"
    receipt["model"] = model
    step = max(1, (len(corpus) - JOB_WINDOW) // n)
    records = []
    for i in (only if only else range(n)):
        text = corpus[i * step:i * step + JOB_WINDOW]
        inputs = {"max_tokens": cap, "messages": [{"role": "user", "content": JOB_INSTRUCTION + text}]}
        if model:
            inputs["model"] = model
        res = btcli("service", "call", *svc(netuid), "create-chat-completion", "--inputs", json.dumps(inputs), wallet=True)
        rec = _job_record(res)
        rec["window"] = i
        if i < 2 or not rec["answered"] or only:
            rec["raw"] = res.get("body")  # keep the full reply for every unanswered request (finish_reason, usage, errors)
        records.append(rec)
        if res["rc"] and ("402" in (res.get("stderr") or "") or "insufficient" in (res.get("stderr") or "").lower()):
            receipt["stopped"] = f"out of credit after {i + 1} requests"
            break
        time.sleep(1)
    time.sleep(30)
    receipt["balance_after_30s"] = btcli("service", "balance", *svc(netuid), wallet=True)
    receipt["records"] = records
    ok = [r for r in records if r["rc"] == 0 and r["answered"]]
    tok_in = sum(int((r.get("usage") or {}).get("prompt_tokens") or 0) for r in records)
    tok_out = sum(int((r.get("usage") or {}).get("completion_tokens") or 0) for r in records)
    secs = sorted(r["secs"] for r in ok) or [0]
    before = remaining((receipt["balance_before"] or {}).get("body"))
    after = remaining((receipt["balance_after_30s"] or {}).get("body"))
    receipt["summary"] = {"sent": len(records), "answered": len(ok), "failed": len(records) - len(ok),
                          "refused_by_model": sum(1 for r in records if r.get("refusal")), "tokens_in": tok_in, "tokens_out": tok_out,
                          "median_secs": secs[len(secs) // 2], "charged_usd": round(before - after, 6) if before is not None and after is not None else None}
    receipt["finished"] = now()
    receipt["balance_after_120s"] = (time.sleep(90), btcli("service", "balance", *svc(netuid), wallet=True))[1]
    if only:
        receipt["only_windows"] = only
    save(receipt, f"sn{netuid}-rerun-{len(only)}x{cap}" if only else f"sn{netuid}-weekly-text" if n >= 100 else f"sn{netuid}-text-check-{n}x{cap}")
    print(f"{receipt['service']} ({model}): {json.dumps(receipt['summary'])}", flush=True)


def job_search(n=100):
    receipt = {"kind": "weekly search job", "service": "Desearch", "netuid": 22, "started": now(), "searches": n}
    receipt["balance_before"] = btcli("service", "balance", *svc(22), wallet=True)
    records = []
    for i in range(n):
        q = f"What is {SEARCH_TERMS[i % len(SEARCH_TERMS)]} and how does it work?"
        res = btcli("service", "call", *svc(22), "search-api-search-post", "--inputs", json.dumps({"query": q, "mode": "fast", "count": 10}), wallet=True)
        body = res.get("body") if isinstance(res.get("body"), dict) else {}
        inner = body.get("body")
        n_results = None
        if isinstance(inner, dict):
            for k in ("results", "data", "organic_results", "items"):
                if isinstance(inner.get(k), list):
                    n_results = len(inner[k])
                    break
        elif isinstance(inner, list):
            n_results = len(inner)
        records.append({"q": q, "rc": res["rc"], "secs": res["secs"], "status": body.get("status"), "results": n_results,
                        "error": (res.get("stderr") or "")[:300] if res["rc"] else None, **({"raw": inner} if i < 2 else {})})
        time.sleep(1)
    time.sleep(60)  # Desearch credits and charges show with a delay
    receipt["balance_after_60s"] = btcli("service", "balance", *svc(22), wallet=True)
    receipt["records"] = records
    ok = [r for r in records if r["rc"] == 0]
    secs = sorted(r["secs"] for r in ok) or [0]
    before = remaining((receipt["balance_before"] or {}).get("body"))
    after = remaining((receipt["balance_after_60s"] or {}).get("body"))
    receipt["summary"] = {"sent": len(records), "ok": len(ok), "failed": len(records) - len(ok), "median_secs": secs[len(secs) // 2],
                          "empty_results": sum(1 for r in ok if r["results"] == 0),
                          "charged_usd": round(before - after, 6) if before is not None and after is not None else None}
    receipt["finished"] = now()
    save(receipt, "sn22-weekly-search")
    print(f"Desearch: {json.dumps(receipt['summary'])}", flush=True)


def job(kind, args):
    from concurrent.futures import ThreadPoolExecutor
    if kind == "search":
        job_search(int(args[0]) if args else 100)
        return
    # Each arg is a netuid, or netuid:requests:answer_cap for a smaller check run (e.g. 34:5:1200).
    # netuid:requests:cap:i/j/k re-sends only windows i, j, k of a requests-sized job.
    specs = []
    for a in args:
        parts = a.split(":")
        spec = [int(x) for x in parts[:3]]
        if len(parts) > 3:
            spec += [None] * (3 - len(spec)) + [[int(x) for x in parts[3].split("/")]]
        specs.append(spec)
    with ThreadPoolExecutor(max_workers=3) as pool:
        for fut in [pool.submit(job_text, *spec) for spec in specs]:
            try:
                fut.result()
            except Exception as exc:
                print(f"::warning::weekly job failed: {exc}")


def remaining(body):
    """Dollars left at a service, whatever the field is called there."""
    if not isinstance(body, dict):
        return None
    for key in ("remaining_usd", "balance_usd"):
        if body.get(key) is not None:
            try:
                return float(body[key])
            except (TypeError, ValueError):
                pass
    try:
        return float(body.get("credited_usd", 0)) - float(body.get("used_usd", 0)) - float(body.get("reserved_usd", 0) or 0)
    except (TypeError, ValueError):
        return None


# Automatic top-ups (buy plan v2): when credit at a service falls below the floor, buy one
# top-up. Credit held stays within the plan's limits ($25 Chutes and Lium, $2.50 at services
# that have delivered for less than two weeks). The wallet balance is the hard budget: it only
# holds what Anthony sends.
TOPUP_FLOOR_USD = 0.50
TOPUP_USD = {64: 10.0, 51: 10.0}
TOPUP_DEFAULT_USD = 2.50
MIN_WALLET_TAO = 0.01


def wallet_tao():
    body = btcli("wallet", "balance", wallet=True)["body"]
    try:
        return float(body["free_tao"])
    except (TypeError, KeyError, ValueError):
        return None


def topup(netuids):
    spent = 0.0
    receipt = {"kind": "top-up check", "at": now(), "items": []}
    for netuid in netuids:
        bal = btcli("service", "balance", *svc(netuid), wallet=True)
        left = remaining(bal["body"]) if bal["rc"] == 0 else None
        item = {"netuid": netuid, "remaining_usd": left}
        receipt["items"].append(item)
        if left is None or left >= TOPUP_FLOOR_USD:
            continue
        usd = TOPUP_USD.get(netuid, TOPUP_DEFAULT_USD)
        if spent + usd > RUN_CAP_USD:
            item["skipped"] = "run cap reached; next day"
            continue
        tao = wallet_tao()
        item["wallet_tao"] = tao
        if tao is not None and tao < MIN_WALLET_TAO:
            item["skipped"] = "buyer wallet low"
            print(f"::warning::Buyer wallet low ({tao} TAO): top-up of SN{netuid} skipped")
            continue
        print(f"Top-up SN{netuid}: ${left:.3f} left, buying ${usd}", flush=True)
        try:
            buy(netuid, usd)
            item["bought_usd"] = usd
            spent += usd
        except SystemExit as exc:
            item["failed"] = str(exc)
    save(receipt, "topup-check")


def transfer(netuid, usd, dest_coldkey):
    """Services that take Gamma only through an account (Targon SN4): mint into our own deposit,
    then send it to the account's wallet with `gamma transfer` (never `gamma spend` there)."""
    if held("gamma purchase by transfer", netuid, usd):
        return
    if usd > PER_SUBNET_CAP_USD:
        sys.exit(f"${usd} is over the ${PER_SUBNET_CAP_USD} per-subnet cap. Nothing bought.")
    receipt = {"kind": "gamma purchase by transfer", "service": SERVICES.get(netuid, f"SN{netuid}"), "netuid": netuid,
               "target_usd": usd, "dest_coldkey": dest_coldkey, "started": now(), "buyer_coldkey": coldkey_address()}
    receipt["transfer_help"] = btcli("gamma", "transfer", "--help")
    receipt["wallet_before"] = btcli("wallet", "balance", wallet=True)
    if usd > 0:
        tao, quote = tao_for_usd(netuid, usd)
        receipt["quote"] = quote
        if not tao:
            save(receipt, f"sn{netuid}-stopped")
            sys.exit("Stopped: could not read a mint quote. Nothing bought.")
        receipt["amount_tao"] = tao
        mint = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}", "--amount-tao", str(tao), wallet=True)
    else:  # 0 = send what is already in our deposit, no new mint
        mint = {"rc": 0, "body": None, "note": "no mint: sending the existing deposit"}
    receipt["mint"] = mint
    if mint["rc"] != 0:
        save(receipt, f"sn{netuid}-mint-failed")
        sys.exit("Mint failed. See receipt.")
    deposit = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}")
    receipt["deposit_after_mint"] = deposit
    minted = None
    try:
        minted = float(mint["body"]["data"]["minted"]["gamma"])
    except (TypeError, KeyError, ValueError):
        pass
    # The chain refuses to leave dust: send the whole deposit (or leave at least 0.1 Gamma).
    amount = None
    try:
        amount = str(deposit["body"]["spendable_gamma"])
    except (TypeError, KeyError):
        pass
    amount = amount or f"{int((minted or usd * 0.99) * 100) / 100:.2f}"
    receipt["amount_gamma_sent"] = amount
    hotkey_ss58 = None
    try:
        hotkey_ss58 = mint["body"]["data"]["minted"]["hotkey_ss58"]
    except (TypeError, KeyError):
        pass
    args = ["gamma", "transfer", "--netuid", str(netuid), "--dest-coldkey", dest_coldkey, "--amount-gamma", amount]
    hotkey_ss58 = hotkey_ss58 or "5Coh8kmvEoWHx2JW7cX3CtXeK9DZfGTn9ybVMawXFqbX1XGk"  # our buyer hotkey
    args += ["--origin-hotkey", hotkey_ss58]
    receipt["transfer"] = btcli(*args, wallet=True)
    receipt["deposit_after_transfer"] = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}")
    receipt["wallet_after"] = btcli("wallet", "balance", wallet=True)
    receipt["finished"] = now()
    save(receipt, f"sn{netuid}-transfer")
    t = receipt["transfer"]
    print(f"Transfer rc={t['rc']} {json.dumps(t['body'])[:600]} {t['stderr'][:600]}")


def call(netuid, op, inputs):
    """One raw service call, for clean-up steps."""
    res = btcli("service", "call", *svc(netuid), op, "--inputs", inputs, wallet=True)
    receipt = {"kind": "single call", "netuid": netuid, "op": op, "at": now(), "result": res,
               "balance_after": btcli("service", "balance", *svc(netuid), wallet=True)}
    save(receipt, f"sn{netuid}-{op}")
    print(f"{op}: rc={res['rc']} {json.dumps(res['body'])[:400]} {res['stderr'][:300]}")
    print(f"balance: {json.dumps(receipt['balance_after']['body'])[:300]}")


def quote81(model, env, set_id, problems, max_new_tokens):
    """Ask Reliquary (SN81) for a price quote. A quote places no order and costs nothing.
    The quote needs the model's exact Hugging Face commit, read here from the public HF API."""
    import urllib.request
    receipt = {"kind": "quote only (no order)", "service": "Reliquary", "netuid": 81, "at": now(), "model": model}
    try:
        with urllib.request.urlopen(f"https://huggingface.co/api/models/{model}", timeout=30) as r:
            receipt["revision"] = json.load(r)["sha"]
    except Exception as exc:
        receipt["stopped"] = f"could not read the model's commit: {exc}"
        save(receipt, "sn81-quote-" + model.split("/")[-1])
        sys.exit("No model commit; no quote asked.")
    inputs = {"model": model, "revision": receipt["revision"], "max_new_tokens": int(max_new_tokens),
              "envs": [{"env": env, "set_id": set_id, "problems": int(problems), "samples": 1}]}
    receipt["inputs"] = inputs
    receipt["quote"] = btcli("service", "call", *svc(81), "evaluation-quote", "--inputs", json.dumps(inputs), wallet=True)
    save(receipt, "sn81-quote-" + model.split("/")[-1])
    print(json.dumps(receipt["quote"].get("body"))[:1500], receipt["quote"].get("stderr", "")[:800])


TARGON_WALLET = "5CwKW7rK81kWN3cAw7V7KwVjgf4iMHjoYLbTYC9ZmzSYpUer"  # our Targon org wallet (account "subnetledger")


def topup4(floor_usd=1.0, usd=2.5):
    """Targon (SN4) takes Gamma only through its account, so the ordinary top-up cannot see it.
    Read the org's credits with the Targon key; at or under the floor, send 2.5 Gamma by transfer."""
    import urllib.request
    key = os.environ.get("TARGON_API_KEY", "").strip()
    receipt = {"kind": "top-up check", "service": "Targon", "netuid": 4, "at": now()}
    if not key:
        receipt["skipped"] = "TARGON_API_KEY not set"
        save(receipt, "sn4-topup-check")
        return
    def get(path):
        req = urllib.request.Request("https://api.targon.com" + path, headers={"Authorization": f"Bearer {key}"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    try:
        slug = get("/tha/v3/orgs")["items"][0]["slug"]
        credits = float(get(f"/tha/v3/orgs/{slug}/credits").get("credits") or 0)
    except Exception as exc:
        receipt["error"] = f"could not read Targon credits: {exc}"
        save(receipt, "sn4-topup-check")
        return
    receipt["credits_usd"] = credits
    save(receipt, "sn4-topup-check")
    if credits <= floor_usd:
        print(f"Targon credits {credits} <= {floor_usd}: sending {usd} Gamma.")
        transfer(4, usd, TARGON_WALLET)
    else:
        print(f"Targon credits {credits}: no top-up needed.")


ATLAS_APPROVED_USD = 25.7  # one Atlasbox S server ($25/month, charged in full at order): Anthony said yes Dec 19 2026 (decision card)
ATLAS_KEY = os.path.expanduser("~/.bittensor/wallets/buyer/atlasbox_ed25519")  # kept inside the encrypted wallet


def atlas130():
    """Atlasbox (SN130): buy enough Gamma for one S server, order it with an SSH key, wait until it runs,
    log in once and record CPUs, memory, disk and OS against the listing. One order only, ever, from this command."""
    netuid = 130
    receipt = {"kind": "gamma purchase + server order", "service": "Atlasbox", "netuid": netuid, "started": now(),
               "approved_usd": ATLAS_APPROVED_USD, "buyer_coldkey": coldkey_address()}
    shown = btcli("service", "show", *svc(netuid), "--schemas")
    ops = (shown["body"] or {}).get("operations") or [] if isinstance(shown["body"], dict) else []
    receipt["listing_ops"] = [(o.get("operation"), o.get("method"), o.get("path"), o.get("auth"), o.get("required")) for o in ops]
    find = lambda method, word, need_req=None: next((o["operation"] for o in ops if o.get("method") == method and word in (o.get("path") or o.get("operation") or "")
                                                     and (need_req is None or bool(o.get("required")) == need_req)), None)
    op_plans, op_create, op_get, op_list = find("GET", "plans"), find("POST", "server"), find("GET", "server", True), find("GET", "server", False)
    receipt["ops_chosen"] = {"plans": op_plans, "create": op_create, "get": op_get, "list": op_list}
    if op_plans:
        receipt["plans"] = btcli("service", "call", *svc(netuid), op_plans, wallet=True)
    if op_list:
        receipt["servers_before"] = btcli("service", "call", *svc(netuid), op_list, wallet=True)
        body = (receipt["servers_before"].get("body") or {})
        inner = body.get("body", body) if isinstance(body, dict) else body
        items = inner if isinstance(inner, list) else (inner or {}).get("items") or (inner or {}).get("servers") or [] if isinstance(inner, dict) else []
        if items:
            receipt["stopped"] = "we already have a server here; not ordering a second"
            save(receipt, "sn130-stopped")
            sys.exit("Already ordered. Nothing bought.")
    if not op_create:
        receipt["stopped"] = "no create-server operation found in the listing"
        save(receipt, "sn130-stopped")
        sys.exit("No create operation. Nothing bought.")
    receipt["wallet_before"] = btcli("wallet", "balance", wallet=True)
    receipt["balance_at_service_before"] = btcli("service", "balance", *svc(netuid), wallet=True)
    have = 0.0
    try:
        have = float((receipt["balance_at_service_before"]["body"] or {}).get("remaining_usd") or 0)
    except (TypeError, ValueError, AttributeError):
        pass
    # Gamma already in our deposit here (e.g. minted by an earlier run that could not spend it) is spent first, never minted twice.
    dep = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}")
    receipt["deposit_before"] = dep
    try:
        waiting = float((dep["body"] or {}).get("spendable_gamma") or 0)
    except (TypeError, ValueError, AttributeError):
        waiting = 0.0
    if have < 25.0 and waiting >= 25.0:
        receipt["spend"] = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", SERVICE_HOTKEYS[netuid], "--amount-gamma", str(waiting), wallet=True)
    elif have < 25.0:
        tao, quote = tao_for_usd(netuid, ATLAS_APPROVED_USD)
        receipt["quote"] = quote
        if not tao:
            save(receipt, "sn130-stopped")
            sys.exit("No mint quote. Nothing bought.")
        receipt["amount_tao"] = tao
        receipt["mint"] = btcli("gamma", "mint", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}", "--amount-tao", str(tao), wallet=True)
        if receipt["mint"]["rc"] != 0:
            save(receipt, "sn130-mint-failed")
            sys.exit("Mint failed.")
        receipt["deposit_after_mint"] = dep2 = btcli("gamma", "show", "--netuid", str(netuid), "--hotkey", f"buyer/{HOTKEY}")
        amount = str((dep2["body"] or {}).get("spendable_gamma") or "") if isinstance(dep2["body"], dict) else ""
        receipt["spend"] = btcli("gamma", "spend", "--netuid", str(netuid), "--service-hotkey", SERVICE_HOTKEYS[netuid], "--amount-gamma", amount or "25.3", wallet=True)
    if have < 25.0:
        for wait in (30, 60, 90, 120, 180):
            time.sleep(wait)
            bal = btcli("service", "balance", *svc(netuid), wallet=True)
            receipt.setdefault("credit_checks", []).append({"after_secs": wait, "at": now(), **bal})
            try:
                have = float((bal["body"] or {}).get("remaining_usd") or 0)
            except (TypeError, ValueError, AttributeError):
                have = 0.0
            if have >= 25.0:
                break
    receipt["credit_usd"] = have
    if have < 25.0:
        receipt["stopped"] = f"credit {have} is below the $25 plan price; server not ordered"
        save(receipt, "sn130-stopped")
        sys.exit("Credit too low; not ordered.")
    if not os.path.exists(ATLAS_KEY):
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "subnetledger-atlasbox", "-f", ATLAS_KEY], check=True)
    with open(ATLAS_KEY + ".pub") as f:
        pub = f.read().strip()
    receipt["ordered_at"] = now()
    t0 = time.time()
    made = btcli("service", "call", *svc(netuid), op_create, "--inputs", json.dumps({"plan": "s", "ssh_public_key": pub}), wallet=True)
    receipt["order"] = made
    body = made.get("body") if isinstance(made.get("body"), dict) else {}
    inner = body.get("body", body) if isinstance(body, dict) else {}
    sid = (inner or {}).get("id") or (inner or {}).get("server_id") if isinstance(inner, dict) else None
    receipt["server_id"] = sid
    receipt["balance_after_order"] = btcli("service", "balance", *svc(netuid), wallet=True)
    ip = None
    if sid and op_get:
        key = next(iter(o["required"] for o in ops if o["operation"] == op_get))[0]
        for _ in range(80):  # up to ~40 minutes
            time.sleep(30)
            got = btcli("service", "call", *svc(netuid), op_get, "--inputs", json.dumps({key: sid}), wallet=True)
            b = got.get("body") if isinstance(got.get("body"), dict) else {}
            b = b.get("body", b) if isinstance(b, dict) else {}
            status = (b or {}).get("status") if isinstance(b, dict) else None
            ip = None
            if isinstance(b, dict):
                ip = b.get("ssh_host") or b.get("ipv4") or b.get("ip") or b.get("ip_address") or b.get("public_ip") or b.get("host")
            receipt.setdefault("status_checks", []).append({"after_secs": round(time.time() - t0), "status": status, "ip": ip})
            receipt["server_last"] = got
            if status in ("cancelled", "closed", "failed", "error"):
                break
            if ip and status in ("running", "active", "ready", "online"):
                receipt["running_after_secs"] = round(time.time() - t0)
                break
    if ip:
        check = "nproc; free -m | head -2; df -h / | tail -1; grep PRETTY_NAME /etc/os-release; lscpu | grep -E 'Model name|^CPU\\(s\\)|Hypervisor'; lsblk -d -o NAME,SIZE,ROTA,TYPE"
        for attempt in range(20):
            proc = subprocess.run(["ssh", "-i", ATLAS_KEY, "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=/tmp/known_hosts",
                                   "-o", "ConnectTimeout=15", "-o", "BatchMode=yes", f"root@{ip}", check], capture_output=True, text=True, timeout=90)
            if proc.returncode == 0:
                receipt["ssh_ok_after_secs"] = round(time.time() - t0)
                receipt["ssh_check"] = proc.stdout[-3000:]
                break
            receipt["ssh_last_error"] = proc.stderr[-500:]
            time.sleep(30)
    receipt["wallet_after"] = btcli("wallet", "balance", wallet=True)
    receipt["finished"] = now()
    save(receipt, "sn130")
    print(json.dumps({k: receipt.get(k) for k in ("server_id", "running_after_secs", "ssh_ok_after_secs", "credit_usd")}, default=str))
    print(receipt.get("ssh_check", receipt.get("ssh_last_error", "")))


def atlas130check():
    """Read our Atlasbox server and log in once (no purchase). Records CPUs, memory, disk and OS against the listing."""
    netuid = 130
    receipt = {"kind": "server check (no purchase)", "service": "Atlasbox", "netuid": netuid, "at": now()}
    listed = btcli("service", "call", *svc(netuid), "list-servers", wallet=True)
    receipt["servers"] = listed
    b = listed.get("body") if isinstance(listed.get("body"), dict) else {}
    items = b.get("body", []) if isinstance(b, dict) else []
    srv = items[0] if isinstance(items, list) and items else {}
    receipt["server"] = srv
    host, port, user = srv.get("ssh_host"), srv.get("ssh_port") or 22, srv.get("ssh_user") or "root"
    if not host or not os.path.exists(ATLAS_KEY):
        receipt["stopped"] = "no ssh host yet" if not host else "ssh key missing from the wallet"
        save(receipt, "sn130-check")
        return
    check = ("nproc; free -m | head -2; df -h / | tail -1; grep PRETTY_NAME /etc/os-release; "
             "lscpu | grep -E 'Model name|^CPU[(]s[)]|Hypervisor|Virtualization'; lsblk -d -o NAME,SIZE,ROTA,TYPE; uptime -s; "
             "curl -s -m 20 -o /dev/null -w 'download %{speed_download} B/s\\n' https://speed.hetzner.de/100MB.bin || true")
    for attempt in range(6):
        t = time.time()
        proc = subprocess.run(["ssh", "-i", ATLAS_KEY, "-p", str(port), "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=/tmp/known_hosts",
                               "-o", "ConnectTimeout=20", "-o", "BatchMode=yes", f"{user}@{host}", check], capture_output=True, text=True, timeout=120)
        receipt.setdefault("ssh_attempts", []).append({"at": now(), "rc": proc.returncode, "secs": round(time.time() - t, 1), "stderr": proc.stderr[-400:]})
        if proc.returncode == 0:
            receipt["ssh_check"] = proc.stdout[-3000:]
            break
        time.sleep(20)
    receipt["balance"] = btcli("service", "balance", *svc(netuid), wallet=True)
    save(receipt, "sn130-check")
    print(receipt.get("ssh_check") or json.dumps(receipt["ssh_attempts"])[-800:])


def ensure_hotkey():
    if HOTKEY == "spend":
        return
    base = os.path.expanduser("~/.bittensor/wallets/buyer/hotkeys")
    if os.path.exists(os.path.join(base, HOTKEY)):
        return
    proc = subprocess.run(["btcli", "--json", "-y", "wallet", "new-hotkey", *WALLET], capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        sys.exit(f"Could not create hotkey {HOTKEY}: {proc.stderr[-300:]}")
    with open(os.path.join(os.path.dirname(base), f"RECOVERY-hotkey-{HOTKEY}.json"), "w") as f:
        f.write(proc.stdout)
    print(f"Created hotkey {HOTKEY}: {json.loads(proc.stdout).get('ss58')}")


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1].startswith("hk="):
        HOTKEY = sys.argv.pop(1)[3:]
        WALLET[3] = HOTKEY
        ensure_hotkey()
    if len(sys.argv) == 2 and sys.argv[1] == "atlas130check":
        atlas130check()
        sys.exit(0)
    if len(sys.argv) == 2 and sys.argv[1] == "atlas130":
        atlas130()
        sys.exit(0)
    if len(sys.argv) == 2 and sys.argv[1] == "topup4":
        topup4()
        sys.exit(0)
    if len(sys.argv) == 7 and sys.argv[1] == "quote81":
        quote81(*sys.argv[2:7])
        sys.exit(0)
    if len(sys.argv) >= 5 and sys.argv[1] == "call":
        call(int(sys.argv[2]), sys.argv[3], " ".join(sys.argv[4:]))
        sys.exit(0)
    if len(sys.argv) == 5 and sys.argv[1] == "transfer":
        transfer(int(sys.argv[2]), float(sys.argv[3]), sys.argv[4])
        sys.exit(0)
    if len(sys.argv) >= 3 and sys.argv[1] == "job":
        job(sys.argv[2], sys.argv[3:])
        sys.exit(0)
    if len(sys.argv) >= 2 and sys.argv[1] == "topup":
        topup([int(n) for n in sys.argv[2:]])
        sys.exit(0)
    if len(sys.argv) < 2 or sys.argv[1] not in ("show", "buy", "use"):
        sys.exit(__doc__)
    if sys.argv[1] == "show":
        show()
    elif sys.argv[1] == "use":
        use(sys.argv[2:])
    else:
        total = 0.0
        pairs = sys.argv[2:]
        for i in range(0, len(pairs), 2):
            total += float(pairs[i + 1])
        if total > RUN_CAP_USD:
            sys.exit(f"${total} is over the ${RUN_CAP_USD} run cap. Nothing bought.")
        for i in range(0, len(pairs), 2):
            buy(int(pairs[i]), float(pairs[i + 1]))
