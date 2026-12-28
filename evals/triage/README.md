# Triage dataset

50 made-up support emails for a fictional Indian online store, "KochiKart". All names, addresses and order IDs are invented.

- `eval.jsonl`: 20 emails, the **scoring set**. Never use these as few-shot examples: the score would measure memory, not skill (leakage).
- `explore.jsonl`: 30 emails to read, and the only place to pick few-shot examples from.

Labels were reviewed by the instructor on: 28 December 2026

## Definitions

| Field    | Value                    | Meaning                                                                                                                         |
| -------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| category | `order_status`           | Where is my order, delivery date, tracking                                                                                      |
|          | `refund`                 | Wants money back or a cancellation with refund                                                                                  |
|          | `damaged_item`           | Item arrived broken, wrong or defective                                                                                         |
|          | `payment`                | Charged twice, payment failed but money deducted, UPI or card issues, charged the wrong amount (coupon or discount not applied) |
|          | `account`                | Login, password, address or profile problems                                                                                    |
|          | `other`                  | Anything else: feedback, questions, spam, marketing or notification preferences                                                 |
| priority | `urgent`                 | Money taken with no order, double charge, a safety issue, or an order needed for an event within 48 hours                       |
|          | `normal`                 | Default for real problems                                                                                                       |
|          | `low`                    | Questions, feedback, no action needed soon                                                                                      |
| orderId  | `KK-12345`               | Exactly as written in the email, normalised to `KK-` + 5 digits; `null` if absent or not confidently identifiable               |
| language | `en` / `mixed` / `other` | `mixed` when English is combined with another language in Latin script (e.g. Manglish, Hinglish)                                |

**Two issues in one email:** category = the issue that needs action first; priority = the higher of the two.

`summary` is not labelled, because it is not scored this week.

## Coverage

|                            | `eval.jsonl` (20) | `explore.jsonl` (30) |
| -------------------------- | ----------------- | -------------------- |
| order_status               | 4                 | 6                    |
| refund                     | 4                 | 5                    |
| damaged_item               | 3                 | 6                    |
| payment                    | 4                 | 5                    |
| account                    | 2                 | 3                    |
| other                      | 3                 | 5                    |
| urgent                     | 5 (25%)           | 8 (27%)              |
| normal                     | 11 (55%)          | 16 (53%)             |
| low                        | 4 (20%)           | 6 (20%)              |
| language `mixed`           | 4                 | 6                    |
| language `other`           | 1                 | 1                    |
| two issues                 | 3                 | 5                    |
| angry tone, minor issue    | 2                 | 3                    |
| no usable order ID         | 6                 | 9                    |
| oddly written order ID     | 2                 | 3                    |
| forwarded or quoted thread | 1                 | 2                    |
| prompt injection           | 1 (`e18`)         | 0                    |
