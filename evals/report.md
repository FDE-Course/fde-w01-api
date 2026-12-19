# Extraction eval report

- Provider: **mock** (`mock-1`)
- Dataset: 20 synthetic invoices (`evals/invoices/`) × 3 methods
- Generated: 2026-12-18T10:27:04.212Z

| method | runs | valid % | repaired % | field accuracy % | avg latency | total cost (USD) | unsupported | errors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| json_mode | 20 | 100% | 0% | 11% | 5 ms | 0.000820 | 0 | 0 |
| json_schema | 20 | 100% | 0% | 11% | 1 ms | 0.000786 | 0 | 0 |
| tool_call | 20 | 100% | 0% | 11% | 1 ms | 0.000786 | 0 | 0 |

**Field accuracy** = share of the 7 scalar fields (invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total) that match the expected JSON — text exact (trimmed, case-insensitive), money within 0.01. Invalid outputs score 0.

## Misses

### json_mode

- 01-clean-email: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 02-usd-saas: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 03-clean-email-gst5: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 04-eur-agency: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 05-catering: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 06-courier: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 07-ocr-hardware: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 08-ocr-no-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 09-ocr-lab-exempt: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 10-ocr-garage: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 11-ocr-print: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 12-gst-saas-igst: invoiceNumber, vendorName, subtotal, tax, total
- 13-gst-textile-cgst-sgst: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 14-gst-furniture: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 15-gst-restaurant: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 16-gst-electricals: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 17-usd-parts: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 18-missing-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 19-two-currencies: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 20-gbp-vat: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total

### json_schema

- 01-clean-email: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 02-usd-saas: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 03-clean-email-gst5: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 04-eur-agency: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 05-catering: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 06-courier: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 07-ocr-hardware: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 08-ocr-no-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 09-ocr-lab-exempt: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 10-ocr-garage: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 11-ocr-print: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 12-gst-saas-igst: invoiceNumber, vendorName, subtotal, tax, total
- 13-gst-textile-cgst-sgst: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 14-gst-furniture: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 15-gst-restaurant: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 16-gst-electricals: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 17-usd-parts: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 18-missing-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 19-two-currencies: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 20-gbp-vat: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total

### tool_call

- 01-clean-email: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 02-usd-saas: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 03-clean-email-gst5: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 04-eur-agency: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 05-catering: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 06-courier: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 07-ocr-hardware: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 08-ocr-no-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 09-ocr-lab-exempt: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 10-ocr-garage: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 11-ocr-print: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 12-gst-saas-igst: invoiceNumber, vendorName, subtotal, tax, total
- 13-gst-textile-cgst-sgst: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 14-gst-furniture: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 15-gst-restaurant: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 16-gst-electricals: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 17-usd-parts: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 18-missing-tax: invoiceNumber, vendorName, invoiceDate, subtotal, tax, total
- 19-two-currencies: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
- 20-gbp-vat: invoiceNumber, vendorName, invoiceDate, currency, subtotal, tax, total
