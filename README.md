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

### Local 3D composer

The Creator stage and item/outfit previews can compose avatars locally without Roblox Studio.
Public Roblox assets load anonymously when available; some meshes and textures require a
connected account. Missing assets are reported in the preview, and the Creator stage can
retry unavailable assets. Connecting or disconnecting in another tab refreshes local asset
loads when the browser supports cross-tab messaging.

Creator's catalog includes animation packs and emotes. Try a pack or emote, then open
**Wearing** and **Animations & Emotes** to preview or remove individual motions and emotes.
Equipped emotes are saved with the outfit; when all emote slots are occupied, choose
which one to replace or cancel.

The Creator stage starts paused. **Animate** controls playback independently of camera
rotation. Requesting playback from Roblox 3D switches to Local 3D with a notice. Local
playback supports compatible linear, full-weight body keyframes; unavailable or unsupported
clips produce warnings. Facial tracks in emotes are not rendered and are reported as
partial previews. Dynamic-head facial expressions, moods, makeup projection, and facial
animation are not yet supported locally. Classic clothing projection is approximate,
especially on custom body meshes; layered clothing uses a best-fit preview rather than
native cage fitting. Select **Roblox** for the official static 3D rendering when available.

Run the offline composer tests and type check with:

```bash
npm test
npm run typecheck
```
