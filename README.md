# Geolier Tidal Addon for Eclipse Music

> Ported from **8SPINE** (`Geolier_tidal.8spine` v3.2.5 by Geolier2 / Esposito) into a fully native **[Eclipse Music](https://eclipsemusic.app)** HTTP Addon.

Provides lossless streaming from Tidal with **Hi-Res Lossless (up to 24-bit / 192 kHz)**, **Dolby Atmos (Spatial Audio)**, **Apple Music high-resolution metadata enrichment**, and **instant ISRC resolution** for Eclipse features (Home, Radio, Discover, Daily Mix, Autoplay).

---

## 🌟 Features

- **Full Eclipse Addon Protocol Implementation**:
  - `GET /manifest.json`: Addon discovery, logo, and quality settings.
  - `GET /search?q={query}`: High-precision search enriched with Apple Music 1000x1000 artwork, ISRC codes, and album data.
  - `GET /stream/{id}`: Stream resolution returning direct Tidal HLS manifests (`.m3u8`) with full playback routing fields (`codec: "flac"`, `container: "fmp4"`, `manifest: "hls"`, `sampleRate`, `bitDepth`).
  - `GET /resolve-isrc?isrc={isrc}`: Direct ISRC track mapping used by Eclipse before fallback searches.
  - `GET /album/{id}`: Native in-app album browsing.
  - `GET /artist/{id}`: Native in-app artist details and catalog.
  - `GET /resolve?title=...&artist=...`: Fallback matching engine.
- **Audio Formats & Spatial Audio**:
  - **Hi-Res Lossless FLAC**: Up to 24-bit / 192 kHz (auto-detects and selects highest available bit depth and sample rate).
  - **Lossless FLAC**: 16-bit / 44.1 kHz standard CD quality.
  - **Dolby Atmos**: `EAC3_JOC` spatial audio streams when available.
  - **AAC**: 320 kbps (AAC-LC) and 96 kbps (HE-AAC v1).
- **Multi-Node Failover & Resilience**:
  - Automatic rotation across distributed proxy nodes (`naplespoiler`, `nikushgang`, `francescone`).
  - Header authentication (`User-Agent: 8SPINE`) required by the upstream nodes.
  - Secondary fallback to Monochrome direct FLAC stream endpoint (`https://tracks.monochrome.st`).
- **Flexible Deployment**:
  - Local Node.js server (runs on Mac/PC/Linux).
  - Docker & Docker Compose.
  - Cloudflare Workers (serverless edge deployment with 0 latency).
  - Vercel Serverless Functions.

---

## 🚀 Quick Start (Local)

### 1. Requirements
- Node.js 18+ installed

### 2. Install & Start
```bash
cd eclipse-geolier-tidal
npm install
npm start
```

The server binds to `0.0.0.0:3000` so it is accessible on your local Wi-Fi network from iOS devices running Eclipse Music:
```
=======================================================
 Geolier Tidal Addon for Eclipse Music
 Version: 3.2.5
 Listening on: http://0.0.0.0:3000
 Manifest URL: http://0.0.0.0:3000/manifest.json
=======================================================
```

### 3. Add to Eclipse Music
1. In Eclipse Music on your device, open **Settings** > **Addons**.
2. Tap **Add Addon** (or paste URL).
3. Enter your manifest URL:
   - On Mac (same machine): `http://localhost:3000/manifest.json`
   - On iPhone / iPad (same Wi-Fi): `http://<YOUR_COMPUTER_LOCAL_IP>:3000/manifest.json` (e.g. `http://192.168.1.100:3000/manifest.json`).
4. Tap **Install**. The addon will appear in the Search provider dropdown!

---

## ☁️ Cloud Deployments (Access Anywhere)

### Option A: Netlify (Recommended - Free & 24/7)

Deploy directly to Netlify using serverless functions:

1. **Push this repo to GitHub** (see instructions below).
2. Go to **[app.netlify.com](https://app.netlify.com)** and log in.
3. Click **Add new site** > **Import an existing project** > **GitHub**.
4. Select your `eclipse-geolier-tidal` repository.
5. Netlify will auto-detect `netlify.toml` and configure everything automatically. Click **Deploy**.
6. Copy your site URL (e.g., `https://your-site.netlify.app/manifest.json`) and paste it into Eclipse Music!

*Or deploy from the command line using Netlify CLI:*
```bash
npx netlify deploy --prod
```

### Option B: Cloudflare Workers

Deploy directly to Cloudflare's global edge network:

```bash
# 1. Install Wrangler if needed
npm install -g wrangler

# 2. Login to Cloudflare
wrangler login

# 3. Deploy
wrangler deploy
```

Once deployed, copy your worker URL (e.g., `https://eclipse-geolier-tidal.<your-subdomain>.workers.dev/manifest.json`) and paste it into Eclipse Music!

### Option B: Vercel

```bash
npm install -g vercel
vercel deploy --prod
```

Paste your Vercel deployment URL into Eclipse: `https://<your-project>.vercel.app/manifest.json`.

### Option C: Docker / Self-Hosted

```bash
docker compose up -d
```

---

## ⚙️ Configuration & Quality Settings

Eclipse Music automatically displays the settings defined in `manifest.json`. You can also configure parameters via query string:

| Parameter | Type | Default | Options | Description |
|---|---|---|---|---|
| `quality` | string | `FLAC_HIRES` | `FLAC_HIRES`, `FLAC`, `EAC3_JOC`, `AACLC`, `HEAACV1` | Target audio quality |
| `preferAtmos` | boolean | `false` | `true`, `false` | Prefer Dolby Atmos (`EAC3_JOC`) when available |
| `fallbackQuality` | string | `FLAC_HIRES` | `FLAC_HIRES`, `FLAC`, `AACLC`, `HEAACV1` | Fallback quality when Dolby Atmos is unavailable |

---

## 🧪 Testing

A verification test suite is included:

```bash
node test_addon.js
```

This verifies:
1. Manifest validity against the Eclipse specification.
2. Search query and Apple Music metadata enrichment.
3. Tidal stream resolution with HLS routing headers (`codec`, `container`, `bitDepth`, `sampleRate`).
4. ISRC track resolution.
5. Dolby Atmos stream negotiation.

---

## 🔐 Reverse-Engineering & Technical Notes

The original 8SPINE module (`Geolier_tidal.8spine`) was protected by 8SPINE's custom Hermes bytecode obfuscation and cryptographic cipher (`8SM1.`):
- **Base16 Alphabet**: Custom 16-character alphabet `8spinezkxvqrwmht` representing hex values `0x0` through `0xF`.
- **Master Secret**: `8SPINE::prana::deezer-arl::v1::a7f3c1e9b2d84056` (derived from seed `2233412666` and decoded base16 token).
- **Cipher**: 16-byte Nonce + 16-byte HMAC/Auth Tag + XOR stream cipher indexed with counter blocks.
- **Node Authentication**: Requests to Tidal proxy workers require `User-Agent: 8SPINE` to avoid upstream blocking.

This repository bundles the cleanly reconstructed logic natively without requiring the 8SPINE runtime or Android emulation.

---

## 📄 License

MIT

VANI Music deployment trigger.
