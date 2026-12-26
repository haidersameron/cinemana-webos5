#!/usr/bin/env python3
"""Generate a webOS Homebrew Channel custom repository (_site/) for GitHub Pages."""

import hashlib
import html
import json
import os
import shutil
import sys


def main():
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    out_dir = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(root, "_site"))
    base_url = os.environ.get(
        "HBCHANNEL_BASE_URL",
        "https://haidersameron.github.io/cinemana-webos5",
    ).rstrip("/")
    source_url = os.environ.get(
        "HBCHANNEL_SOURCE_URL",
        "https://github.com/haidersameron/cinemana-webos5",
    ).rstrip("/")

    with open(os.path.join(root, "appinfo.json"), "r", encoding="utf-8") as f:
        appinfo = json.load(f)

    app_id = appinfo["id"]
    version = appinfo["version"]
    app_type = appinfo.get("type", "web")
    title = appinfo.get("title", "Cinemana TV")
    app_desc = appinfo.get("appDescription", "Cinemana TV for LG webOS 5.6")

    ipk_filename = f"{app_id}_{version}_all.ipk"
    ipk_src = os.path.join(root, "dist", ipk_filename)
    if not os.path.isfile(ipk_src):
        sys.stderr.write(f"ERROR: Built IPK not found at {ipk_src}. Run scripts/build-ipk.sh first.\n")
        sys.exit(1)

    with open(ipk_src, "rb") as f:
        ipk_bytes = f.read()
    ipk_sha256 = hashlib.sha256(ipk_bytes).hexdigest()
    ipk_size_kb = len(ipk_bytes) / 1024.0

    if os.path.exists(out_dir):
        shutil.rmtree(out_dir)
    os.makedirs(out_dir, exist_ok=True)

    # Copy IPK and icons into published site root
    shutil.copy2(ipk_src, os.path.join(out_dir, ipk_filename))
    for icon_name in ("icon.png", "largeIcon.png"):
        icon_src = os.path.join(root, icon_name)
        if os.path.isfile(icon_src):
            shutil.copy2(icon_src, os.path.join(out_dir, icon_name))

    icon_url = f"{base_url}/largeIcon.png"
    ipk_url = f"{base_url}/{ipk_filename}"
    manifest_filename = f"{app_id}.manifest.json"
    manifest_url = f"{base_url}/{manifest_filename}"
    desc_url = f"{base_url}/description.html"

    manifest = {
        "id": app_id,
        "version": version,
        "type": app_type,
        "title": title,
        "appDescription": app_desc,
        "iconUri": icon_url,
        "sourceUrl": source_url,
        "rootRequired": False,
        "ipkUrl": ipk_url,
        "ipkHash": {
            "sha256": ipk_sha256,
        },
    }

    with open(os.path.join(out_dir, manifest_filename), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    apps_catalog = {
        "paging": {
            "page": 1,
            "count": 1,
            "maxPage": 1,
            "itemsTotal": 1,
        },
        "packages": [
            {
                "id": app_id,
                "title": title,
                "iconUri": icon_url,
                "manifestUrl": manifest_url,
                "shortDescription": app_desc,
                "fullDescriptionUrl": desc_url,
                "category": "entertainment",
                "manifest": manifest,
            }
        ],
    }

    with open(os.path.join(out_dir, "apps.json"), "w", encoding="utf-8") as f:
        json.dump(apps_catalog, f, ensure_ascii=False, indent=2)
        f.write("\n")

    # TV-friendly HTML description rendered inside Homebrew Channel DetailsPanel
    description_html = f"""<h3>{html.escape(title)} v{html.escape(version)}</h3>
<p>{html.escape(app_desc)}</p>
<ul>
  <li>Direct Shabakaty Cinemana Android-parity API with automatic .cc / .com failover</li>
  <li>Native HTML5 video player with startup/stall watchdogs and codec quality auto-fallback</li>
  <li>Multi-format RTL Arabic &amp; English subtitles (VTT, SRT, ASS/SSA, UTF-8 &amp; Windows-1256)</li>
  <li>Two-tier SWR cache (Memory LRU + IndexedDB) tuned for LG webOS 5.6 (Chromium 68 / k6lp)</li>
  <li>Full LG 5-way remote &amp; Magic Remote navigation</li>
</ul>
<p><strong>Package:</strong> {html.escape(ipk_filename)} ({ipk_size_kb:.1f} KB)<br/>
<strong>SHA-256:</strong> <code>{ipk_sha256}</code></p>
"""
    with open(os.path.join(out_dir, "description.html"), "w", encoding="utf-8") as f:
        f.write(description_html)

    # Human-friendly landing page when visited in a phone or desktop browser
    repo_url = f"{base_url}/apps.json"
    index_html = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html.escape(title)} — webOS Homebrew Channel Repository</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #090A0D; color: #F1F5F9; margin: 0; padding: 36px 20px; }}
    .card {{ max-width: 720px; margin: 0 auto; background: #13151B; border: 1px solid rgba(255,255,255,0.12); border-radius: 16px; padding: 32px; }}
    .head {{ display: flex; align-items: center; gap: 18px; margin-bottom: 20px; }}
    .head img {{ width: 72px; height: 72px; border-radius: 14px; }}
    h1 {{ margin: 0; font-size: 26px; }}
    .ver {{ display: inline-block; margin-top: 6px; padding: 3px 10px; border-radius: 999px; background: rgba(229,9,20,0.2); border: 1px solid rgba(229,9,20,0.5); color: #fff; font-size: 13px; font-weight: 700; }}
    .box {{ background: #0D0F14; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; padding: 14px 16px; font-family: monospace; font-size: 14px; word-break: break-all; margin: 14px 0; color: #34D399; }}
    a.btn {{ display: inline-block; margin-top: 12px; margin-right: 10px; padding: 11px 18px; border-radius: 10px; text-decoration: none; font-weight: 700; color: #fff; background: #E50914; }}
    a.btn.sec {{ background: #1F2430; }}
    p, li {{ color: #CBD5E1; line-height: 1.6; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="head">
      <img src="largeIcon.png" alt="{html.escape(title)}" />
      <div>
        <h1>{html.escape(title)}</h1>
        <span class="ver">v{html.escape(version)} • LG webOS 5.6</span>
      </div>
    </div>
    <p>Add this custom repository URL inside <strong>Homebrew Channel → Settings → Add repository</strong> on your LG TV:</p>
    <div class="box">{html.escape(repo_url)}</div>
    <p>Whenever a new version is pushed to <code>main</code>, GitHub Actions automatically rebuilds the IPK and updates this feed so Homebrew Channel offers an <strong>Update</strong> button directly on your TV.</p>
    <a class="btn" href="{html.escape(ipk_filename)}">Download IPK ({ipk_size_kb:.1f} KB)</a>
    <a class="btn sec" href="apps.json">View apps.json</a>
    <a class="btn sec" href="{html.escape(source_url)}">GitHub Repo</a>
  </div>
</body>
</html>
"""
    with open(os.path.join(out_dir, "index.html"), "w", encoding="utf-8") as f:
        f.write(index_html)

    # Disable Jekyll on GitHub Pages
    with open(os.path.join(out_dir, ".nojekyll"), "w", encoding="utf-8") as f:
        f.write("")

    print(f"Generated Homebrew Channel repository in {out_dir}")
    print(f"  Feed URL : {repo_url}")
    print(f"  Package  : {ipk_filename} ({ipk_size_kb:.1f} KB)")
    print(f"  SHA-256  : {ipk_sha256}")


if __name__ == "__main__":
    main()
