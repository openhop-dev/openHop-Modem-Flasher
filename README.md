# openHop MeshCore Flasher

openHop MeshCore Flasher is a static, browser-based firmware flasher for loading openHop Modem firmware onto supported MeshCore-compatible devices. Flashing runs entirely in the browser using Web Serial. Production uses HTTPS static assets and a small Cloudflare Worker for same-origin release discovery.

The modem firmware variants are maintained in the openHop modem repository:

https://github.com/openhop-dev/openhop_modem

User documentation is available at:

https://docs.openhop.dev/projects/openhop-modem/flasher/

Only published stable releases are selectable, with the newest eligible semantic version selected by default. Releases are discovered via `/api/firmware-releases` and link to their GitHub release pages. Live, cached and fallback lists are filtered, deduplicated and sorted newest first. The catalogue excludes releases before v1.0.1 (which lack required P4 factory images); per-firmware `minimumRelease` further restricts availability. `main` is an internal file-layout template, never a selectable branch build. `expandReleases: false` disables template expansion and permits only explicitly configured versions present in the release list. Roles and devices without eligible files are hidden. Discovery caches successful results for 15 minutes. If the latest stable tag is older than a required board release, the browser refreshes without using the HTTP cache. A still-behind feed is rechecked on a subsequent load after one minute. Each Worker deployment gets its own feed cache. Discovery uses configured fallback tags when the service is unavailable; an empty successful release list stays empty. Custom BIN/ZIP uploads remain independent of catalogue release filtering.

## What it does

- Flashes ESP32-family devices with esptool.js.
- Supports normal ESP32 firmware updates.
- Supports Erase Device/full ESP32 flashing with bootloader, partition table, and firmware images when those files are available.
- Flashes nRF52 devices with serial DFU packages.
- Provides a serial console for supported devices.

## Configure Wi-Fi over USB

After a successful flash on a supported Wi-Fi model, press **RESET**, wait for the modem to boot, then click **Configure Modem**. Or use **Configure** on the home screen without flashing. Select the running modem’s USB serial port, not the bootloader. Close other serial tools first. Firmware identification uses the reported version suffix, not a physical board probe. Unknown, Ethernet-only and USB-only builds cannot enter the Wi-Fi form.

Enter a 2.4 GHz network name and password. Set a TCP token in the main form: re-enter the existing one or generate and copy a new one before saving. A blank token disables TCP authentication. Hostname and TCP port are under **Advanced settings**. DHCP is selected on every new setup. Clear **Use DHCP** to enter IPv4, subnet mask, gateway and DNS on compatible firmware. Stock v1.6.0 only supports DHCP over USB: use its WebUI for manual addressing. The client probes GET_WIFI with ASCII `OHI1` and requires the same response suffix before sending USB command `0x63` (legacy settings including hostname followed by IPv4, gateway, mask, DNS1, DNS2 in network byte order). It never retries a static write as DHCP. Credentials go over USB, not to the Worker, and are not persisted in browser storage by the flasher.

**Save & Connect** sends one settings frame. The modem restarts; a pending acknowledgement does not mean it joined Wi-Fi. The flasher attempts to reopen the same port and checks the reported network, address and TCP port. If USB re-enumerates, choose **Check connection** and select the same modem. This only checks status; it does not send credentials again. **Open WebUI** uses the reported IP and requires LAN access. On P4 Nano, disconnect Ethernet before booting to use Wi-Fi. The setup AP remains available as a recovery path.

## Configured modem variants

- ESP32-P4 Nano
- EtherMesh-1W
- EtherMesh-Duo (v1.5.0 and newer)
- Photon-1W XAIO ESP32 C6
- GAT-IoT GAT562 30S T9 (v1.6.0 and newer)
- Heltec T114
- Heltec Tracker V2
- Heltec V3
- Heltec V4
- Heltec V4.2
- Heltec V4.3
- Ikoka Stick
- LilyGo T3S3
- LilyGO T-Beam 1W (v1.4.0 and newer)
- LilyGo T-Beam-S3 Supreme
- RAK3401 + RAK13302
- RAK4631 USB
- RAK4631 WisMesh Ethernet
- RAK WisMesh Base/Rak3112
- Seeed Wio Tracker L1 Pro (v1.6.0 and newer)
- Seeed Wio Tracker L1 Pro 1W (v1.6.0 and newer)
- Seeed XIAO ESP32S3 + Wio SX1262
- Seeed XIAO nRF52 + Wio SX1262
- UnitEng Station G2
- UnitEng/BQ Voyage Station G3

