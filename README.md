# QTHClock

A shack display built around **your station**. It combines HamClock's at-a-glance operating info with DXLook-style live signal reports, but only shows what matters to you:

- **My signal:** who is hearing you right now on each band, the **average signal report** you're getting (each station's latest report, averaged per mode), and the farthest station (PSK Reporter + RBN).
- **Bands now:** the one place for band-by-band information (last 15 minutes). For each band and continent, the number is how many DX stations there were heard *strongly* (a signal a modest station could work: CW/RTTY ≥ 15 dB, FT8 ≥ −10 dB) by skimmers and cluster spotters within about 500 miles of you; brighter means more. The busiest band is highlighted, and one summary line says it ("Most DX on 15 m · open up to 10 m"). The summary starts with **MUF and foF2 for your grid** (from KC2G's ionosphere map), and a last column gives each band's verdict: **Heard now** when DX is being heard on it right now; otherwise, from the ionosphere over your grid and the Sun's height at your QTH: **Closed** (above the MUF), **Marginal** (within 15% of the MUF), **Near & far** (under foF2: NVIS and skip) or **Open for DX**. The low bands follow the time of day: by day (Sun more than 6° up) the D layer absorbs them, so 160 m is **Absorbed**, 80 m **Near only** (NVIS) and 60/40 m **Regional** (up to roughly 1,500 km); around sunrise and sunset (Sun within 6° of the horizon) they show **Gray line DX**; at night they follow the MUF and foF2. Live evidence always wins over the model, so a band that's working never shows as closed. Where *you* are being heard is on the map (the lines to each station hearing you) and in *My signal*, not here. Raw skimmer totals aren't used, because big skimmers hear far more than you can. Refreshed once a minute; the rows shrink to fit the panel.
- **On air:** the band and mode you're on, worked out from who's hearing you (like HamSpotter / HamAlert). No radio connection needed.
- **DE / DX:** your location and the DX station's — any station you click (or, with Wavelog, your last QSO partner): local time, sunrise and sunset, short- and long-path bearing and distance.
- **Map** of the whole world (flat, HamClock-style) with the gray line. Lines run from you to each **station hearing you** (the dot is where that station is); a white circle marks the DX. Colour = band. The gray line is a soft gradient through twilight.
- **Space weather**: a plain-language verdict (Good / Fair / Poor) on what space weather is doing to HF right now, then one line each for geomagnetic storms, radio blackouts from solar flares, polar absorption and sporadic E (only when they matter), and the next 3 days. When the *Bands now* panel is switched off, it also shows a strip of band chips (brightest = most DX near you; the same evidence as Bands now, so the two always agree). With no spots at all, upper-band status falls back to the MUF for your grid from KC2G's ionosphere map, then the nearest ionosonde, then a solar-flux estimate, labelled as an estimate. The raw numbers (SFI, Kp, solar wind, X-ray…) sit in one small line, with tooltips saying what each means; the aurora oval and Kp chart appear when the panel is tall enough.

Optional integrations, off unless you turn them on (see [Plugins](#plugins-wavelog-and-dx-hunter)):

- **Wavelog:** a **QSOs** panel with your latest QSOs, and your last QSO partner shown as the DX.
- **DX Hunter:** a **DXCC needed** panel, a NEED badge and map markers for the DXCC you still need that are on the air now.

Without them QTHClock needs nothing but your callsign and grid.

![QTHClock in demo mode](docs/screenshot.png)

Spots from everyone else in the world are filtered out on the server, so the screen stays calm and the feeds stay light.


## Windows (no Linux needed)

1. Download **[qthclock-windows-amd64.exe](https://github.com/jnunham/qthclock/releases/latest/download/qthclock-windows-amd64.exe)** from the [latest release](https://github.com/jnunham/qthclock/releases/latest) and put it somewhere you keep programs (your Documents or Desktop is fine; not *Program Files*, so it can update itself).
2. Double-click it. A small window opens saying QTHClock is running, and your browser opens the setup: callsign, grid, spot sources, what to show, and optional Wavelog / DX Hunter.
3. Keep the window open (minimise it). Closing it stops QTHClock.

Windows may say **"Windows protected your PC"** the first time, because the app isn't signed with a paid certificate: click **More info › Run anyway**. When Windows Firewall asks, allow **private networks** if you want other screens in the house (a TV, a tablet) to open `https://<this-PC's-IP>:8073`.

- **Start with Windows:** Settings (⚙ or press **s**) › *Start QTHClock when I log in to Windows*. It then starts minimised, without opening a browser.
- **Smooth on a Raspberry Pi:** panels only change the bits that changed (nothing is redrawn when nothing changed), they're drawn one per animation frame rather than all at once, and the map remembers station lines between redraws and draws in batches. On a Pi (ARM Linux browser) the decorative theme effects (glows, the scanline overlay, blinking cursors) are switched off automatically, since each makes every repaint costlier there; colours stay, and the Night theme keeps its red map. Add `?effects=full` to the address to keep the effects anyway, or `?effects=light` to use the lighter look on any screen.

**Updates:** an **Update available** button appears when a new version is released. **Update now** downloads it, checks its checksum, swaps it in and restarts; if the new version doesn't start, the previous one is put back automatically. It compares GitHub with the version that is actually **running** (each build is stamped with its commit), not just the folder, so pulling the code without rebuilding still shows the update. A version built by hand can't be identified, so the updater offers one update to rebuild it. The updater also gives files in the folder back to their owner if `git` was run there with `sudo` (that leaves root-owned files git can't write to, shown as *unpack-objects failed*), and when an update changes the updater itself it replaces its own container, so updater fixes arrive through the button too. If a check fails, the Updates section says why instead of "up to date".
- **Your settings** are in `%LOCALAPPDATA%\QTHClock` (config, layout, caches), so replacing the exe never loses them.
- On a Windows ARM laptop, use `qthclock-windows-arm64.exe`. The same release has builds for Raspberry Pi (`qthclock-linux-arm64`, or `-arm` for 32-bit), Linux PCs and Macs; they update themselves the same way.

## Run it in Docker (any Linux box, e.g. a mini PC)

QTHClock runs as one small container (about 7 MB binary, ~20 MB RAM). Copy and paste:

```bash
git clone https://github.com/jnunham/qthclock.git ~/qthclock
cd ~/qthclock && sudo docker compose up -d --build
```

Open `https://<this-machine's-IP>:8073`. Setup runs in the browser — no files to edit:

1. **Your station** — callsign, grid square, where spots come from (PSK Reporter, Reverse Beacon Network, a DX cluster of your choice), how far away a spotter can be, and an **admin password**.
2. **What to see** — layout (Balanced, Map only, Lists focus, Wall/TV) and panels.
3. **Optional integrations** — tick **Wavelog** and/or **DX Hunter** if you use them and you'll be asked for their details; leave both unticked if you don't. QTHClock works fully without them, and their panels only appear when they're on.

Change any of it later in Settings (⚙ or press **s**): *Station* reopens step 1, *Plugins* turns integrations on or off. Everything is stored in the Docker volume `qthclock_qthclock-data`, so rebuilding or updating keeps your settings. To use another port, create a file named `.env` containing `QTHCLOCK_PORT=8080` and run the command again.

**Updates:** when a new version is pushed to GitHub, an **Update available** button appears in the top bar (checked hourly; Settings › Updates › *Check now* checks immediately). Click it, then **Update now**: the button shows progress while it pulls the new code, rebuilds and restarts QTHClock, and every open screen reloads by itself. If the new version doesn't pass its health check, the previous one is put back automatically.

This is done by the small `updater` container in `compose.yaml`. It needs access to Docker to rebuild QTHClock, so it has no open port: only QTHClock can reach it, with a token the two share. It won't touch the folder if you've edited files in it by hand. Don't want it? Delete the `updater:` service (and the two `QTHCLOCK_UPDATER_` lines) from `compose.yaml`, and update by hand with `git pull && sudo docker compose up -d --build`. If an update ever changes the updater itself, run that command once.

**Security:** QTHClock serves **HTTPS** on its port, with a certificate it creates on first start. Your browser warns about it once because it's self-signed (made by QTHClock, not a public authority): choose *Advanced › Proceed*. The certificate is kept across updates and restarts, so you only do this once per browser. After that, logins and API keys are encrypted on your network. Old `http://` links are redirected to `https://`. The certificate's fingerprint is in the log (`docker compose logs qthclock | grep fingerprint`) if you want to compare it with what the browser shows. To make the certificate match the address you type, put `QTHCLOCK_TLS_NAMES=192.168.1.50` (this machine's address) in `.env`; that remakes the certificate once, so accept it once more. To use your own certificate (e.g. from mkcert, which removes the warning), put `cert.pem` and `key.pem` in the data volume's `tls/` folder and delete `tls/generated`.

Watching the clock needs no login, so wall screens just work. **Changing anything** (settings, plugins, updates) needs the admin password you set in the setup wizard; a screen stays signed in for 30 days. Existing installs are asked to create one the first time something is changed. After 5 wrong passwords, that address waits before it can try again. Forgot it? `sudo docker compose exec qthclock /app/qthclock -config /data/config.json -reset-password`, then set a new one in the browser.

Wavelog and DX Hunter often use self-signed certificates. With "Accept a self-signed certificate" ticked, QTHClock remembers the certificate it sees the first time and refuses any other afterwards (like SSH does), rather than accepting anything; saving the plugin settings again trusts a new one. The plugin form warns if an address is plain `http://`, because the key would cross the network unencrypted.

**Logs:** `sudo docker compose logs --tail=100 qthclock`  ·  **Connection tests:** `sudo docker compose exec qthclock /app/qthclock -config /data/config.json -check-dxhunter` (or `-check-wavelog`)

QTHClock only makes outgoing connections (RBN, PSK Reporter, NOAA and, if you turn them on, your Wavelog and DX Hunter), so the container uses Docker's normal networking. If Wavelog or DX Hunter run on the same machine, give their address as the machine's LAN IP, not `localhost`.

## Install and run

QTHClock needs **only Go 1.22 or newer** to build and run. The web front end is already compiled (`web/dist`), so you don't need Node or TypeScript unless you change the front-end code.

### Raspberry Pi / Debian / Ubuntu

```sh
git clone https://github.com/jnunham/qthclock.git
cd qthclock
./scripts/install-prereqs.sh   # installs Go from go.dev (Debian's golang package is too old)
source ~/.profile              # once, so this terminal can find Go
make run
```

On first launch QTHClock asks for your **callsign** and **grid square** (in the terminal if you started it there, otherwise on the web page), then in the browser for spot sources, what to show and any optional plugins. To change them later, use **Settings › Station** and **Settings › Plugins**.

Then open **http://localhost:8073** on the Pi, or **https://&lt;pi-address&gt;:8073** from any computer on your network. The terminal prints both addresses.

### Other systems

Install Go 1.22+ from https://go.dev/dl/, then run `make run` (or, without make: `cd server && go build -o ../qthclock . && cd .. && ./qthclock`).

### Commands

| Command | What it does |
|---|---|
| `make run` | Build and start with live feeds |
| `make demo` | Fake traffic around your call; works with no internet |
| `make test` | Run the tests |
| `./scripts/install-prereqs.sh --dev` | Also installs Node + TypeScript, for editing `web/src` |
| `make watch` | Recompile the front end on save (needs `--dev` prereqs) |

Press **s**, or click the gear, for layout, text size, theme and filters. Kiosk example: `http://pi:8073/?preset=wall&scale=1.6&theme=night`.

### Hands-off operation (wall monitor)

QTHClock is built to run on a screen nobody touches:

- **It follows you on the air.** The top bar shows the band and mode you're being spotted on (from PSK Reporter / RBN reports of your call over the last 10 minutes). The map fades the other bands, and "My signal" and "Bands now" highlight your band. To turn this off, untick Settings › On air › Follow my spots.
- **The DX box** shows a station you click on the map or in a list for 3 minutes. With the Wavelog plugin on, it otherwise shows your last QSO (for 2 hours). The farthest station hearing you is listed under "My signal".
- **The whole world is always on the map**: from the north of Greenland (84°N) all the way to the South Pole, so Antarctic bases show too. The edge of the map is the 180° line, which runs through Fiji, Tonga, Kiribati and the Aleutians, so some of the Pacific (at least 12°, more on wide panels) is repeated at each side and those places always appear whole on at least one side (arcs that leave one edge carry on at the other). With the Classic map, the map starts below the hour ruler rather than under it. Zoom with the **+ / − / ⌂** buttons on the map (they hide when the mouse is idle) or from **Settings › Map zoom** on your phone; zooming centres on your QTH by default. Lines and dots get thicker on bigger screens. The map is drawn from Natural Earth 1:50m (public domain): land, lakes (so the Great Lakes and Michigan show properly), country borders, and state/province lines for the US, Canada, Australia and Brazil. The layers are downloaded once on first start (about 4 MB, from Natural Earth's GitHub) and packed into `data/basemap.json`. No internet on the Pi? Copy `ne_50m_land`, `ne_50m_lakes`, `ne_50m_admin_0_boundary_lines_land` and `ne_50m_admin_1_states_provinces_lines` (`.geojson`) into a folder and start QTHClock with `QTHCLOCK_NATURAL_EARTH=/that/folder` (add `ne_50m_admin_0_countries` too for the Classic map's coloured countries).
- **Classic wall map** (**Settings › Map style**): a colourful, paper-map look instead of the theme's colours, with:
  - each country filled in a soft colour, with neighbours always different (Natural Earth's own colouring scheme, in QTHClock's palette);
  - faint stripes on the oceans for the nominal time zones;
  - an hour ruler across the top showing the local hour in every zone (noon in gold, midnight in pale blue) and its letter (Z at Greenwich);
  - night in steps: civil, nautical and astronomical twilight, then full night;
  - the Sun and Moon where each is overhead, the Moon drawn in its current phase.

  Spots, arcs and everything else work the same. The **Classic (wall map)** theme (Settings › Theme) is made to match: deep navy panels, cream text, gold headings and clock. With that theme, Map style *Match theme* draws the Classic map too.

   The country shapes are downloaded once (about 3 MB, `data/countries.json`); until then, or offline, Classic shows plain land.
- **It's calm.** The clock ticks every second; the map and panels redraw every 5 seconds, and "Bands now" once a minute. Nothing flashes.
- **Themes:** Dark, Ocean, Slate, Amber, Phosphor, Night (red) and Light, plus character themes: **Hacker** (Matrix green, terminal type, scan lines), **WarGames** (the NORAD big board, with a **DEFCON** readout driven by Kp: quiet sun DEFCON 5, severe storm DEFCON 1), **Synthwave**, **Tron**, **Vintage radio** (walnut and a glowing amber dial), **Wasteland** (a glowing mint-green field terminal: solid dark-green land with bright borders, titles on filled tabs, a soft screen vignette), **Classic (wall map)**, **Waifu** (pastel sakura pink and lavender, rounded panels, ♡ titles; colours only, no characters), **Arch** (Arch-blue on a near-black terminal, titles in [ brackets ]), the popular desktop colour schemes **Catppuccin**, **Dracula**, **Gruvbox** and **Tokyo Night**, plus **Solarized**, **Nord** and **High contrast** for reading across the room. Each restyles the map too. Pick one in Settings › Theme, or per screen with `?theme=wargames`.
- **Distances** are in miles by default; switch to kilometres in Settings › Distances.
- **The layout fits the screen.** The panels you have switched on are arranged so the map keeps a world-map shape and nothing is squeezed: on a wide wall layout, space weather gets a tall column beside the map; on other screens, "Bands now" and "Space weather" move under the map when that fits better.
- **You control it from any other device.** Open `https://<pi-address>:8073` on your phone or laptop and change settings there; the monitor updates instantly. Settings are stored on the server (`data/display.json`), not in one browser.
- **It updates itself.** After a `git pull` and restart, open screens reload the new version automatically.
- **Per-screen tweaks** go in the URL and only affect that screen, e.g. `http://localhost:8073/?scale=1.3&preset=balanced`.

#### Start everything at boot (Raspberry Pi)

Run QTHClock as a service:

```sh
make build
mkdir -p ~/.config/systemd/user
cp scripts/qthclock.service ~/.config/systemd/user/
systemctl --user enable --now qthclock
sudo loginctl enable-linger $USER
```

Open the display full-screen at login. On Raspberry Pi OS Bookworm (labwc desktop), add this line to `~/.config/labwc/autostart`:

```sh
chromium-browser --kiosk --noerrdialogs --disable-infobars --password-store=basic http://localhost:8073 &
```

On ARM Linux, landscape screens from 640 pixels wide up to 1280×800 automatically
show the clock, map and all enabled panels together. Bands and space weather
sit below the map. Station details, needed DX, the log and signal reports share
the right column. Long lists scroll inside their panels. Sizing follows the browser window as it changes.
Portrait and Mobile mode keep the scrolling layout.

If Chromium hides the Pi model, use `http://localhost:8073/?compact=1` in the
kiosk command to enable this layout on any landscape display at least 640 pixels
wide. Use `?compact=0` to disable it. These options affect only this display.

On older Pi OS (X11/LXDE), put the same command in `~/.config/lxsession/LXDE-pi/autostart` with an `@` in front of it instead.

### Plugins: Wavelog and DX Hunter

Wavelog and DX Hunter are optional **plugins**. Both are off on a new install, and QTHClock works fully without them; their panels only appear when they're on. If you use one, switch it on and set it up in the browser — no file editing. Press **s** (or click ⚙) › **Plugins**, tick one, and fill in the form that opens. **Test** checks the connection before you save; **Set up…** changes it later; unticking switches it off but keeps the settings. Changes apply immediately on every screen, without a restart.

Passwords and API keys are stored on the QTHClock server (in `config.json`) and are never sent back to a browser. QTHClock has no login of its own, so anyone on your network who can open it can change these settings — keep it on your home network.

**Wavelog** shows your latest QSOs, and your last QSO partner as the DX.

- **Wavelog 3.1 or newer:** create an API v2 token with `qso:read` scope (it starts with `wl2_`). The station location ID isn't needed.
- **Older Wavelog:** use a read-only API key from the API keys page in Wavelog's menu, plus your station location ID (the small number badge on the Station Locations page).

The address can be given with or without `/index.php`. If Wavelog uses a self-signed HTTPS certificate, tick *Accept a self-signed HTTPS certificate*. QTHClock checks for new QSOs every minute. From a terminal, `./qthclock -check-wavelog` prints the newest QSOs or exactly what went wrong.

### DX Hunter (DXCC you still need)

If you run [DX Hunter](https://github.com/jnunham/dxhunter), QTHClock can show the DXCC entities you still need that are on the air right now, so a glance at the wall tells you when to get on:

- a **DXCC needed** panel: your progress toward 100 confirmed, then the needed stations (call, entity, band, mode, how long ago). Stations your own WSJT-X decoded have a green dot; ones that appeared since the screen loaded are highlighted. Click one to make it the DX.
- a **NEED** badge in the top bar with the newest needed station and how many more are on.
- **gold diamonds** on the map where the needed stations are.

DX Hunter decides what counts as "needed" (ATNO, unconfirmed, band or digital DXCC) and which receivers count, from its own filters. Turn it on in **Settings › Plugins › DX Hunter** with DX Hunter's address (e.g. `https://192.0.2.10:8096`) and the username and password you created in DX Hunter's setup wizard. Leave *Accept a self-signed HTTPS certificate* ticked: DX Hunter makes its own. `./qthclock -check-dxhunter` tests the connection from a terminal. The panel itself can be hidden under Settings › Panels.

In Wall mode, DXCC needed cycles through complete pages of received stations every eight seconds. Use the arrows to step through the list or Pause to hold a page. Reduced motion starts the list paused. Expand the panel for a manually scrollable list. When the heading shows fewer stations than are on air, increase `dxhunter.maxSpots` to request more.

By default the plugin requests just the first `maxSpots` opportunities (12 by default, up to 250) every `intervalSeconds` seconds. Older servers automatically use the dashboard endpoint. For faster updates set `"stream": true` inside `dxhunter` in your config file and restart QTHClock. The optional stream sends a snapshot every three seconds. If streaming fails, QTHClock polls and retries.

After building the frontend with `make web`, run `node web/performance.mjs` with Node 24 to check display windows, spot retention, map projection, style groups and arc eviction.


## Being polite to the data sources

QTHClock is one server shared by every screen you open; browsers never contact outside services. What the server uses:

| Source | How | How often |
|---|---|---|
| PSK Reporter | One MQTT connection, subscribed only to spots of your call (not the global firehose) | Pushed live; reconnects back off up to 2 min |
| Reverse Beacon Network / DX cluster | One telnet connection each | Pushed live; reconnects back off up to 2 min |
| NOAA SWPC | Small JSON/text files with conditional requests (ETag / If-Modified-Since, so unchanged files cost a 304 with no body) and an identifying User-Agent | Solar flux hourly; Kp 3-hour table every 30 min; Kp now, X-ray and hemispheric power every 10 min; aurora image every 15 min. Errors back off up to an hour |
| Wavelog (your server, only if the plugin is on) | v2: newest 10 QSOs; classic key: full export once, then only new QSOs | Every minute; errors back off up to 10 min |
| DX Hunter (your server, only if the plugin is on) | Needed DXCC on the air and your totals | Every 15 seconds by default, optional live stream |
| NOAA SWPC, extra feeds | Solar wind speed and Bt/Bz (1-minute summaries), 3-day Kp forecast, R/S/G scales, daily sunspot number | Wind and IMF every 5 min; scales 30 min; Kp forecast hourly; sunspots every 6 h |
| KC2G ionosonde summary (GIRO data) | One file listing every station's latest reading; QTHClock picks the nearest station within 2,500 km with a reading under an hour old and confidence ≥ 60, else under 3 hours and confidence ≥ 40. If none qualifies or KC2G can't be reached, the panel says so and estimates from solar flux instead | Every 10 min; errors back off up to an hour |
| KC2G ionosphere maps ([prop.kc2g.com](https://prop.kc2g.com), funded by WWROF; data from ionosonde operators via GIRO and INGV) | The assimilated MUF(3000) and foF2 maps (every ionosonde blended into the IRI model), as contour lines at the band edges. QTHClock reads them at your grid, so you get MUF and foF2 for your own location even when the nearest sounder is far away. Used ahead of the nearest-ionosonde reading | Every 15 min (the maps are rebuilt every 15 min) |
| country-files.com (cty.dat) | One download | Weekly |
| Natural Earth on GitHub (map layers) | Four files, one time | Once |

## Config highlights

Everything here is set from the browser (setup, Settings › Station and Settings › Plugins) and saved by the server to `config.json`. You only need these keys for things the browser doesn't offer.

| Key | Meaning |
|---|---|
| `callsign`, `grid` | Your station (asked for on first launch). Needed for "who hears me", distances and "near me". |
| `nearKm` | The server keeps RBN/cluster spots whose spotter is within this distance of you (default 1500 km); "Bands now" then uses only spotters within about 500 miles. |
| `pskreporter.topics` | MQTT topics; `{CALL}` becomes your callsign. Default: who hears you. |
| `rbn.addrs` | `telnet.reversebeacon.net:7000` is CW/RTTY skimmers, `:7001` is FT8/FT4. Both are on by default; drop one if you never use those modes. |
| `cluster` | Any DXSpider/AR-Cluster telnet node (off by default). |
| `wavelog`, `dxhunter` | The optional plugins (off by default; set up under Settings › Plugins). |

## How it works

```
 PSK Reporter MQTT ─┐
 RBN telnet ────────┤    Go server                               browser(s)
 DX cluster telnet ─┼─► normalise → locate → RELEVANCE → dedupe ─► SSE /api/stream
 Wavelog* (1 min) ──┘                 │ "me"   someone heard me
 NOAA SWPC (10 min) ───────────────►  │
                                      │ "near" spotter within nearKm of my QTH
                                      └ anything else is dropped
 * optional plugins: Wavelog (QSOs), DX Hunter (DXCC needed, polling or live stream)
```

- Every feed is a push stream, so nothing is polled. Spots reach the screen in batches four times a second.
- Positions come from grid squares when the spot has one, otherwise from `cty.dat` (downloaded to `data/`, refreshed weekly).
- Server-Sent Events carry data to any number of screens; they reconnect by themselves and get a snapshot on connect.

## Code map

| Path | What |
|---|---|
| `server/internal/sources/relevance.go` | The "is this about me?" filter |
| `server/internal/sources/pskr.go`, `mqtt.go` | PSK Reporter feed (tiny built-in MQTT client) |
| `server/internal/sources/telnet.go` | RBN and DX cluster |
| `server/internal/sources/demo.go` | Fake traffic for UI work |
| `server/internal/geo`, `solar`, `spots` | Grids and cty.dat, NOAA, hub |
| `web/src/panels/dedx.ts` | DE / DX box |
| `web/src/panels/bandsummary.ts` | My signal |
| `web/src/panels/openings.ts` | Bands now |
| `web/src/panels/space.ts`, `server/internal/solar` | Space weather panel and the NOAA poller |
| `web/src/layout.ts` | Chooses the screen layout |
| `web/src/panels/qsos.ts` | Recent QSOs |
| `server/internal/logbook` | Recent QSOs, Wavelog client, ADIF parser |
| `web/src/panels/map.ts`, `web/src/world.ts`, `server/internal/geo/basemap.go` | The world map (canvas, equirectangular), its layer loader, and the Natural Earth download/packing |
| `web/src/astro.ts` | Sun times, bearings, distances |

To add a panel: write a class with `el` and `update(ctx)`, add it to `sideItems` in `main.ts`, and add a `show` flag in `settings.ts` plus a checkbox in `drawer.ts`.

## Roadmap

- Azimuthal (great-circle) map centered on your QTH
- Band predictions (VOACAP) from your QTH to the selected DX and to each continent
- Radio band/mode from flrig / Hamlib (rigctld) as an alternative to "on air" from spots
- Rotator control from the DX bearing
- Satellite passes, NCDXF beacons, contest and DXpedition calendars

## Acknowledgements

QTHClock is a thin layer over data that other hams and organisations collect and share for free. Thank you to:

- **PSK Reporter**, created and run by Philip Gladstone, N1DQ, and the **PSK Reporter MQTT feed** at [mqtt.pskreporter.info](https://www.mqtt.pskreporter.info/), run by Tom, M0LTE, on donated hosting with Philip's permission. "My signal", "On air", the map lines and "Bands now" all come from these.
- The **[Reverse Beacon Network](https://www.reversebeacon.net/)** and its volunteer skimmer operators.
- **DX cluster** node operators and the hams who post spots.
- **[NOAA Space Weather Prediction Center](https://www.swpc.noaa.gov/)**: solar flux, K and A indices, X-ray flux, hemispheric power and the OVATION aurora forecast (US Government data).
- **[Natural Earth](https://www.naturalearthdata.com/)** (public domain) for the map's coastlines, lakes and borders.
- **Jim Reisert, AD1C**, for the [country files](https://www.country-files.com/) (`cty.dat`) used to place stations on the map.
- The **[Wavelog](https://www.wavelog.org/)** project, for a logbook with an open API.
- **Elwood Downey, WB0OEW (SK)**, whose [HamClock](https://www.clearskyinstitute.com/ham/HamClock/) inspired this project.

If you run one of these services and would like QTHClock to use it differently, please open an issue.

## Operating the display

**Display** controls this browser. **Default** follows shared station settings and URL overrides. Desktop, Wall, Operating, Map, Night and Mobile override the presentation locally. Drag panels or use **Move up** in Custom to save an order on this device. Use the gear for station-wide changes. Narrow and portrait screens use a scrolling layout with navigation along the bottom.

- Expand a panel with its corner button and return with Escape. Select the live indicator for feed ages. Quiet bands and hidden reports can make a source look older.
- Point to a marker or needed station to link the map and list. Select a station to see the path, center the map or open DX Hunter. Country positions are approximate. Wheel and pinch zoom are local. The band selector and Bands now rows isolate a band on the map.
- In Bands now, green indicates observed DX and blue indicates modeled conditions. Expand the weather guide for index definitions and trends. SFI history accumulates in this browser as fresh readings arrive.
- For two-way navigation, save the trusted DX Hunter web address under Display and the trusted clock address under Watches in DX Hunter. Use the apps' normal URLs without credentials. The DX Hunter plugin supplies needed stations and marks watched calls with a star and a ring. Enable band following in DX Hunter and open one app from the other to link their tabs. Inferred band updates use the configured companion origin.
