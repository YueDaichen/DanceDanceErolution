# DanceDanceErolution

DanceDanceErolution is a rhythm game built as a single HTML file, with an optional Node.js community server.

## Quick Start on Android

1. Install `DanceDanceErolution.apk`.
2. Open the game and play offline.
3. Import `.DDELV` charts from the editor.
4. Use the community, friends, chat, and online battles after connecting a deployed server.

The APK does not require a computer to play, import charts, save local progress, or use local charts. The Node.js server is only needed for accounts, community features, friends, private messages, and online battles.

## Contents

- `DanceDanceErolution.html` — the complete game client.
- `DanceDanceErolution.js` — the Node.js account, community, battle, and level server.
- `DanceDanceErolution.apk` — the Android WebView debug build.
- `DanceDanceErolution.zip` — the complete source and release package.
- `data/` — account, session, level, social, battle, anticheat, and audio storage.

## Features

- Multiple languages, including Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Russian, Polish, and Arabic.
- Arabic automatically switches to RTL layout.
- Level selection, difficulty unlocking, scoring, combo tracking, judgments, and non-modal results.
- Tap, Hold, and Drag notes with independent hit effects.
- Level editor with audio import, beat analysis, AI-assisted chart generation, manual editing, testing, and `.DDELV` export/import.
- `.DDELV` files contain the complete level package: audio, metadata, difficulty data, all charts, and notes. Legacy note formats such as `click`, `slide`, `flick`, `lane`, `track`, `duration`, and `endTime` are normalized to `tap`, `hold`, and `drag` while preserving the original data.
- Community levels with comments, ratings, likes, dislikes, difficulty voting, reporting, and author deletion.
- Accounts, friends, private messages, friend invitations, real-time score progress, battle results, and rank changes.
- The server validates battle results and stores reports.

## DDELV Format

A `.DDELV` file is a JSON level package. The minimum required fields are:

```json
{
  "format": "DDELV",
  "formatVersion": 1,
  "name": "Example Chart",
  "duration": 120,
  "bpm": 120,
  "charts": {
    "EZ": [],
    "HD": [],
    "IN": [],
    "AT": [],
    "SP": []
  }
}
```

Each note uses the current format:

```json
{
  "type": "tap",
  "time": 12.5,
  "x": 42
}
```

Hold notes include an end time:

```json
{
  "type": "hold",
  "time": 12.5,
  "x": 58,
  "end": 14.0,
  "duration": 1.5
}
```

Drag notes use the same time and position fields as Tap:

```json
{
  "type": "drag",
  "time": 15.0,
  "x": 74
}
```

Legacy fields are accepted during import:

- `t`, `startTime`, and `start` are converted to `time`.
- `endTime`, `stopTime`, `duration`, `d`, and `length` are converted to `end` or `duration`.
- `lane`, `key`, `track`, `column`, and `rail` are converted to `x`.
- `click`, `hit`, `normal`, and similar aliases become `tap`.
- `long`, `longpress`, `press`, and similar aliases become `hold`.
- `slide`, `slider`, `flick`, `swipe`, and `move` become `drag` or `hold` according to the legacy type and duration.
- The original note object is preserved under `legacy` for compatibility and inspection.

Audio can be embedded as a data URL:

```json
{
  "audioName": "song.mp3",
  "audioMime": "audio/mpeg",
  "audioDataUrl": "data:audio/mpeg;base64,...",
  "audioEmbedded": true
}
```

Audio files up to 25 MB are embedded by default. Larger files keep their external URL or must be hosted separately.

## Optional Server

The server is not required for offline play. To enable accounts, community levels, friends, chat, and battles, deploy `DanceDanceErolution.js` to a Node.js 18+ hosting provider or VPS.

For local testing only:

```bash
node DanceDanceErolution.js
```

The default local address is:

```text
http://localhost:8787
```

To change the port:

```bash
PORT=8080 node DanceDanceErolution.js
```

## Connecting the Client to the Server

### Same Origin

If the game is served by `DanceDanceErolution.js`, it automatically uses the current origin for `/api/...` requests.

### Separate Static Hosting

If `DanceDanceErolution.html` is hosted on GitHub Pages, a CDN, or another static host, add this before the game script:

```html
<script>
window.DDE_COMMUNITY_API = {
  baseUrl: 'https://your-backend-domain'
};
</script>
```

The anticheat endpoint can be configured separately:

```html
<script>
window.DDE_COMMUNITY_API = {
  baseUrl: 'https://your-backend-domain',
  antiCheatUrl: 'https://your-backend-domain/api/anticheat'
};
</script>
```

