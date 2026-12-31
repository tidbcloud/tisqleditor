---
'@tidbcloud/codemirror-extension-ai-widget': patch
---

Prevent DOM XSS by assigning default prompts, prompt placeholders and tips as DOM text properties instead of interpolating them into HTML. Initialize the prompt before automatic focus and document the plain-text API contract. Downstream integrations using database errors, AI messages or URL parameters as prompts should upgrade; until then, avoid untrusted defaults or reject quotes and angle brackets at their call sites.
