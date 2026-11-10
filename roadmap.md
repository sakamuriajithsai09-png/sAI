# Authentication
- [ ] Enable email, Google, and Lovable sign-in.
- [ ] Create private profiles with automatic signup creation.
- [ ] Add sign-up, sign-in, recovery, and account profile forms.
- [ ] Reflect sessions in navigation and verify the flow.

# Gemini integration deployment (from uploaded brief)
- [x] Deploy existing gemini-chat Edge Function (one diagnostic log line added).
- [x] Verify secrets: GEMINI_API_KEY present; SUPABASE_URL/ANON_KEY auto-provided.
- [x] Verify Gemini endpoint/model/request contract — valid; key accepted by Google.
- [x] Verify frontend integration live (invoke, error handling, UI/voice intact).
- [x] Security check: 401 without session, ownership scoping, RLS owner policies, key server-only.
- [~] End-to-end tests: B (user-message persistence) and E (error handling) verified; A, C blocked by Google 503 on gemini-3.8-flash; D needs a second account.
- [ ] Resolve gemini-3.8-flash 503 (awaiting user choice: retry / backoff / model switch).
- [ ] Final completion report distinguishing verified / untested / manual action.