## API Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Health check |
| POST | `/api/auth/register` | Register an account and return a session token |
| POST | `/api/auth/login` | Log in and return a session token |
| POST | `/api/auth/logout` | End the current session |
| GET | `/api/account` | Get the current account and statistics |
| POST | `/api/account/profile` | Change the nickname and update level author names |
| GET | `/api/levels` | List community levels |
| POST | `/api/levels` | Publish or update a level, optionally including audio data |
| POST | `/api/levels/:id/action` | Publish, unpublish, like, dislike, rate, vote on difficulty, comment, react to comments, or report |
| DELETE | `/api/levels/:id` | Delete a level and its audio |
| GET | `/api/levels/:id/download` | Download a `.DDELV` file |
| GET | `/api/levels/:id/audio` | Download level audio |
| POST | `/api/anticheat` | Submit an anticheat report |
| GET | `/api/anticheat` | View saved anticheat reports |
| GET | `/api/friends` | Get friends, incoming requests, and outgoing requests |
| POST | `/api/friends/request` | Send a friend request by username or player ID |
| POST | `/api/friends/requests/:id/accept` | Accept a friend request |
| POST | `/api/friends/requests/:id/decline` | Decline a friend request |
| POST | `/api/friends/remove` | Remove a friend relationship |
| GET | `/api/friends/messages?friendId=...` | Get private messages |
| POST | `/api/friends/message` | Send a private message |
| POST | `/api/battles/result` | Submit a battle result |
| POST | `/api/battle-reports` | Report suspicious battle behavior |
| GET | `/api/battles/rooms` | Get the current player's battle rooms |
| POST | `/api/battles/invite` | Invite a friend to a chart battle |
| POST | `/api/battles/rooms/:id/accept` | Accept a battle invitation |
| POST | `/api/battles/rooms/:id/decline` | Decline a battle invitation |
| POST | `/api/battles/rooms/:id/cancel` | Cancel a pending or active room |
| POST | `/api/battles/rooms/:id/progress` | Report live score and progress |
| GET | `/api/battles/rooms/:id` | Poll room status, opponent progress, and final results |
| POST | `/api/battles/rooms/:id/finish` | Mark the current player as finished and settle the battle when both players complete it |

## Data Storage

- `data/users.json` — account names, nicknames, password salts, and scrypt password hashes.
- `data/sessions.json` — login tokens and session timestamps.
- `data/levels.json` — levels, comments, ratings, likes, and reports.
- `data/social.json` — friend requests, friendships, private messages, battles, and battle reports.
- `data/audio/` — uploaded level audio.
- `data/anticheat.json` — client-side anomaly reports.

The current version is suitable for personal or small-scale communities. Before public operation, add rate limiting, audio validation, moderation tools, database backups, HTTPS, session expiration, and server-side replay validation.

## AI-Assisted Chart Generation

The editor can use the Doubao Seed API. The default configuration is:

```text
Base URL: https://ark.cn-beijing.volces.com/api/v3
Model: doubao-seed-2-1-pro-260915
```

The API key is stored only in the browser's local storage and is never written into a `.DDELV` file. If the key is missing, the request fails, or the model returns an invalid response, the editor falls back to local beat analysis and rule-based chart generation.

## Android APK

`DanceDanceErolution.apk` is a WebView debug build that supports:

- Fullscreen gameplay and orientation changes.
- Audio file selection.
- Local saves, IndexedDB, and WebView storage.
- `.DDELV` and community JSON downloads to `Download/DDE`.
- Community audio and `.DDELV` downloads.

The APK contains the client and `DanceDanceErolution.js` source, but it does not automatically start the Node.js backend on the phone. Offline gameplay, local charts, and local saves still work without a server. The official `Nine Circles` audio is embedded in the client. Accounts, friends, community features, chat, and online battles require a reachable Node.js backend.

The debug APK uses the Android debug signing key. For official release, create a separate release keystore and configure release signing in `android/app/build.gradle`.

## Friends, Chat, and Battles

Friendships, private messages, and battles are stored in `social.json`. Invitations, acceptance, decline, progress, completion, and settlement use HTTP polling instead of WebSocket.

Ranks begin at Bronze III. Every 100 points advances one small rank, and 1,500 points reaches Invincible King. The server generates the final winner, scores, and authoritative rank changes after both players finish.

## Anticheat

Client-side anticheat reports are useful for detecting anomalies, but they are not a complete trust system. Authoritative rankings and AP certification require server-side validation of input timing, judgments, audio timelines, device information, and replay data.

## Deployment

GitHub Pages can host `DanceDanceErolution.html`, but it cannot run `DanceDanceErolution.js`. Deploy the Node.js server to a platform such as Render, Railway, Fly.io, a VPS, or another Node.js hosting provider.

## Future Versions

DanceDanceErolution 2nd Mix can reuse the same community API and distinguish game versions through the `format` field.
