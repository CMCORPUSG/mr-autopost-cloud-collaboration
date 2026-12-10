# MR. AUTOPOST CLOUD
## Comprehensive collaboration guide and functional specification
Version 1.0 · English · Target requirements and outstanding acceptance tests

[Español](GUIA_ES.md) · [English](GUIDE_EN.md) · [Tiếng Việt](HUONG_DAN_VI.md)

## 01. A personal request for help
Hi, my friend. Thank you very much for taking the time to review this project and for showing me your bot application. I have spent many hours building, testing and correcting MR. AUTOPOST CLOUD. I am excited to finish it, but I have also felt frustrated because I have not managed to automate all the tasks I perform every day. I humbly ask for your help and would genuinely appreciate any advice, however small. I do not expect you to solve everything at once.

I would like you to review the full source code and use your experience to help me integrate reliable publishing bots. I do not want to copy your application or ask you to rebuild mine from scratch. I am open to your suggestions and eager to learn from you. My goal is an intelligent social media manager that learns from its results and publishes with minimal manual intervention.

## 02. Goal and separation of responsibilities
**Reference workflow:** Connect accounts → upload originals → recognize → research → prepare with AI → schedule → approve → execute → verify → measure → learn → repeat.

- The user provides MP4 videos, covers, images, ideas, optional scripts and SRT subtitles. The user should not need to write metadata or assign a time to each item manually.
- The intelligent brain researches, analyzes and generates titles, descriptions, hashtags, SEO tags, playlist suggestions, appropriate music recommendations and strategy. It is not merely a generic prompt to GPT.
- Smart Schedule converts the strategy into specific dates and times for each item and platform. The user chooses the day and approves the batch.
- Bots perform operational tasks: upload files, fill in prepared fields, activate relevant settings, schedule and verify results. They must not repeat editorial research or invent decisions.
- The system collects real post-publication metrics and improves future batches. It does not alter previously approved posts without authorization.

A typical batch contains 7–8 Shorts/Reels, one 10-image carousel and one already prepared carousel MP4: 9–10 content items and up to 36–40 destinations if all are compatible. Other volumes, such as 10 Reels, must be supported. The long source video is not automatically published. The application does not need to create the carousel montage.

## 03. Clean installation, languages and accounts
Requirements: Windows, Git, Node.js 22 or later and PowerShell. Clone the private collaboration repository with your own authorized GitHub account. Do not use any previous owner's folder, token or license. Keep the `.mr-collaborator-isolated` marker.

```powershell
npm ci --ignore-scripts --include=dev
npm test
npm test --prefix web
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/04_iniciar.ps1 -HybridPublish
```

Open http://127.0.0.1:4173/. Select ES, EN or VI in the header. To stop: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/windows/06_detener.ps1`. To update, preserve your changes on a branch and run `git pull --ff-only` on a clean branch; run `npm ci` if the lockfile changes. Review incoming changes first.

In official local mode, expect zero brands and disconnected accounts; simulation may display clearly labeled fictional data and cannot publish. Languages control the UI and newly generated editorial proposals; active jobs retain their language and old posts remain unchanged. Preserve official names, IDs, SRT files and time zone. Some internal messages may still appear in Spanish: report them.

Create a brand or project for each thematic goal and group its authorized YouTube, Facebook, Instagram and TikTok accounts. Multiple projects can coexist. Each has separate statistics, memory, preferences, schedule and destinations. Do not mix audiences or credentials. The general view retains the MR. AUTOPOST CLOUD logo; an individual channel's identity appears when selected.

## 04. Connecting the four networks and AI agents
These steps describe the desired workflow; control names and capabilities may vary by account or version. Real sign-in by a new user has not yet been certified.

**YouTube:** 1) Open studio.youtube.com using your own test account. 2) Confirm the correct channel. 3) In MR Social networks, select YouTube and use official OAuth; configure your own client if required. 4) Review consent and applicable read, statistics, upload and caption permissions. 5) Verify channel identity, token validity and publishing capability separately. Connection does not equal publishing permission. Project audit restrictions must be respected.

**Facebook:** 1) Sign in to facebook.com as an authorized page administrator. 2) Select the test page. 3) If application configuration is needed, use developers.facebook.com/apps/ and your own app; check its mode and permissions such as pages_show_list, pages_read_engagement and pages_manage_posts as applicable. 4) Register/authorize the official connection in MR. 5) Verify page identity, permissions and token renewal. Do not request reconnection while access remains valid.

