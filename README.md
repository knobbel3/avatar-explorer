# Roblox Avatar Graph Explorer (Next.js + TypeScript)

Fast Next.js App Router + TypeScript web application for discovering Roblox player avatars across friend lists with an Arc-style exploration sidebar, seamless infinite scroll, and interactive 2D/3D Quick-Look.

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

### Roblox Account Connection (`.ROBLOSECURITY`)

`friends.roblox.com` and 3D avatar meshes require an authenticated `.ROBLOSECURITY` session cookie:
- Click **Connect** in the top bar and paste your `.ROBLOSECURITY` value into the masked input. The local server verifies it against Roblox and stores it in an `HttpOnly; SameSite=Strict` cookie (`rbx_session`) on `127.0.0.1` (30-day persistence by default, or **Session only** when checked), so browser JS and `localStorage` never retain your raw token.
- Alternatively, start the server with `ROBLOSECURITY` in your environment:
  ```powershell
  $env:ROBLOSECURITY="your_cookie_value"
  npm run dev
  ```
