# DropLane

A launch platform for limited sneaker releases. When thousands of people chase a few hundred pairs at the same moment, it sells every pair exactly once, gives each person at most one, and runs draws that anyone can re-check.

![Drop page: tongue-tag product label, size grid with a sold-out size, and the live stockroom shelf](docs/screenshots/drop.png)

## What it does

- **First-come drops that cannot oversell.** Every pair is taken with a conditional database write, so stock can't go below zero no matter how many requests land in the same millisecond.
- **One pair per person, and safe retries.** A buyer gets one claim per release. A request retried after a network drop carries the same idempotency key and gets the same answer instead of a second pair.
- **Holds with a checkout timer.** A reserved pair is held for a few minutes. If it isn't paid, a scheduled sweeper puts it back on sale or, for a draw, passes it to the next person on the waitlist.
- **Draws anyone can verify.** The seed's SHA-256 fingerprint is published when the release is created and the seed is revealed after entries close (commit-reveal). The fairness page re-runs the whole draw in the browser with Web Crypto.
- **A live stockroom.** Each size is a stack of shoeboxes that empties as pairs sell, alongside paid orders, live holds, expired holds and blocked duplicates.

| Hold with checkout timer | Draw verified in the browser |
| --- | --- |
| ![Hold](docs/screenshots/hold.png) | ![Fairness](docs/screenshots/fairness.png) |

## Proof under load

`npm run loadtest` sends 5,000 concurrent buyers at 500 pairs. 10% of them retry the same request (a flaky network), 5% double-click with a second request, and half of the buyers who hit a sold-out size try another one. The run fails unless all of these hold:

| Check | Result (5,000 buyers, 8,064 requests) |
| --- | --- |
| No size sells more pairs than it has | ✓ 500 of 500 sold, every stock shard ≥ 0 |
| Nobody gets more than one pair | ✓ |
| Sold pairs equal holds handed out | ✓ |
| A retried request gets the same answer | ✓ |

The same test runs in CI on every push (2,000 buyers). It found two real bugs while I was building this: the sold-out fast path answered a retried request with "sold out" instead of the buyer's own pair, and a DynamoDB reserved word (`shard`) in an update expression.

Locally, throughput (about 120–240 requests a second) is capped by the in-memory DynamoDB emulator sharing one laptop. The test checks correctness under concurrency; it isn't an AWS benchmark.

## Architecture

```mermaid
flowchart LR
  web[React + Vite web app] -->|HTTPS| api[API Gateway HTTP API]
  api --> fn[Lambda: API router]
  fn --> ddb[(DynamoDB single table)]
  cron[EventBridge, every minute] --> sweep[Lambda: sweeper]
  sweep -->|sparse GSI: holds| ddb
```

- **API:** TypeScript on Node 24. One router serves Lambda (`api/src/http/lambda.ts`), the local dev server and the tests, so every environment runs the same code.
- **Data:** DynamoDB single-table design (`api/src/keys.ts`). Everything for a release sits under one partition key.
- **Infra:** AWS SAM (`infra/template.yaml`): HTTP API with throttling, two arm64 Lambdas built with esbuild, an on-demand table with point-in-time recovery, and a one-minute schedule. Linted with cfn-lint.
- **Web:** React 19, React Router and plain CSS, typeset in Archivo using its variable width axis.

## Design decisions

**Sharded stock instead of one counter.** A single DynamoDB item takes about 1,000 writes a second, so one stock row per size would be the bottleneck the moment a release opens. Each size is split into up to 8 shards. A buyer starts at a random shard and walks the rest, so load spreads out and the last pairs are still found.

**Conditional writes instead of transactions.** Under contention on a hot item, `TransactWriteItems` fails with conflicts, and it costs double the write capacity. The purchase path is three independent conditional writes:

1. Claim: `attribute_not_exists` per user. This is one-per-person and idempotency.
2. Decrement: `remaining > 0` on a shard. This is never-oversell.
3. Hold: mark the claim held, with an expiry.

If step 2 finds nothing, step 1 is rolled back. The trade-off: a crash between steps 2 and 3 can strand one pair, so the system can undersell but never oversell.

**Sold-out fast path.** Once every shard of a size is empty, each API instance answers new requests for that size from memory for one second. That replaces about 11 writes (8 failed shard attempts, the rollback and a counter) with one read, which checks whether the caller is retrying a request that already won.

**Sparse index for expiring holds.** Only claims in the `held` state carry the GSI keys, so the sweeper reads live holds and nothing else. Expiring a hold is a conditional flip (`held` and past expiry), so a payment that lands at the last second wins, and two sweepers can't release the same pair twice.

**Commit-reveal draws.** Each ticket is `sha256(seed + ":" + userId)` and the lowest tickets win. Publishing the hash first means the seed can't be changed after entries are seen. A known limitation: the operator knows the seed, so they could add fake entries before the close. Mixing in a public randomness beacon published after the close (for example drand) would remove that.

**Caching what can't change.** A release's window, sizes and mode are fixed once it's created. Each instance caches them for a second, so thousands of requests a second don't all read the same item.

## Run it

Requires Node 22+.

```bash
npm install
npm run dev:api      # API on :4000 with in-memory DynamoDB and three demo releases; prints the admin token
npm run dev:web      # web app on http://localhost:5174
npm test             # 29 tests: unit, integration against DynamoDB (dynalite), the built Lambda bundle, the browser verifier
npm run loadtest     # 5,000 buyers vs 500 pairs; writes web/public/loadtest/latest.json
```

## Deploy

```bash
sam build -t infra/template.yaml
sam deploy --guided   # asks for AdminToken, SessionSecret and WebOrigin
```

Set the web app's `VITE_API_URL` to the `ApiUrl` output and deploy `web/` to any static host (a `vercel.json` is included).

## Not in scope

Payments are simulated and guests sign in with a display name. A production system would add real accounts, bot defence (rate limits per account and device, CAPTCHAs at entry), secrets in SSM Parameter Store instead of environment variables, and a reconciliation job that recounts stock from claims.
