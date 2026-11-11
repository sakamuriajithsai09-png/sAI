# Phase 8 — JARVIS personalization

## Read-only findings

- The live `profiles` table already has a non-null `preferences` JSON field with an empty-object default. The generated application types include it. All three current profiles have empty preferences; no preference contents were retrieved.
- Profile reads and updates are protected by authenticated-owner policies (`auth.uid() = id`), and row security is enabled. Authenticated accounts have the necessary privileges. Anonymous table privileges also exist, but no anonymous profile policies permit access; this plan does not change grants or policies.
- The account page currently edits only the display name. Cloud helpers already validate the signed-in user and scope requests to that identity.
- Settings currently live in the shared browser key `jarvis.settings`, not in an account. Voice enablement is read from that browser key. Language, response length, style, and explanation level are missing.
- The existing Gemini handler validates authentication and conversation ownership, uses stored conversation messages for continuity, preserves multilingual instructions, and sets `store: false`. It does not fetch `user_memories` or profile preferences.
- Saved cloud memories are managed separately by the Memory page. No saved memory contents were queried during inspection.
- The selected model, custom instructions, and daily-limit controls currently do not affect the Gemini request. These existing limitations are outside Phase 8; this work will not imply that they become effective.

## Database recommendation

Reuse `profiles.preferences`, with a dedicated `personalization` object. No new table, column, migration, ownership change, or policy change is necessary. Preserve any unrelated keys when updating this object. Do not copy browser-local settings into any account automatically.

## What to build after approval

### 1. Explicit, validated preferences

Offer all requested choices:
- Language: English, Telugu, Telugu transliteration, Hindi, Hindi transliteration, automatic matching.
- Response length: concise, balanced, detailed.
- Communication style: professional, friendly, technical, simple and beginner-friendly.
- Technical explanation level: beginner, intermediate, advanced.
- Spoken responses: enabled or disabled.

Defaults: automatic language matching, balanced length, professional style, intermediate explanation level, spoken responses enabled. These preserve language matching and existing voice behavior without importing someone else's browser preferences.

Use a strict allowlist of values and reject unsupported fields on save. Normalize missing or invalid stored values to defaults for display without writing during loading. Store only these five settings; never credentials, free-form personal information, or saved memories.

### 2. Cloud persistence and account isolation

- Extend existing cloud helpers with owner-validated preference reads and writes. Query only the signed-in user's profile and verify identity around asynchronous saves.
- Use an account-keyed shared query hook for Settings and Core. Disable reads while signed out or authentication is loading; show no previous account's data during transitions.
- Use explicit Save and Reset to defaults controls, with pending, success, error, retry, and unsaved-change states. Reset only the personalization object, not other profile data or browser settings.
- Keep draft state tied to the current account. Disable changes until its preferences load, prevent double submissions, and discard stale results after account changes.
- Do not overwrite stored preferences with defaults when loading or after an error. Block personalized sends while preferences are loading or unavailable and show a retry option instead of silently ignoring them.
- Reuse existing sign-out query clearing. No additional authentication subscriptions or independent auth gates are introduced.

### 3. Existing Settings screen and voice

- Add personalization to the existing Settings page, using current blue-purple-cyan styling and existing design-system controls. Signed-out visitors see a sign-in action, not another user's selections.
- Replace the browser-local spoken-response toggle with the account setting; preserve the local voice chooser, speech rate, and voice test. Do not add a paid provider.
- Keep the Core mute button as a temporary session override. Effective speech requires saved voice enablement and an unmuted session.
- Cancel queued speech and reset transient mute state when identity changes. Keep microphone controls and the orb intact.
- Available browser voices determine pronunciation quality; selecting Telugu does not guarantee a Telugu voice is installed. Existing microphone recognition remains English-configured; changing recognition languages is outside this phase.

### 4. Gemini personalization without memory exposure