**Instagram and TikTok:** the reference flow uses Zernio for these two networks. 1) Sign in to zernio.com with your own account. 2) In Connections, authorize your test Instagram and TikTok accounts and check their identities. 3) Create your own API key with the required permissions. 4) Check zero retention, if available, in Settings → Data & privacy, and terms/costs in Billing. 5) Register the key in the Zernio card in MR; explicitly authorize any necessary temporary external transfer/retention. 6) Verify accounts and capabilities for each format. Do not assume the Free plan or zero retention is guaranteed; do not activate paid services. If another official connector is adopted, document the migration.

**Gemini, Muse AI, GPT and Claude:** open AI agents, choose each provider and configure API access or authorized account sign-in where available. New users must authorize their own accounts; do not automatically reuse global sessions. Verify actual state, capabilities, model and quota. A chat subscription does not imply API access or unlimited usage. Muse MCP/Cloudflare, if needed, requires your own credentials, explicit authorization and on-demand operation. Four paid plans are not required.

## 05. Resilient intelligent brain and memory
Preferred sequence: YouTube Research → Gemini → Muse AI → GPT → Claude. Gemini is the preferred coordinator, not mandatory. Muse contributes creativity and hooks; GPT optimizes SEO and copy; Claude reviews coherence and quality. With 4, 3, 2 or 1 available agents, reassign tasks only to capable agents and preserve valid results. With zero AI agents, pause new editorial analysis; already approved posts may continue if no new decision is needed. Record which agent actually ran; availability is not execution. Never fabricate research or simulate real results.

Recognition prioritizes a sufficient script, original SRT, translated SRT, audio, and finally frames/video only as necessary. Validate associations by item, language and format. Do not analyze the same video four times. Research once, share minimal context and reuse by project, language and freshness. Do not persist media beyond the user's originals; any temporary external storage needs consent and an explicit policy.

**Internal analysis:** the Analyze/Study button must work even without new videos. Query per-network views, retention, drop-off, interactions, comments, shares, followers, CTR or impressions where available, hourly activity, geography, duration, frequency, subject, titles, covers, descriptions, hashtags and SEO. Distinguish real zero from unavailable data, and recent from historical data. Identify what is failing and why it might be failing.

**External analysis:** use YouTube Research, Google trends, available statistics and public/authorized sources to study competitors, similar or adjacent niches and outliers. Compare exceptional performance with the channel's own median, age and format; do not compare raw views without context. Identify adaptable patterns, not copied content or fabricated private metrics.

**Learning:** store observations per project and network with date, source, metrics, strategy, hypothesis, evidence, confidence and outcome. Compare 24-hour, 72-hour and 7-day windows, and longer periods when data permits. Evaluate by format, time and sample size; distinguish correlation from causation. Test reasonable title, description, hashtag and timing changes in future batches, measure and retain successful strategies. Present cover, editing and narration recommendations to the creator; do not modify originals. Learning means persistent memory and evaluation, not retraining the providers. Allow strategies to be reviewed and reverted.

## 06. Daily upload and Smart Schedule workflow
1. Choose the project and destinations; load MP4s, covers, ES/EN SRT, optional scripts and ten ordered images. Automatically match by name and fingerprint; show individual checks, warnings and missing files. Preview each card without requiring browser zoom reduction. Allow carousel reordering.
2. Recognize and validate compatibility per network. Exclude only incompatible items with a reason; do not block the rest. Do not require SRT for photo carousels.
3. Automatically prepare proposals per destination: title where applicable, description with hashtags, independent SEO tags where applicable, real playlist, disclosures and music recommendations. Display evidence and state. Do not publish yet.
4. Redirect automatically to Smart Schedule. Select Today, Tomorrow (default) or a custom date. Time zone is configurable and independent of language. The user does not assign individual times in normal mode.
5. Research times using audience activity, historical metrics, weekday, geography, topic/format performance, existing posts, frequency, Google/YouTube trends and platform limits. Google Trends alone does not establish the best publishing hour. If data is insufficient, label provisional recommendations, exclude past times and avoid oversaturation.
6. Show each item, destination, local date/time, execution mode, prerequisites and conflicts. Approve the batch once; allow exclusion of individual items or networks. Preserve narrative order for sequential episodes.
7. Prefer sending the whole batch to native remote scheduling when available. Otherwise, execute at the exact time through the local queue; warn that the PC, session and original files must stay available. Do not claim the computer can be shut down until remote scheduling and all assisted steps are confirmed.
8. Verify remote ID, status, time and metadata. Do not duplicate videos or report drafts as success. The brain then collects metrics to improve the next batch.

