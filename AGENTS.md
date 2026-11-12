<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Application architecture
- Keep assistant preview routes public; account-only pages live under the client-only `_authenticated` layout, because Cloud sessions are stored in the browser.
- Own session updates in one root AuthProvider and use `getUser` for validation; sign-out cancels and clears queries before clearing the session and replacing navigation.
- Store user-facing profile fields in owner-scoped `public.profiles`, created by an Auth lifecycle trigger; privileges never belong in editable profile fields.
- Store allowlisted personalization separately inside owner-scoped profile preferences; account-keyed queries and identity checks prevent stale settings from crossing account transitions.
- Keep response-preference instruction generation pure and allowlisted; stage existing Gemini handler changes outside its deployment directory until deployment is separately authorized.
- PC launch requests are inert JSON executed only by a local Windows companion with native per-action confirmation and a fixed app allowlist; never add remote listeners or arbitrary command execution.
