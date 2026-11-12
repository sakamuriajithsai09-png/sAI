# PC automation — Open apps and websites
- [ ] Add reviewed app/website launch requests and a downloadable Windows companion.
- [ ] Verify request validation, downloads, cancellation, and desktop/mobile layout.
- [ ] Physical Windows launch check — requires a Windows PC; unavailable in this Linux sandbox.

# Phase 8 — Personalization
- [x] Read-only inspection of profile preferences, settings, chat, voice, and ownership policies.
- [x] Obtain approval for the Phase 8 implementation plan.
- [ ] Implement account-scoped personalization and verify persistence, privacy, and existing flows after approval.
- [ ] Obtain separate deployment approval before applying the Gemini handler change or publishing.

# Authentication
- [ ] Enable email, Google, and Lovable sign-in.
- [ ] Create private profiles with automatic signup creation.
- [ ] Add sign-up, sign-in, recovery, and account profile forms.
- [ ] Reflect sessions in navigation and verify the flow.

# Gemini integration deployment (from uploaded brief)
- [x] Deploy existing gemini-chat Edge Function (model + retry + validation fixes).
- [x] Verify secrets: GEMINI_API_KEY present; SUPABASE_URL/ANON_KEY auto-provided.
- [x] Verify Gemini endpoint/model/request contract — live 200 with real reply.
- [x] Verify frontend integration live (invoke, display, error handling, UI intact).
- [x] Security check: 401 without session, 404 on foreign conversation, RLS owner policies, key server-only.
- [x] End-to-end tests A, B, C, E verified live; D (two-account isolation) verified by policy/code, live test pending second account.
- [x] Resolved 503s: gemini-3.8/3.7-flash capacity → gemini-3.6-flash + bounded retry; store:false id-omission fix.
- [x] Final completion report delivered.
