# Security Policy

## Supported Versions

Security fixes are applied to the latest release of Daydesk on the `main` branch:

| Version | Supported |
| ------- | --------- |
| `3.0.x` | Yes       |
| `< 3.0` | No        |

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

- Daydesk stores user data locally in SQLite v17 on the device (`android:allowBackup="false"`); ZIP backups are user-initiated.
- AI provider API keys (Gemini, OpenAI-compatible, and Groq voice) are user-supplied, encrypted locally with Android Keystore AES-256-GCM, and never committed to source control.
- Optional on-device models (EmbeddingGemma 2 and `sherpa-onnx` speech models) download only on explicit user action and execute locally.
- Cleartext HTTP traffic is disabled in release builds (`android:usesCleartextTraffic="false"`); localhost HTTP is permitted only in debug builds (`BuildConfig.DEBUG`).
- Release signing credentials (`.android-signing/`, `signing.properties`, `*.jks`) are strictly local and gitignored.
