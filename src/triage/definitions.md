# Triage definitions

The single source of truth for what each label means. The dataset labels (`evals/triage/`) follow
it, and the prompts **copy** this wording; they do not import it. If you change a definition, write
a new prompt version and check the labels again.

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
