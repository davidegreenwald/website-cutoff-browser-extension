# Security Policy

## Reporting a vulnerability

Please report security issues **privately** — do not open a public GitHub issue.

- Use GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
  (the **Report a vulnerability** button under the repository's **Security** tab), or
- Email the maintainer at **david.elliot.greenwald@gmail.com** with details and,
  if possible, steps to reproduce.

Please allow a reasonable window for a fix before any public disclosure.

## Scope

This is a client-side Firefox extension. All data (settings, visit log, active-time
log) is stored locally in the browser via `storage.local` / `storage.session` and
is **never transmitted off the device** (`data_collection_permissions: ["none"]`).
There is no server, backend, or network component.

Relevant areas for security reports:

- The `webRequest`/`webNavigation` listeners and the block-vs-count split
  (`background/background.js`).
- The `onMessage` sender check (`if (sender.id !== browser.runtime.id) return;`).
- `web_accessible_resources` exposure (only `blocked/blocked.html` is listed).
- Any way for web content to read, alter, or exfiltrate locally stored data.
