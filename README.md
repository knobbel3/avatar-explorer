# Roblox Avatar Graph Explorer (Next.js + TypeScript)

Fast Next.js App Router + TypeScript web application for discovering Roblox player avatars across friend lists without opening tabs or waiting for Roblox's sequential 18-card headshot pagination.

## Run

```bash
npm install
npm run dev
```

Or build for production:

```bash
npm run build
npm start
```

Open `http://127.0.0.1:3000`.

### Optional `.ROBLOSECURITY` environment variable

`friends.roblox.com` requires an authenticated `.ROBLOSECURITY` cookie to read friend lists (`401`/`403` when unauthenticated). You can either:
- Click **Session Cookie** in the UI (stored in browser `sessionStorage` only and sent to your local `127.0.0.1` Next.js server), or
- Start the server with `ROBLOSECURITY`:
  ```powershell
  $env:ROBLOSECURITY="your_cookie_value"
  npm run dev
  ```
