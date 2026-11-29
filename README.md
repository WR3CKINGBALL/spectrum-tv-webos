# Spectrum TV for a jailbroken 2019 LG TV (webOS 4)

A homebrew app that runs Spectrum's own web player (watch.spectrum.net) on an LG TV that
Spectrum doesn't support (they support 2021 and newer). Built for the LG 49UM6900PUA,
webOS 4.10, which has a Chrome 53 web engine and the Homebrew Channel.

Current version: **0.1.20**.

> **Unofficial.** This project isn't made, endorsed or supported by Spectrum or Charter
> Communications. It needs your own Spectrum TV subscription and sign-in, plays video only
> through the TV's built-in DRM, and doesn't bypass or alter any copy protection. Use it at your
> own risk; rooting a TV and running homebrew on it is too.

## Using it with the remote

**Live TV**
- **Down** opens the player bar. It hides after 7 seconds without a key press; any key keeps it open.
- **Up** goes to Spectrum's menu at the top of the screen. It stays open while you use it.
- **Left / Right** on the bar move between its buttons; Left from the first button opens the
  channel list on the left. It stays open while you scroll with Up / Down; OK tunes.
- **Number keys**: type a channel number; it tunes 3 seconds after the last digit.
- **Back** undoes one step: closes a dialog, then the channel list, then the bar.
- Volume is the TV's own: the player's volume and fullscreen buttons are removed.

**Everywhere**
- Arrows move the white highlight, OK clicks.
- OK on a text box opens the on-screen keyboard.
- **Yellow / Green** zoom the page in / out, **Red** resets the zoom.

**Sign-in**: the Spectrum sign-in pages are laid out for a widescreen TV (big title top-left,
form on the left, "Forgot username / password" on the right, no Feedback or Spanish links).
On your home network Spectrum usually offers "You're signing in as ..."; the app highlights
Continue for you.

Video plays with Widevine at up to 1280x720.

## How it works

The TV can play Spectrum's protected video: its web engine supports Widevine, the DRM
Spectrum's player uses. What it can't do is *read* Spectrum's JavaScript, which is written
in 2020-2022 syntax that Chrome 53 (2016) rejects. So:

1. **Launcher** (`app/index.html`) waits for the helper server, then opens
   `https://watch.spectrum.net/`. The app presents itself as desktop Chrome
   (`appinfo.json` → `vendorExtension.userAgent`, plus a current Chrome version reported by
   the user script, because Spectrum requires Chrome 142 or newer).
