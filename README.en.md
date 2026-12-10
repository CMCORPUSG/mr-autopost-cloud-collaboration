# MR. AUTOPOST CLOUD

[Español](README.md) · [English](README.en.md) · [Tiếng Việt](README.vi.md)

Multilingual editorial automation and publishing platform for YouTube, Facebook, Instagram and TikTok.

## A personal request for help

Hi, my friend. Thank you very much for taking the time to look at this project. I really want to finish it, but getting this far has been quite challenging. I have spent many hours developing, testing and fixing the system, and there are still operations I have not managed to automate fully. I would humbly appreciate your help, particularly because of your experience building bots and automations. I do not expect you to solve everything at once; any advice, review or improvement you can offer would mean a great deal to me.

### What I hope to achieve

My goal is to upload the original files only once and let the system prepare and schedule posts across all networks. A typical batch contains 7–8 short videos, their covers and Spanish and English subtitles, a 10-image carousel, and a video made from those images. The script is optional. The AI agents should research, generate titles, descriptions, hashtags and SEO tags, and adapt each proposal to its platform. I then want to choose only the publication day, review and approve the batch, and let Smart Schedule determine the times and monitor delivery without duplicate posts.

### Where I would appreciate your help

- Review the source code and run the tests from a clean installation; verify connections to your own AI and social media accounts.
- Test the entire upload, recognition (script/SRT first), editorial generation and publishing workflow; also verify all three languages.
- YouTube: check titles, descriptions, SEO tags, playlists, covers where supported, accurate disclosures, Spanish/English SRT tracks and scheduling. A basic private upload was verified in an earlier version, but complete metadata still requires validation.
- Facebook: review videos/Reels and multi-image posts, tags, covers and subtitles where available. Instagram: Reels and carousels, descriptions, covers and scheduling. TikTok: videos, carousels, authorized music and supported publishing options.
- Design modular bots or adapters for permitted repetitive operations not covered by official APIs, without bypassing restrictions, permissions or security controls.
- Improve reliability: prevent indefinite loading, report progress, recover from errors without duplicate uploads, and verify actual platform results. Test the complete batch scheduling workflow.

I would like you to get familiar with the system first, so we can decide together what is worth fixing and automating. You do not need my accounts or credentials: the source code is separate from my personal data, and all tests should use your own authorized accounts. If a platform does not allow an operation, I would appreciate an explanation of the limitation and legitimate alternatives.

I know this is an ambitious project. I sincerely appreciate your time, patience and expertise. Thank you for helping me move forward.

## Complete collaboration documentation

Beyond publishing, the brain should analyze internal and external metrics, compare niches and outliers, learn per project and improve titles, covers, hashtags and timing based on results. Gemini is the preferred coordinator; any available capable AI can continue the work. Bots execute authorized operations rather than repeating editorial research.

[Spanish guide](docs/collaboration/GUIA_ES.md) · [Word](docs/collaboration/GUIA_ES.docx)

[English guide](docs/collaboration/GUIDE_EN.md) · [Word](docs/collaboration/GUIDE_EN.docx)

[Vietnamese guide](docs/collaboration/HUONG_DAN_VI.md) · [Word](docs/collaboration/HUONG_DAN_VI.docx)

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
