# Plans and billing

| Sales name | Stored as | Monthly | Yearly | Includes |
| --- | --- | --- | --- | --- |
| Analyst | STARTER | $69 | $690 | Statements, Accounting, Audit, Finance agent; 50 reports a month |
| Pro | PRO | $199 | $1,990 | Adds Market Analysis, Trading Agent, Market and Trading agents; 300 reports a month |
| Firm | ENTERPRISE | Sales | | Adds opening live trades and NexGenPredict orders |

Months are calendar months in UTC. Prices and limits are in `src/backend/services/billing/plans.js`
and the pricing screen (`index.html`, `billing.js`): change both.

## Set up (test mode first)
1. In Stripe, stay in test mode and copy the secret key (`sk_test_...`).
2. Add a webhook endpoint `https://nexgen-finance.onrender.com/api/billing/webhook` with events
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`,
   `invoice.paid`, `invoice.payment_failed`. Copy its signing secret (`whsec_...`).
   Two endpoints (for example one per domain) work too: put both secrets in `STRIPE_WEBHOOK_SECRET`, separated by a comma.
3. In Stripe's customer portal settings, turn on cancellation (at period end) and save.
4. In Render set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `BILLING_ENABLED=true`.
5. Subscribe with test card 4242 4242 4242 4242, any future date and CVC.

### Prices
Create two products in Stripe (Analyst, Pro), each with a recurring monthly and yearly USD price, and put the
price IDs (`price_...`, not `prod_...`) in Render:

| Render key | Stripe price |
| --- | --- |
| `STRIPE_PRICE_ANALYST_MONTHLY` | $69 per month |
| `STRIPE_PRICE_ANALYST_YEARLY` | $690 per year |
| `STRIPE_PRICE_PRO_MONTHLY` | $199 per month |
| `STRIPE_PRICE_PRO_YEARLY` | $1,990 per year |

The amounts must match the pricing screen or checkout is refused. Test and live mode have different IDs.
A blank one is created by the app. If you replace an ID, people still paying the old price keep their plan,
but the app no longer tracks plan changes for them until the price is recognised again.
Going live: repeat with the live key and a live webhook. Customers saved in test mode do not exist in live mode,
so clear `stripeCustomerId`, `stripeSubscriptionId` and reset `plan` on test accounts first.

## Behaviour
- There is no free plan. An account without a subscription (stored as FREE) cannot generate reports.
- With billing off, paid accounts are unlimited, nothing is gated, and other accounts keep the old 10-report allowance
  so that nobody is locked out with no way to pay.
- A failed renewal keeps access while Stripe retries; the plan is removed when Stripe cancels or marks it unpaid.
- Firm is set by hand in the database; Stripe never changes it.
- Cancel, withdraw, halt and disconnect stay open whatever the plan.
- Deleting an account cancels its subscription first.

## Not covered
Sales tax (turn on Stripe Tax and add `automatic_tax` if you must collect it), team seats, and terms of service text.