2. **User script** (`src/` → `webOSUserScripts/userScript.js`), which webOS injects into every
   page the app opens:
   - adds missing browser features (core-js plus `src/shims.js`);
   - reroutes every `.js` file the page loads to the helper server, and re-runs converted
     copies of the page's first bundles (webOS injects the script after they've failed);
   - prefers Widevine over PlayReady (PlayReady only gets 360p);
   - sends only the origin as the referrer to other sites (Spectrum's sign-in checks it);
   - the remote controls above (`src/keyboard.js` is the on-screen keyboard);
   - the TV layout of the sign-in pages;
   - logs page errors and request URLs/statuses (never what you type) to the helper.
3. **Helper server** (`app/server/server.js`, on the TV's own Node 0.12, 127.0.0.1:8765)
   downloads each script from Spectrum, converts it to Chrome 53 syntax with esbuild (armv7
   binary) and caches it in `/var/lib/spectrumtv/cache`. Sign-in pages use JavaScript
   modules, which it bundles into one file. The first start after a Spectrum update takes
   10-20 seconds to convert; after that it's instant.
4. **Boot scripts** (copied to `/var/lib/webosbrew/init.d/` by the installer; the Homebrew
   Channel runs them at every boot):
   - `app/certs/40-spectrumtv-certs` adds 76 newer root certificates from Mozilla's list
     (`app/certs/extra-roots.pem`) to the TV's trust store. Without them Spectrum's sign-in
     security check (GlobalSign Root R46) can't load and sign-in never finishes.
   - `app/server/41-spectrumtv-helper` starts the helper server. The app can't start it itself.

Video, DRM licences, sign-in and Spectrum's APIs go straight to Spectrum. Only `.js` files
pass through the helper, and nothing touches or bypasses the DRM.

## Install from a release

You need a 2019-2020 LG TV with webOS 4 that's rooted, with the
[Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) and its SSH server on.

1. From the [latest release](https://github.com/WR3CKINGBALL/spectrum-tv-webos/releases/latest),
   download `org.local.spectrumtv_<version>_all.ipk` and `tv_install.sh`.
2. In a terminal in the download folder (Windows 10/11, macOS or Linux), with your TV's IP
   address (the root password is `alpine` unless you changed it):
   ```sh
   scp org.local.spectrumtv_0.1.20_all.ipk root@<tv-ip>:/tmp/spectrumtv.ipk
   scp tv_install.sh root@<tv-ip>:/tmp/tv_install.sh
   ssh root@<tv-ip> sh /tmp/tv_install.sh
   ```
   It should print `install: installed`.
3. Reboot the TV once, then open **Spectrum TV** from the app list and sign in.

Use `tv_install.sh` rather than installing the `.ipk` some other way: it also puts the two boot
scripts in place (see "How it works"), and without them the app can't start or sign in.

## Build and install

Needs Python 3, Node 22, PuTTY (`plink`) and Git Bash on the PC. The TV must be rooted, with
the Homebrew Channel and its SSH server on. Copy `tools/tv.env.example` to `tools/tv.env` and
fill in your TV's IP address and SSH host key (that file stays out of git).

```sh
tools/deploy.sh            # build dist/*.ipk and install it on the TV (doesn't open it)
tools/deploy.sh --launch   # ...and open it on the TV
```

The installer also puts the two boot scripts in place, so this works on a freshly reset TV
too (reboot the TV once afterwards to be safe).

**Avoid installing while someone is watching, and avoid reinstalling or restarting the app
several times in a row.** Every restart leaves a Spectrum stream session open; about three
within 15 minutes makes every channel fail (404 "UNKNOWN-ID") for roughly 30 minutes.
`deploy.sh` closes the Spectrum page first (`tools/cdp_blank.js`) to reduce this.

Uninstall: remove it in the Homebrew Channel, then over SSH delete
`/var/lib/webosbrew/init.d/40-spectrumtv-certs`, `/var/lib/webosbrew/init.d/41-spectrumtv-helper`
and the folder `/var/lib/spectrumtv`, and reboot.

Other tools:
- `tools/build.py` builds the `.ipk` only.
- `tools/make_polyfills.mjs` rebuilds `src/vendor/core-js.min.js` (run `npm i` in `tools/` first).
- `tools/make_icons.py` redraws the icons.
- `tools/c53_test.mjs` tests in Chromium 53 on the PC.
- `vendor/esbuild-linux-arm` is the esbuild binary from the npm package `@esbuild/linux-arm`
  (see the `.VERSION.txt` next to it).

## When something goes wrong

On the TV (over SSH):
- `/tmp/spectrumtv.log` has the helper's log plus page events (lines with `page`): errors,
  request URLs and statuses, video size changes, the DRM in use.
- `/tmp/spectrumtv-server.out` has the helper's startup output.
- `sh /media/developer/apps/usr/palm/applications/org.local.spectrumtv/server/start.sh` starts the helper by hand.

From the PC, while the app is open, the web inspector is at `http://<tv-ip>:9998`, and
`tools/debug/` has scripts that use it (Node 22; `<page>` is part of the page's URL, e.g.
`watch.spectrum.net`):
- `node tools/debug/cdp_eval.js <tv-ip> <page> <file.js>` runs a script in the page and prints the result
  (`pw_empty.js`, `video_state.js` and `state_check.js` are ready-made ones).
- `node tools/debug/cdp_shot.js <tv-ip> <page> <out.png>` takes a screenshot (the video itself shows black).
  **On a sign-in page, run `pw_empty.js` first: a screenshot can show a typed password.**
- `cdp_console.js`, `cdp_console_err.js`, `cdp_exc.js`: console messages and exceptions.
- `cdp_net.js`: network requests (URLs and statuses only).
- `cdp_keys.js`: sends remote key presses.
- `cdp_bp.js`, `cdp_bp2.js`: breakpoints in Spectrum's code.
- `cdp_profile.js`: what's using the page's CPU.
- `minver.js <file.js>`: the oldest JavaScript version a file parses as (needs `npm i` in `tools/`);
  Chrome 53 handles ES2016.

Useful switches (set in the inspector console, then reopen the app):
- `localStorage['spx-drm'] = 'playready'` switches back to PlayReady.

## Licence

Copyright (C) 2026 WR3CKINGBALL. This project is free software under the GNU General Public
License, version 3; see [LICENSE](LICENSE).

## Credits

Bundled third-party parts (esbuild, core-js, Mozilla's root certificates) keep their own
licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