- Prepare a narrowly scoped update to the existing `gemini-chat` handler, not a new service or duplicate endpoint.
- After authentication, read only the current user's `profiles.preferences`, select only the four allowlisted text-response preferences, and generate fixed instruction fragments. Do not pass profile names, voice settings, arbitrary JSON, or saved memory values to Gemini.
- Preserve the existing multilingual and history instructions, model, bounded retries, failure-marker filtering, conversation ownership checks, and `store: false`.
- Saved language is a default; automatic matching uses the latest message. Explicit current-message requests for language, length, style, or explanation level take priority. Neither preferences nor conversation history override safety requirements.
- Preserve technical terms, formulas, names, and code. Missing personalization uses defaults; a failed profile query returns a safe, readable error rather than silently ignoring cloud settings.
- Existing user-written messages still go to Gemini as conversation context. The prohibition concerns automatic retrieval of saved memories, not text the user explicitly sends in chat.

## Exact planned file changes

Existing application files:
- `src/lib/jarvis-cloud.ts` — authenticated preference reads/writes.
- `src/routes/settings.tsx` — preference form, save/reset feedback, shared spoken-response control.
- `src/routes/index.tsx` — shared account preferences, voice gating, identity-safe speech cleanup, preference loading/error feedback.

New application files:
- `src/lib/jarvis-personalization.ts` — defaults, validation, safe extraction, fixed instruction generation.
- `src/hooks/use-personalization.ts` — account-keyed query and save integration.
- `src/components/jarvis/PersonalizationSettings.tsx` — focused preference form.
- `src/test/personalization.test.ts` and `src/test/personalization-isolation.test.tsx` — value, persistence, reset, precedence, and identity-transition tests.

Review/documentation files:
- `AGENTS.md` — document account-owned personalization and its separate prompt boundary.
- `roadmap.md` — track approved work and verification blockers.
- `.lovable/phase8/gemini-chat.patch` — staged handler change for separate deployment review.

Deferred until separate deployment approval:
- `supabase/functions/gemini-chat/index.ts` — apply the reviewed handler change only when deployment is authorized.

No changes to generated clients/types, database schema, auth providers, Memory or History behavior, or the visual identity are planned.

## Deployment compatibility and controlled stop

Existing Cloud edge handlers can deploy automatically when edited. Therefore implementation approval alone will **not** authorize editing the live handler source: prepare its change as a reviewable patch outside the deployment directory. The current handler continues running unchanged until separate deployment approval.

Before that approval, cloud settings can be saved and voice preferences applied, but language/style/length personalization will not affect live Gemini responses. Mark that limitation explicitly rather than claiming Phase 8 is fully live. Do not publish, commit, push, run a deployment command, or make paid/live Gemini test calls without separate permission.

## Verification and final review

After implementation approval:
- Run focused Vitest tests, including exact defaults and every allowed preference, invalid values, preservation of unrelated profile settings, reset, no writes during load, authenticated owner targeting, stale account results, and shared voice enablement.
- Test generated instructions for each language/length/style/level and explicit-message precedence; verify only allowlisted response settings enter the prompt builder. These tests establish request behavior, not a guarantee of model output.
- Verify Settings at desktop and mobile sizes, save/read-back after refresh, reset/read-back, and return navigation. Use an authenticated session for the real persistence flow.
- Test account isolation with two approved test identities when available. Never select a different real user's account without permission. If unavailable, report live two-account testing as unverified, alongside the policy and automated-test evidence.
- Exercise chat/history read-back and existing failure handling without new model calls where possible. Live English/Telugu, concise/detailed, follow-up, and override checks require the separately approved handler deployment and Gemini usage.
- Verify voice toggle and mute behavior with browser instrumentation; physical microphone and audible pronunciation require a human/device check and will be reported honestly.
- Run project tests with `bunx vitest run`; use harness build/typecheck results rather than manually running the uploaded brief's build commands. Check `git diff --check`, inspect the diff, and show a focused review without committing.

Report changed files, zero database changes, actual test/build results, the staged Gemini patch, and every remaining limitation. Stop for separate deployment approval.

## Approval requested

Approve the frontend/cloud-preference implementation and staged Gemini patch above. Deployment, publishing, and live Gemini test calls remain separately gated.