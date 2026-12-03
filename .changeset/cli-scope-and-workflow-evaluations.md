---
'@tanstack/oracles': patch
---

Fix source selection so repeated `--source` flags and comma lists validate and select every canonical file once. Use standard Node option parsing, refuse unknown `--only` selectors, and clarify extra-work diagnostics without suggesting a performance threshold. Preserve observable return mutations and improve parser errors, native-addon cache invalidation, and CLI output transport.
