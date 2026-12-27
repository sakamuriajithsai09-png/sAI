# Memory Bloom Assistant (JARVIS)

A personal AI assistant in two parts that run separately:

| Part | Where it runs | What it can do |
| --- | --- | --- |
| Web app | Browser | Cloud chat with Gemini, sign-in, saved history and memory |
| Windows agent | Your PC (`127.0.0.1:8765`) | Chat and voice that can act on Windows |

They do not share data. Memories and history saved in the agent stay on your PC; those saved in the web app stay in Supabase.

## Web app

What works:

- Sign-in and password reset.
- Chat by text, or by voice in browsers with speech recognition (Chrome, Edge). Replies can be read aloud.
- Conversation history.
- Memory page: add, edit and delete memories. The chat uses the most recently updated ones (up to 30, about 4,000 characters).
- Personalization (language, length, style, technical level, spoken replies), applied by the chat.
- Calculator and clock on the Tools page.
- Automation page: downloads a request file for the small companion script in `pc-companion/`, and checks whether the Windows agent is running.

Not working yet:

- Settings page: **Model**, **Custom instructions** and **Daily message limit** are saved in the browser but have no effect. There is no usage limit.
- Status page: the cloud, AI and memory rows are fixed placeholders that always show a phase number.
- Web search, reminders, file summarisation and image understanding.

## Windows agent

Double-click `JARVIS.cmd`. See [WINDOWS-AGENT.md](WINDOWS-AGENT.md) for setup, voice commands and the tool list.

All tools and permissions are granted, so every action runs at once with no approval prompt: opening apps and websites, reading and writing files (in `JARVIS Workspace`, Documents, Desktop, Downloads or Home), running Python scripts, clicking, typing, pressing keys, dragging, locking the PC, volume, media and saving memories. The policy still blocks clearly destructive Python commands. In Gemini mode, what JARVIS reads (including screenshots) is sent to Google.

The agent uses `NVIDIA_API_KEY` in `.env` for NVIDIA Nemotron, the main model. Optional: `GEMINI_API_KEY` adds Google Gemini as the fallback when Nemotron fails. Without either key, only simple local commands work.

## Development

Needs Node.js 22.12 or later. Python 3 is needed for the agent.

```sh
cp .env.example .env   # then fill in the Supabase values
npm ci
npm run dev
```

Checks:

```sh
npm test                          # web app tests
npx tsc --noEmit                  # type check
npm run build
node --test agent/test/*.test.mjs # agent tests; some need Windows
```

`npm run lint` currently reports many existing formatting errors.

Never commit `.env`. Both `package-lock.json` and `bun.lock` are kept, so update both when dependencies change.

## Deploying the cloud chat

The chat is the `gemini-chat` Supabase Edge Function. It imports shared code from `supabase/functions/_shared/`, so deploy that folder with it. It needs the `GEMINI_API_KEY` secret.

```sh
supabase secrets set GEMINI_API_KEY=your_key --project-ref your_project_ref
supabase functions deploy gemini-chat --project-ref your_project_ref
```

The database needs the `profiles`, `conversations`, `messages` and `user_memories` tables. This repository only contains the migration for `profiles`; check that row-level security is enabled on the other three.

## Lovable

This project was built with [Lovable](https://lovable.dev): [editor](https://lovable.dev/projects/ed0114b0-4106-4f42-8c4e-04ef46128edf), [live app](https://memory-bloom-assistant.lovable.app). Changes pushed to `main` sync back to Lovable.
