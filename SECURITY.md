# Security Policy

## Reporting a vulnerability

Do not publish exploitable vulnerabilities, credentials, personal information, production logs, or database exports in public issues.

Use GitHub's private vulnerability reporting / Security Advisories feature for this repository when available. Include the affected component, commit, impact, prerequisites, and a minimal reproduction using synthetic data.

## Secret handling

- Never commit API keys, access tokens, passwords, private keys, signing secrets, or production connection strings.
- Keep local credentials in environment variables or a dedicated secret manager.
- Keep only empty or clearly fake placeholders in environment example files.
- Treat any credential committed to Git as compromised. Revoke or rotate it even if the file is later removed.
- Do not include customer, student, child, financial, or other personal data in examples, fixtures, screenshots, or logs.

## AI-assisted development

Treat model output, retrieved documents, prompts, and external tool results as untrusted input. Enforce authorization and confirmation in application code; never rely on model instructions as an access-control boundary.

## Release readiness

A successful build or a public README does not establish production readiness. Review authentication, authorization, data isolation, dependencies, licenses, backups, logs, and Git history before public release.
