# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Multilingual editorial automation and publishing platform for YouTube, Facebook, Instagram and TikTok.

## Quick start (Windows)
Requirements: Git, Node.js 22+ and PowerShell. Clone this private repository using your own authorized account. Open PowerShell in the cloned directory:

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```
Open http://127.0.0.1:4173/ and select ES, EN or VI in the header. To stop the application, run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`.

## First use
- Connect your own accounts in Social networks and AI agents. Configure providers according to their permissions and terms; a chat subscription does not imply API access.
- Upload the MP4, cover and matching SRT files; the script is optional. Recognition prioritizes valid text before audio and video frames.
- Review the editorial proposal: YouTube Research → Gemini → Muse → GPT → Claude. Gemini is the primary coordinator.
- Test one item in the Lab, validate without publishing, and authorize only your own test destination. Check the remote ID and metadata on the platform.
- In Smart schedule, choose the day, review proposed times and approve the batch. Time zone is independent of language.

## Collaboration and status
The clean copy starts without the owner's accounts. Do not remove `.mr-collaborator-isolated` or share `.runtime`, credentials, cookies, sessions, media or real `.env` files. Do not add secrets to GitHub Actions. Work on a branch and submit a pull request; do not merge without review. Use your own test accounts and platform-authorized mechanisms only.

The initial release audit reported 378 passing tests, zero failures and three skipped tests. Full real publishing and sign-in with new accounts require acceptance testing. Not every platform operation is guaranteed to be available. Future bots must be isolated adapters with authorization, progress reporting, bounded retries, duplicate prevention and remote verification; they must not bypass security controls.

## Technical references
[Architecture](docs/ARCHITECTURE.md) · [Capabilities](docs/CAPABILITIES.md) · [Contracts](contracts/) · [Design](DESIGN.md)

Full illustrated manuals will be prepared after operational validation.
