# Authentication
- [ ] Enable email, Google, and Lovable sign-in.
- [ ] Create private profiles with automatic signup creation.
- [ ] Add sign-up, sign-in, recovery, and account profile forms.
- [ ] Reflect sessions in navigation and verify the flow.

# Gemini integration deployment (from uploaded brief)
- [ ] Deploy existing gemini-chat Edge Function unchanged.
- [ ] Verify secrets: GEMINI_API_KEY present; SUPABASE_URL/ANON_KEY auto-provided.
- [ ] Verify Gemini endpoint/model/request contract in function source.
- [ ] Verify frontend integration in src/routes/index.tsx (no redesign).
- [ ] Security check: auth gate, ownership scoping, RLS, no key exposure.
- [ ] End-to-end tests A–E (Gemini reply, persistence, context, isolation, errors).
- [ ] Final completion report distinguishing verified / untested / manual action.
