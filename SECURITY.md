# Security Policy

## Supported Versions

Security fixes are applied to the latest release of Daydesk on the `main` branch:

| Version | Supported |
| ------- | --------- |
| `2.7.x` | Yes       |
| `< 2.7` | No        |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, use GitHub's private vulnerability reporting from the **Security** tab of the [Daydesk repository](https://github.com/Satya24713/daydesk) (**Security -> Advisories -> Report a vulnerability**).

Please include as much detail as possible:

- Affected version or commit hash
- Component involved (e.g., WebView/JavaScript bridge, SQLite backup/restore, AI provider transport, Android intents/widgets)
- Clear reproduction steps or proof of concept
- Potential impact

You can expect an acknowledgment within 72 hours and updates as the issue is investigated and patched.

## Scope & Local-First Privacy Notes

- Daydesk stores user data locally in SQLite on the device; ZIP backups are user-initiated.
- AI provider API keys are user-supplied and should never be committed to source control.
- Release signing credentials (`.android-signing/`, `signing.properties`, `*.jks`) are strictly local and gitignored.
