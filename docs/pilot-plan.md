# Deployment and value measurement

## Discovery

Start with a sample of resolved and reopened support tickets. Match each ticket to order and charge events. Ask the support lead which actions close a case, where financial approval is required, and which outcomes signal that automation made the experience worse. For this implementation, the workflow is based on synthetic examples of rescheduling, order tracking, late-service credits, duplicate charges, and quality complaints.

The division of work is intentional. Automatic status and pickup updates use existing order facts. Automatic credits have a clear eligibility boundary. Disputed or ambiguous cases stay with support. A reviewer can approve a verified duplicate refund, but the application rechecks charge identity and order revision before applying it.

## Acceptance and ownership

| Check | Verification |
| --- | --- |
| Identity mismatch | A ticket for an order linked to a different requester escalates and discloses no order facts. |
| Safe next action | Shadow mode produces a proposed decision without editing ticket, order, effect, or approval state. |
| Duplicate effects | Replays preserve a single simulated credit or refund. Across tickets, an order cannot receive the same protected effect twice. |
| Stale approval | A pending refund becomes non-executable if the order version or verified charge facts change. |
| Audit trail | Intake, decision, review, and effect remain attributable to their local workflow events. |
| Operational value | Capture handle time actually used and escalation work shifted to humans. Reconcile against staffing or vendor invoices before claiming savings. |

## Rollout sequence

1. **Baseline.** Record handle time by issue type and channel, time to resolution, supervisor touches, reopen rate, credits and refunds per ticket, and exception rates. Choose comparable cohorts by time or region.
2. **Shadow.** Compare decisions to human resolutions against representative, authorized tickets. Separately audit the unsafe auto-resolution rate and missing identity or data across cohorts.
3. **Canary.** Enable narrowly scoped status replies and eligible scheduling changes first. Review the effect ledger for duplicates and track human follow-up on the pilot cohort. Keep duplicate refunds approval-gated.
4. **Measure.** Check manual minutes removed after subtracting review time and rework. Check that reopen rate, concessions, and complaint escalations do not rise materially. Confirm any cash savings with the cost owner.
5. **Rollback.** Stop live processing at the workflow entry point, continue shadow checks, and route new tickets to the normal support queue. Review in-flight effects before replaying them. Reopening a ticket does not undo its previous payment action.

## Financial model

The app separates proportion eligible for automation from the share adopted during the rollout. It applies different handling minutes to automatically resolved and supervisor-reviewed cases. Unrouted and escalated volume stays at baseline. The model values released hours at the assumed loaded hourly cost, subtracts monthly platform cost, and uses implementation cost for the modeled payback and first-year result.

Before a client commitment, validate eligible share, volume, actual touch time, platform costs, and the incremental cost of credits or refunds. Do not treat an uncovered period as zero risk. Measure time and cost separately. Required stakeholder approval and provider-side reconciliation belong in the deployed environment.