## 07. Facebook and Instagram: bot operating patterns
**Facebook – Video/Reel:** 1) Select the correct page. 2) Create Reel/video and upload the original MP4. 3) Enter title where available, description and hashtags; attach the cover. 4) Enable automatic tagging in the relevant settings if the control exists and applies; identify whether it is an AI label or another option, not SEO or automatic captions. 5) In Edit → Captions → Upload SubRip, upload Latin American Spanish and US English and verify both tracks. 6) Review copyright checks; next. 7) Apply public audience, public story sharing, remix and original-audio use according to confirmed preferences; paid promotion off when true; disclose AI where applicable. 8) Add suitable quiet authorized music when relevant, preserving narration and originals; do not crop. 9) Schedule or send and verify.

**Facebook – Photo carousel:** create one organic multi-photo post, upload ten ordered originals, add description/hashtags, public audience and AI label where applicable. Publish or schedule. Do not create ten separate posts or an ad. **Carousel video:** use the delivered MP4 and follow the video workflow; avoid duplicate music.

**Instagram – Reel:** 1) Create post → select MP4 from computer. 2) Original crop; preserve aspect ratio and full duration. 3) Edit → Cover photo → select supplied file if supported. 4) Keep original sound; no extra music in the requested workflow. 5) Add description and hashtags; title only if the interface has a title field. 6) Enable relevant tagging/AI option according to content and availability; omit location, collaborators and person tags by default. Do not change accessibility or advanced settings without authorization. 7) Share or schedule and verify.

**Instagram – Carousel:** create a post, select ten images in order, choose Original, skip filters and adjustments, enter description/hashtags and publish/schedule. The carousel MP4 follows the Reel workflow. SRTs can provide editorial context but are not required as separate Instagram tracks. Verify cover, aspect ratio and conversion needs without modifying originals.

## 08. TikTok and YouTube: bot operating patterns
**TikTok – Video:** select the correct account → TikTok Studio/Upload → Videos → MP4. Enter applicable description/title and hashtags; supplied cover if supported. Select suitable quiet authorized music and preserve voice; high quality and public visibility where permitted. Verify copyright checks, AI/commercial disclosures and interaction settings. No extra cropping or text by default. Schedule and verify.

**TikTok – Photos:** Upload → Photos → ten consecutive originals; title, description and hashtags. Select appropriate authorized sound, trending where relevant. Public visibility where permitted, Smart Schedule time and confirmation of one photo post. Carousel MP4: video workflow. Reference UI limits (90 title characters, 4,000 description characters) do not replace current platform/API validation. Draft or Creator Inbox is not confirmed publication.

**YouTube – Short:** 1) Select authorized channel in Studio/Create and upload MP4. 2) Title (reference: up to 100 characters), description with hashtags, separate SEO tags (reference UI: 500 characters). 3) Use supplied cover if supported for Shorts; verify response and visible thumbnail. 4) Query actual playlists, select relevant ones using content and strategy; never invent IDs. 5) Truthfully configure made-for-kids, paid promotion and synthetic-content disclosures. 6) Add related video if relevant and supported. 7) Set original language and upload Spanish/English SRT; verify supplied tracks, not automatic captions. 8) Review checks, visibility and schedule. Keep private during tests and until required tracks are verified. Descriptions must be accurate, contextual, use real sources and include a CTA; chapters only with real timestamps. No paid tools or invented data.

**YouTube – Community:** not a video Short. Create a Community post, select ten images in order, enter description/hashtags and schedule if permitted. Record independent evidence. Do not assume access to a posts API or scheduling. The carousel montage MP4 is a separate Short/video.

**Cross-platform rules:** use covers for all videos where an authorized mechanism exists. Do not add music on Instagram in the requested workflow. Facebook/TikTok music should be quiet, suitable and licensed, without obscuring narration. Both SRT tracks are mandatory for narrated Shorts and requested on Facebook; the no-voice montage exception requires owner confirmation before automation. Precisely identify the automatic-tagging button on Facebook/Instagram before coding it. A manual UI control does not prove API support.