The GAT562 30S T9 and both Wio Tracker L1 Pro models use nRF52 serial DFU (`firmware.zip`) without Erase Device. Choose the exact Wio model: the standard and 1W radios require different power settings.

## Firmware source

Firmware release history:

https://github.com/openhop-dev/openhop_modem/releases

The flasher configuration points at raw firmware files from each release tag. ESP32-P4 devices use the complete `firmware.factory.bin` at `0x0` because their bootloader starts at `0x2000`. Other ESP32 devices use the build-specific full-flash layout, commonly:

- `bootloader.bin` at `0x0`
- `partitions.bin` at `0x8000`
- `firmware.bin` at `0x10000`

For nRF52 devices, the flasher uses the variant's `firmware.zip` DFU package.

Every configured variant references a shared firmware-level flashing notice, which remains visible after release expansion replaces version notes:

- **ESP32:** Use Flash with Erase Device disabled for firmware-only updates. Erase Device flashes the complete factory image and erases settings. Attach a suitable antenna before powering the device and transmitting.
- **nRF52:** Use Flash to install the firmware DFU package. Attach a suitable antenna before powering the device and transmitting.

The nRF52 notice does not imply an erase option. Board-specific power guidance remains in the documentation below, not in the flashing notice.

### ESP32-P4 silicon selection

EtherMesh-1W and ESP32-P4 Nano each remain one physical-board choice. After you select a serial port, the flasher reads the chip family and revision, shows the selected target, and admits only that board's matching release bundle:

| Silicon revision | SDK profile | Paired-board environment suffix |
| --- | --- | --- |
| v0.1 through v1.99 (encoded 1–199) | `pre_v3` / `esp32p4_es` | Existing board environment |
| v3.1 through v3.99 (encoded 301–399) | `v3` / `esp32p4` | `_v3` |

EtherMesh-Duo is a separate physical-board choice with one profile: P4 v3.1–v3.99, environment `ethermesh_duo` without a revision suffix. It requires a published v1.5.0 or newer release; older releases cannot expose a missing Duo file layout.

Revision ranges come from the supported SDK profiles, not a generic “v3 or newer” guess. Literal v3.0 is not supported by these stock SDK bundles. Unknown or unreadable revisions, a different chip family, secure-download-mode restrictions, and missing/mismatched artifacts stop before any flash erase/write. There is no cross-revision or `main` fallback.

The selected release must contain `firmware.json`, `SHA256SUMS.txt`, and the matching factory/application/component contract. Metadata, SDK identity and limits, component SHA-256 values, P4 image headers, factory slices and OTA partition fit are checked before writing. Configured QIO is kept distinct from actual DIO image headers. These are consistency/integrity checks against the chosen source, not a firmware-signature or authenticity guarantee.

- **Erase Device / full install:** verify the complete matching factory image, then erase and write it at `0x0`. This erases settings.
- **Firmware-only update:** verify the application at `0x10000` and read the installed bootloader and partition table. Their SHA-256 values must match the bundle's update contract; readback has a bounded deadline. If the contract differs or cannot be proved, stop and offer the explicit full-install remedy instead of erasing while writing only an application.

Before detection, the Download menu does not offer an assumed P4 BIN. Complete per-profile packages are available from the selected release page when published.

EtherMesh-1W and ESP32-P4 Nano require **v1.4.2 or newer** in release discovery, including cached and fallback lists. Earlier releases lack this metadata contract and are not offered for automatic P4 flashing. Other boards retain their own minimum releases.

The API-outage fallback is `v1.6.0`, which includes all five configured P4 profiles. A modem source merge starts asset generation; it does not update existing release tags. Verify and merge the generated asset PR, publish the completed firmware release, then promote flasher support. Do not expose branch builds to work around missing releases. The versioned browser release-cache key prevents an earlier cached release list from hiding the new v1.6.0 boards immediately after this upgrade.

### Custom ESP32-P4 firmware

Custom uploads remain independent of release discovery. Select one openHop Modem release ZIP without extracting it. The flasher checks archive contents and supplied SHA-256 checksums before port selection. These checks detect inconsistent files, not publisher identity; use a trusted source. ESP32 ZIPs default to application-only updates. For a first install, explicitly enable **Erase Device**. Standard ESP32 packages use manifest offsets; P4 packages use the matching factory image at zero and still require connected silicon checks. Nordic packages are unwrapped to the application DFU ZIP.

Alternatively, a standalone P4 BIN needs its matching `firmware.json` sidecar:

