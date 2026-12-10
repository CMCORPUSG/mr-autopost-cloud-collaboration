# Third-Party Notices

## Sloth (MIT License)

MR AUTOPOST CLOUD adapts architectural patterns and integration conventions inspired by
[Sloth](https://github.com/Vancci-sloth/Sloth) (`Vancci-sloth/Sloth`), specifically for:

- Official local agent CLI/RPC protocol integration patterns (OpenAI Codex App Server JSON-RPC,
  Claude Code CLI, Google Antigravity ACP, Meta Muse Code MSP).
- Multi-profile agent account management, rate-limit window parsing, and per-agent activity/turn tracking.
- AI agent settings layout concepts (provider sidebar, subscription vs API key mode selector,
  quota & usage reporting).

All adapted components in MR AUTOPOST CLOUD enforce MR AUTOPOST CLOUD's own security hardening
(zero paid API fallback, zero browser cookie/token scraping, read-only / tool-disabled editorial
sandboxing, explicit owner confirmation gates, and Windows DPAPI credential isolation).

Original Sloth project license: MIT License — https://github.com/Vancci-sloth/Sloth
