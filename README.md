# Subnet Ledger: who really pays on Bittensor

An independent daily record of Gamma spending on Bittensor subnets: how much is spent, by how many wallets, how concentrated it is, and how many payers come back.

Every number is read from the public Bittensor chain. This code is public so that anyone can check how the numbers are made. It is read-only: it holds no keys and sends nothing to the chain.

## What it publishes

- A page for people, with one page per subnet
- `feed.json`, the same numbers for programs and AI agents
- `llms.txt`, a plain-text guide for AI readers

A scheduled job takes one reading a day and rebuilds all three.

## Limits

- Spending before 2026-11-19 is not included, because the chain did not keep a running total until then.
- A paying wallet is not always one customer: a service can pay on behalf of many customers.
- Where payers have closed their deposit, the count of paying wallets may be too high. Those are marked with `*`.

No wallet addresses are published. See something wrong? Open an issue and it will be corrected in public.

## Run it yourself

You need [Node.js](https://nodejs.org) 22.13 or newer.

```
npm install
npm run litmus -- history    # one reading per day since Gamma launched (a few minutes)
npm run litmus -- snapshot   # today's reading
npm run litmus -- report     # the table, in the terminal
npm run litmus -- page       # build the site into site/
npm test
```

## Daily post to X

The daily job can also send one short, factual post from that day's reading. It does nothing until three secrets exist in the repository settings: `X_CLIENT_ID`, `X_CLIENT_SECRET` and `X_REFRESH_TOKEN`.

```
npm run x -- preview --days 7   # see the next week of posts without sending anything
npm run x -- connect            # one-time: link the X account from your own computer
```

The account is labelled as automated on X, and it never replies to, mentions or messages anyone automatically.
