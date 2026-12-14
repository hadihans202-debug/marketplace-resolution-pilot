# Marketplace Resolution Pilot

An end-to-end support automation pilot for Fieldnote, a fictional laundry pickup marketplace. It reads a support ticket, checks the linked order and ledger, resolves eligible requests, and sends exceptions to a supervisor. It includes a synthetic evaluation, an adjustable impact model, and a deployment plan.

[Download the runnable pilot](https://github.com/hadihans202-debug/marketplace-resolution-pilot/releases/latest/download/Marketplace-Resolution-Pilot.zip) · [Open the no-install implementation brief](https://github.com/hadihans202-debug/marketplace-resolution-pilot/releases/latest/download/Marketplace-Resolution-Pilot-Brief.html)

![Fieldnote operator console](docs/console.png)

## Try the hosted demo

[Open the browser demo](https://hadihans202-debug.github.io/marketplace-resolution-pilot/). Start with **Open sample ticket**, choose **Shadow check**, then **Simulate decision**. Approve the proposed refund and inspect the recorded action and audit trail. The hosted version uses the same policy, SQLite transactions, and synthetic fixtures as the local pilot. Its database lives in memory in the current tab. Reset or refresh to start again. The hosted demo runs without a model API. To try a missing-delivery complaint, create a ticket for the first example order and enter “My order hasn’t arrived.” The shadow preview sends it to a specialist.

## Run the pilot

Use Node.js 24 or later. There are no application dependencies.

```sh
npm run demo
```

Open [http://127.0.0.1:3870](http://127.0.0.1:3870). The demo starts with eight synthetic tickets. A normal run stores data in `data/pilot.sqlite`. For a disposable review session, use `node pilot.mjs serve --seed --db :memory:`.

1. Open the duplicate-charge ticket **T-101** and choose **Shadow check**. The system identifies the matching captures without applying a refund.
2. Choose **Run live** to move it to supervisor review. Approve with a reason to apply the simulated refund, then inspect the exact charge ID in the order ledger and audit trail.
3. Run the same case again. The earlier financial effect remains a single ledger entry. Try a status update, pickup reschedule, or eligible late credit for an automatic resolution.
4. Run the wrong-customer ticket **T-107**. The case escalates and order details stay hidden.
5. Use **Evaluation** and **Impact** to inspect the test scenarios and adjust the modeled rollout assumptions.

## Decision boundary

| Request | What the pilot checks | Result |
| --- | --- | --- |
| Order status | Supplied identity matches the order in the simulation. | Read-only status reply. |
| Reschedule pickup | The order is still scheduled and the customer specifies a different supported slot. | Update the pickup window and record the effect. |
| Late-service credit | The delivered order is at least 30 minutes late, has one captured charge, and has no previous credit. | One credit worth 10% of the eligible charge, rounded down to cents and capped at $5. |
| Duplicate charge | Two distinct equal captured charges appear on the verified order. | Supervisor reviews the proposed refund for the second charge. The engine revalidates the same revision and charge before writing. |
| Missing item, damaged order, ambiguous request, or mismatched identity | The case falls outside automatic handling. | Escalate with a reason. An identity mismatch omits order facts from the ticket detail and export. |

The policies and financial actions are fictional. They illustrate a bounded workflow and do not describe any real marketplace’s rules.

## Evaluation and value model

```sh
npm test
node pilot.mjs evaluate --out evaluation.json
node pilot.mjs impact --out impact.json
node pilot.mjs brief --out implementation-brief.html
```

Policy v1.0.1 adds missing-delivery language. Open refund proposals from an earlier policy version require a fresh review.

The **56 synthetic regression cases** test outputs against explicit expected routes and actions, including no-credit cases, wrong-owner requests, invalid windows, and unverified charges. The impact model uses the synthetic case mix and configurable handling times, rollout share, labor cost, platform cost, and upfront implementation cost. A projected labor-capacity gain becomes cash savings only if it reduces actual spending. See the [pilot measurement and rollout plan](docs/pilot-plan.md).

The default planner is deterministic and works completely offline. To compare model intent on explicitly requested shadow checks, set `OPENAI_API_KEY` and `PILOT_MODEL` and run `node pilot.mjs serve --seed --model-shadow`. It sends the ticket message with common contact patterns masked, without order or charge records. The model’s evidence must appear in the submitted text. The suggestion is advisory, and the local policy controls every write. Use fictional data for model comparison.

## Integration

The console and REST API listen on loopback. A workflow can submit a ticket using an upstream ID as the idempotency key, then run a shadow comparison.

```sh
curl -s http://127.0.0.1:3870/api/tickets \
  -H 'Content-Type: application/json' \
  -d '{"id":"external-001","customerId":"C-102","orderId":"O-102","message":"Where is my order?","source":"integration-demo"}'

curl -s http://127.0.0.1:3870/api/tickets/external-001/process \
  -H 'Content-Type: application/json' \
  -d '{"version":1,"mode":"shadow"}'
```

Live support customers, payment gateways, and production systems are simulated. Authenticated requester and reviewer identity, live provider contracts, privacy controls, and a staged rollout would be needed for a client deployment.


## Score a synthetic ticket batch before enabling writes

```sh
node pilot.mjs shadow --file examples/shadow-cases.jsonl --out shadow.json
node pilot.mjs shadow --file examples/shadow-cases.jsonl --format csv --out shadow.csv
```

Copy the sample and put one synthetic `{order, ticket, expect}` record on each line. The order may be `null` to test missing ownership. Ticket IDs must be unique within the batch. Use `expect` for labeled rows (`auto`, `review` or `escalate`) and omit it on unlabeled rows. The manifest reports dispositions, policy rules, proposed actions and label mismatches. Reports omit ticket messages, customer IDs, order IDs, charge IDs and response drafts. Ticket IDs are included for matching results back to your fixtures, so use synthetic identifiers.

The command calls the same deterministic policy used by the console. It performs no writes to the pilot database, makes no network requests and requires no API key. Exit code 1 flags a mismatch on a labeled row, and 2 flags malformed input. The sample checks an eligible status read, a duplicate charge routed to review and a missing order routed to escalation.


## Build the browser demo

With Node.js 24 or later, run `npm ci --prefix web-demo --ignore-scripts`, `node --test web-demo/check-browser-db.mjs`, and `node web-demo/build.mjs`. Serve the generated `site/` directory over HTTP for local testing. The GitHub Pages workflow runs the tests and deploys that same directory. It hosts the SQLite WebAssembly assets alongside the UI.
