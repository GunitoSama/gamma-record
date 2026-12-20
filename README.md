# Subnet Ledger: an independent buyer's record of Bittensor

Subnet Ledger buys subnet services with its own funds and publishes what was charged, what was delivered and what failed. It also keeps a daily record of Gamma spending on Bittensor subnets: how much is spent, how much is outside money rather than other subnets paying from their emissions or a team buying its own service, by how many wallets, how concentrated it is, and how many payers come back.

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

The only wallet address published is our own buyer wallet, which is left out of the numbers. See something wrong? Open an issue and it will be corrected in public.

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

It only posts on the @subnetledger account's own timeline. It never replies to, mentions or messages anyone automatically; replies to other people's posts are written and sent by hand.

## Daily X news digest

A second job (`.github/workflows/x-news.yml`) searches X once a day at 21:30 UTC (4:30 PM New York) for the searches in `news/watchlist.json` and saves the results on the `news` branch. It uses the same X sign-in as the daily post and never runs at the same time as it. It only reads; it never posts, likes or follows.

The digest is locked with the public key in `news/reader-public.pem`, so the public repository holds only unreadable files and the job log shows counts and the estimated cost, never post text. To read the latest digest with the private key:

```
git fetch origin news && git show FETCH_HEAD:latest.enc > latest.enc
npm run x -- read-news --file latest.enc --key reader-private.pem
```

Each run stops before it could spend more than $0.60 on X (about $0.005 per post and $0.01 per author read). A manual run from the Actions tab can look back further (up to 167 hours) or use a different cap.

## Direct messages

A third job (`.github/workflows/x-dm.yml`) reads the account's new direct messages three times a day and saves them, locked the same way, as `dm-latest.enc` on the `news` branch (`npm run x -- read-news --file dm-latest.enc --key reader-private.pem` opens it). It needs the `dm.read` permission, so after this was added the account had to be linked again with `connect`. X charges about $0.01 per message read, and the same message is not charged twice in a day. X's encrypted Chat cannot be read this way, and X has said every chat becomes encrypted on Jan 1 2027, so this part needs rework before then.

## Picture posts

`npm run x -- card` builds the day's picture post: one finding, a 2400x1350 card showing the numbers behind it (`card.png`), a short plain-words text (`post.txt`) and, on Mondays and for our own purchases, a reply that carries the link (`reply.txt`). In order: a newly published finding from `receipts/receipts.json`, the week on Mondays, a subnet's first sale, a record day. On any other day nothing is built and nothing is posted. `state.json` in the output folder remembers what was posted and which subnets had sales, and is passed back in with `--card-state` on the next run. Rendering needs Playwright (`PLAYWRIGHT_MODULE` can point at one installed elsewhere). `news/x-posting.json` sets how the daily job uses it: `preview` saves the post on the `previews` branch for approval and posts nothing; `picture` posts it with the reply without asking, except a post that names a team (a purchase from it, or its first sale), which is saved under `latest/held/` on the `previews` branch and waits for approval while the next post that names no team goes out; `text` keeps the plain post. An approved preview is sent by running "Daily reading" from the Actions tab with "Send the picture post waiting on the previews branch" ticked.