1. Obtain and extract a trusted matching board/profile package; verify its provider's checksums.
2. Choose **Custom Firmware**, selecting one BIN and its `firmware.json` together.
3. Click **Flash**, select the device, and review the detected revision, physical-board target and install-mode confirmation. The hardware chip is detected; the physical board is your responsibility to confirm.
4. A byte-for-byte factory match permits an explicitly confirmed full install at `0x0` (erases settings). A matching application permits only the checked firmware-only update described above. Renaming a P4 BIN does not change its identity or make it compatible.

Missing metadata, altered BINs, the wrong profile, unsafe component/layout contracts and declined confirmation cannot erase/write the device. Arbitrary third-party P4 BINs with permissive revision headers are not treated as compatibility proof.

Automated tests use synthetic contract fixtures and simulated serial I/O; separately running real producer candidates through admission still does not prove physical readback, cold boot, Ethernet/DHCP, modem connectivity or RF operation. Each supported physical board/revision still requires hardware acceptance before those claims.

The offline integration driver accepts a directory containing all five configured P4 bundles (`esp32_p4_nano`, `esp32_p4_nano_v3`, `ethermesh_1w`, `ethermesh_1w_v3`, `ethermesh_duo`):

```bash
node scripts/check-p4-candidates.mjs /path/to/candidates > p4-admission-report.json
```

It verifies supplied checksums/components and exercises all 20 catalogue/custom, factory/application admission paths through the actual app and flash planner. Release discovery, installed-flash reads, board confirmation and serial writes are explicitly simulated; the driver neither builds firmware nor publishes a release. Producer-native image validation and physical commissioning remain separate checks.

### EtherMesh-Duo

Choose **EtherMesh-Duo → openHop Modem → v1.5.0 or newer**. The flasher uses the canonical `ethermesh_duo` bundle and accepts only P4 v3.1–v3.99. There is one choice for the board, not a separate choice for each radio.

- **Erase Device / initial install:** validate the complete factory bundle, then erase and write `firmware.factory.bin` at `0x0`.
- **Firmware-only update:** validate `firmware.bin` at `0x10000` and the matching installed bootloader/partition contract before writing.
- **Custom Firmware:** select a Duo BIN and its matching `firmware.json`; board identity, revision, image role and checksums must match before any write.

Radio enablement and TCP ports are configured in the modem after flashing; RF1-only is the firmware's normal first-use population. The product image is supplied by [MeshSmith](https://meshsmith.net/ethermesh-duo/dual-radio.webp) and is stored unchanged as `img/meshsmith_ethermesh_duo.webp`.

### LilyGO T-Beam 1W

This is a distinct device, not the T-Beam-S3 Supreme. It is available only when release discovery includes a published stable v1.4.0 or newer; older releases, branches and prereleases are not offered. If no eligible release is discovered, the device remains hidden. The v1.6.0 API-outage fallback satisfies this board's minimum as well.

- **Firmware-only update:** disable **Erase Device**, then use **Flash** to write `lilygo_tbeam_1w/firmware.bin` at `0x10000`.
- **Initial install / full flash:** enable **Erase Device** to write the complete `lilygo_tbeam_1w/firmware.factory.bin` at `0x0`. This erases settings.
- Attach a suitable antenna before powering the device and transmitting. For sustained high-power operation, use a recommended **7.4 V battery pack rated for at least 2 A discharge**; USB-C power may be marginal.

Automated catalogue tests do not validate physical hardware, fan operation or TCXO behavior.

## Architecture and local validation

No dependencies need to be installed and there is no build step:

- `flasher.js` boots the production Vue application; `js/app.js` owns selection and UI state.
- `js/catalog.js` loads the unchanged openHop catalogue, discovers releases and resolves selected-tag firmware URLs.
- `js/flash.js` selects complete flash plans and invokes ESP32/DFU backends. Explicit per-file addresses take priority; full flash writes every configured image. P4 factory images start at zero.
- `js/router.js` restores direct links on initial load/reload and handles in-app history. See routing support below.
- `js/serial.js` chooses Web Serial or the upstream Android serial-over-WebUSB polyfill; `lib/dfu.js` propagates rejected reads without waiting for its timeout.
- `worker.js` and `wrangler.jsonc` retain the same release-proxy/static-assets deployment. `.assetsignore` excludes tests and development tooling.

### Vendored ESP32 loader

