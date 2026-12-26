# Cinemana TV for LG webOS 5.6 (v3.1.7)

A fast, lightweight 10-foot Smart TV application for **Shabakaty Cinemana**, engineered specifically for **LG webOS 5.6 (Chromium 68 / k6lp)** televisions.

## Key Features

- **Native LG webOS 5.6 / Chromium 68 Performance**: Zero-dependency ES5 JavaScript and GPU-friendly CSS (no optional chaining, no `backdrop-filter`, no `box-shadow`, no flex `gap`) tuned for 1.5 GB RAM TVs (`k6lp`).
- **Android-Parity API & Smart Failover**: Direct `/api/android/` endpoints with automatic `.cc` ↔ `.com` host failover, `Promise.allSettled` parallel bundles, group-based request cancellation (including `prefetch`), signed CDN URL expiry guard (`Expires` & `X-Amz-Date`/`X-Amz-Expires`), and clean Offline Retry UI (`live` default mode, with optional Demo preview).
- **Two-Tier SWR Cache + Separated Controls**: In-memory LRU (36 entries) + IndexedDB with TTL & Stale-While-Revalidate, decoupled temporary cache clearing (preserving Favorites, Watchlist, History, and Resume Progress), plus a one-click circular Refresh button at the top of Home.
- **Native HTML5 TV Video Player**:
  - Direct CDN playback with 15s startup watchdog, 18s stall watchdog, automatic `MediaError` codec quality fallback (`2160p` → `1080p` → `720p`...), and seamless quality switching.
  - Multi-format RTL Arabic/English subtitle engine (`.vtt`, `.srt`, `.ass`/`.ssa`) with UTF-8 / UTF-16 / Windows-1256 auto-decoding, 5 font sizes (`36px`–`82px`), 5 colors, Box/Outline styles, timing sync offset, and 120ms sync timer.
  - Skip Intro, Up Next countdown aligned with episode end, and automatic next-episode queuing in Continue Watching.
- **10-Foot Remote & Magic Remote Navigation**: Full 5-way D-Pad spatial navigation, LG Back (`461`) & hardware media transport keys, native webOS system keyboard for typo-tolerant search, and exact focus/scroll restoration.

## Installing & Updating via Homebrew Channel (Recommended)

1. Open **Homebrew Channel** on your LG webOS TV.
2. Go to **Settings → Add repository**.
3. Enter this repository URL:
   ```text
   https://haidersameron.github.io/cinemana-webos5/apps.json
   ```
4. Return to the main list, select **Cinemana TV**, and click **Install** (or **Update** whenever a new version is pushed to `main`).

*(Tip: From a PC with `ares-cli`, you can pre-fill the URL on your TV without typing it on the remote:)*
```bash
ares-launch --device myTV org.webosbrew.hbchannel -p '{"launchMode":"addRepository","url":"https://haidersameron.github.io/cinemana-webos5/apps.json"}'
```

## Building & Installing Manually

```bash
# Build unminified IPK package into dist/
bash scripts/build-ipk.sh

# Install onto a paired LG TV via ares-cli (or use webOS Dev Manager / Homebrew Channel)
ares-install --device myTV dist/com.cinemana.webos5_3.1.7_all.ipk
ares-launch --device myTV com.cinemana.webos5
```

## Local Browser Preview

```bash
python3 -m http.server 8080
```
Open `http://localhost:8080` and navigate with Arrow keys, `Enter`, `Escape`, or mouse.
