# Security policy

This repository is public. If you find a vulnerability, report it privately and do not open a public issue or pull request.

- Use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") or message the owner on LinkedIn: https://www.linkedin.com/in/juanescobarsv/
- Include the affected route, server action or package, steps to reproduce and the impact. Never include real secrets or tokens.
- Expect an acknowledgement within a few days. There is no bug bounty.


Scope notes: corpus documents and subagent outputs are untrusted input to the model; the public deployment is a read-only demo of recorded data (`PUBLIC_DEMO=1`) with no live model calls. All data is synthetic. Never commit secrets; `.env` is gitignored.