## 09. Each window and its function
- **Dashboard:** general or selected-channel view, real metrics, network/AI states, upcoming tasks and Analyze with the brain button. Empty state without accounts; no fake statistics.
- **Channels:** create/group brands, select destinations, switch projects, manage identity, sync statistics and isolate accounts.
- **Upload:** choose files/folders, associate items, show MP4/cover/SRT/script checks, order images and remove incompatible items.
- **Recognition:** validate formats and editorial sources, explain errors and reuse script/SRT before video analysis.
- **Preview:** check files and order, texts and destination compatibility; preserve originals.
- **Smart Schedule:** choose day, calculate times, approve batch, resolve conflicts and display remote/local/assisted mode.
- **Transfers:** per-destination progress, elapsed time, current operation, remote ID, retries and recovery.
- **History:** verifiable results, date, platform, item, metadata, errors and links when available.
- **Statistics:** real per-channel/network data, trends and comparisons; feed the brain with dated sources.
- **Social networks:** connect accounts, permissions, expiry, ON/OFF, renewal and publishing availability or blocks. Never print tokens.
- **AI agents:** connect authorized agents, verify actual availability, stage state and resilient mode.
- **Requests and notices:** intervention only when indispensable; separate errors, warnings and API limitations.
- **Pause:** safely stop new jobs without losing IDs or state; reconcile before resuming.
- **Lab:** choose one item and network, generate/reuse copy, validate without sending, authorize a test and verify in the official portal.
- **Settings:** language, theme, time zone, project preferences, security, authorization and execution policies.

Large, numbered screenshots free of private data will be incorporated after verifying the clean installation screens. This document describes the required flow; it does not pretend to contain actual screenshots.

## 10. Technical bot contract and recovery
Integrate independent adapters, not duplicate brains. Each job receives: project/item ID, network and authorized account, local file references and fingerprints, approved metadata, disclosures, playlist if applicable, date/time with zone, scheduling mode and idempotency key. Resolve credentials inside the authorized adapter; never place them in the job payload or logs.

Output: per-operation state, progress, elapsed time, remote ID, confirmed date/time, verified metadata, normalized errors, next action and secret-free evidence. Minimum states: pending → validated → transferring → transferred → processing → scheduled/private/public confirmed; also review, failed, canceled and duplicate. Save remote ID immediately and reconcile before retrying. For an existing video, complete only missing metadata when authorized.

Use per-platform bounded concurrency, deadlines, UI cleanup in finally, limited retries with backoff, safe cancellation, circuit breaker and persistent metadata-only queue. Continue other items after a failure; after 24 hours without recovery, request intervention. Do not use delays or automation to evade limits, CAPTCHA or controls. Prioritize official APIs and connectors; assisted automation only where permitted. If unsupported, report and offer a human step; never fabricate success.

## 11. Testing and acceptance criteria
- Install in a genuinely isolated Windows profile; verify zero accounts, no inherited global sessions, three languages and brand creation. Connect your own new accounts and check permissions/renewal.
- Test script, SRT, MP4-only, association, cover, carousel and recognition. Verify language changes do not alter time zone, session or active batch.
- Test the brain with 4/3/2/1/0 agents; coordinator failure, cache, internal/external analysis, separate memory and strategies that change according to evidence.
- For each network, perform authorized individual video, multi-photo and montage tests as supported; check all required metadata and controls. Do not use the owner's accounts or publish publicly without consent.
- Test a ten-item schedule, future times, compatibility, partial approval, remote scheduling and local alternative. Verify real per-destination state and that restarting does not duplicate uploads.
- Simulate failures only in tests: timeout, expired token, agent outage, uncertain response, failed SRT track, rejected cover. Reconcile the remote ID, test recovery and record evidence. A simulation is not real acceptance.
- Review every delivered file and log for personal information, secrets, identifiers, sessions and private media. Independently audit external code before integration.

Reference status: the initial clean-copy audit reported 378 passing tests, zero failures and three skipped tests due to environment prerequisites. A basic private YouTube upload was confirmed in an earlier version; complete metadata, OAuth with new accounts, full real publishing on all four networks and mass scheduling still require acceptance. Unit tests alone do not certify production. This document specifies requirements, not newly implemented features.

## 12. Collaboration, security and delivery
Work only in this independent private repository, on your own branch. Do not use or request the owner's accounts, passwords, licenses, API keys, cookies, real `.env` files, `.runtime`, browser profiles, vaults or remote computer access. Keep the isolation marker. Do not add secrets to GitHub Actions. Zero additional cost is the goal; do not purchase anything automatically; document actual plan and permission limitations.

Submit changes through Pull Requests with a summary, modified files, tests, sanitized evidence, risks and recovery steps. Review dependencies, scripts and network destinations. Do not merge without review or run external code on the private machine before auditing it. My priorities are: review the full flow, propose bot integration, fix publishing errors, strengthen learning and validate batch scheduling. Final visual manuals will use a clean installation and your own test accounts.

Thank you for your patience and for helping me bring this project to a useful, stable and secure release.