`lib/esp32.js` is the unmodified `bundle.js` from the official npm **esptool-js 0.7.0** package ([source release](https://github.com/espressif/esptool-js/releases/tag/v0.7.0), [P4 fix](https://github.com/espressif/esptool-js/pull/268)). Its Apache-2.0 license is retained in `lib/esptool-js.LICENSE`; bundled dependency notices remain in the bundle.

- Package: `https://registry.npmjs.org/esptool-js/-/esptool-js-0.7.0.tgz`
- npm integrity: `sha512-9wHuW/s9t4Vs6HKcr3pra3gbRVWwaN0eabMWodWH4KEJHEYZxgmWwZ3s0F4xcWVCZOc/L98bGZ4uWoZvR8KBKA==`
- Bundle SHA-256: `00ebe6fb0b202976d3e2a3c6b9a6bd438c26a81d2af6739c95ac276a64c1a84e`

To refresh, download the exact pinned tarball, verify its SHA-512 against the npm integrity above, and copy `package/bundle.js` and `package/LICENSE` to those paths. No application build or npm installation is required. Do not edit the minified bundle by hand.

This version powers flash before attachment on ESP32-P4 v3.1/v3.2, including the v3.2 download-mode XPD eFuse case. Other revisions do not receive that power-up sequence. The backend passes `Uint8Array` firmware bytes as required by 0.7.0, preserving update/full-flash offsets and erase behavior. Register-level tests and real vendor compression tests run without a physical board; successful flashing on an affected board still requires hardware validation.

Run the dependency-free regression suites with **Node.js 22 or newer** (older Node versions lack browser APIs used by the existing tests):

```sh
python3 -m unittest discover -s tests -p 'test_*.py' -v
node --test tests/*.test.mjs
node --check flasher.js
for file in js/*.js lib/dfu.js lib/overflow.vue.js lib/polyfill/serial.js; do node --check "$file"; done
git diff --check
```

Node tests execute real catalogue, routing, Vue selection and flash orchestration with network/hardware boundaries stubbed. They do not flash hardware. Python tests cover catalogue layouts, branding, safe controls and module wiring. When changing JavaScript, bump `openhop21` consistently in the entry, module imports and HTML/CSS URLs; an entry-only cache key does not invalidate its imports.

For a static UI preview, run `python3 -m http.server 8000 --bind 127.0.0.1`. This server does **not** implement `/api/firmware-releases`: expect fallback versions and a handled HTTP 404. Use a separately authorized local Worker preview to exercise the real proxy. Firmware binaries still require browser CORS access to raw GitHub. Do not click Flash or Enter DFU mode during ordinary UI validation.

## Direct links and reloads

Build URLs use `/<device-slug>/<role-slug>/<version>`, for example:

```text
/openhop-uniteng-bq-voyage-station-g3/openhop-modem/v1.4.0
```

Opening or reloading this URL restores the device, role and exact version **if it is eligible in the discovered catalogue**. A device-only URL opens its role choices; a device/role URL selects the newest eligible stable release and adds that version to the URL. `/` still opens the device list. Browser Back/Forward restores selections; navigation remains locked during an active flash transaction. Query parameters such as `?config=` and `?iframe=` are preserved.

Unknown routes use the existing partial-match fallback: an unknown device returns to `/`, an unknown role returns to that device's role choices, and an unknown/unavailable version selects the newest eligible release and replaces the URL with its **actual** version. Thus a cached or fallback release list that lacks a requested version does not imply that version is available. Devices without eligible releases return to the device list; branch builds such as `main` are never selectable.

The server must serve `index.html` for application paths, without redirecting their URLs to `/`. Cloudflare's configured SPA fallback provides this in production. Python's simple static server does not: opening/reloading a deep path there returns HTTP 404. Use an SPA-aware local preview server to verify reloads; the release API is a separate requirement.

## Browser and mobile limits

Desktop Chrome/Edge with Web Serial remains the recommended path. Android Chromium with WebUSB can use the upstream polyfill for compatible USB CDC ACM devices, with a USB host/OTG connection and browser permission. This is not universal USB-serial driver support: proprietary bridges, USB interface claiming, OS restrictions and bootloader re-enumeration can prevent operation. Neither Android hardware flashing nor device compatibility has been established by the automated tests. Firefox/Safari and iOS are not implied to be supported.

For nRF52, select the release ZIP or the inner DFU `firmware.zip`. Enter DFU by 1200-baud touch or double-tap RESET, then choose the newly enumerated bootloader port when flashing. No erase control is offered without a configured erase package. Custom `-merged.bin` uploads use address zero and warn that flash will be erased; ordinary BIN uploads use `0x10000` without full erase. The configured ESP32 initial-install path defaults **Erase Device** on; disable it only when an update-only operation is intended.
