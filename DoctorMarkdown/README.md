# DoctorMarkdown — Quickstart

DoctorMarkdown is a fast, native desktop Markdown editor built with
[Tauri v2](https://tauri.app) (a Rust backend that hosts a small vanilla-JS +
Vite frontend). Documents open in their own windows with a synced raw/rendered
view.

This guide covers what you need installed, how to run it in development, and how
to produce a packaged app.

---

## Requirements

DoctorMarkdown is a Tauri v2 app, so it needs **both** the web toolchain and the
Rust/native toolchain.

### Cross-platform

- **Node.js 18 LTS or newer** (Vite 5 and the Tauri CLI require Node 18+). Verify with `node -v`.
- **Rust (stable)** via [rustup](https://rustup.rs). Verify with `rustc --version` and `cargo --version`.
- **Git** (used by some Cargo dependencies and by `npm`).

### Platform-specific

- **Windows** (the currently packaged target):
  - **Microsoft C++ Build Tools** — the "Desktop development with C++" workload from Visual Studio Build Tools (provides the MSVC compiler and linker).
  - **WebView2** — ships with Windows 10/11; install the Evergreen runtime if it is missing.
  - Rust must use the **MSVC** toolchain (`stable-msvc`), which is the default from rustup on Windows.
- **macOS**: Xcode command line tools (`xcode-select --install`).
- **Linux**: the usual Tauri v2 system libraries (`libwebkit2gtk-4.1-dev`, `build-essential`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, etc.). See the [Tauri prerequisites page](https://tauri.app/start/prerequisites/) for the full list.

### App dependencies (installed for you)

Frontend (`package.json`): `@tauri-apps/api`, `@tauri-apps/plugin-dialog`,
`marked`, `turndown`, `dompurify`. Rust (`src-tauri/Cargo.toml`): `tauri` 2,
`tauri-plugin-dialog`, `tauri-plugin-single-instance`.

---

## Install

From the `DoctorMarkdown` directory:

```bash
npm install
```

The first `tauri dev`/`tauri build` will additionally download and compile the
Rust dependencies, so the initial run is slow; subsequent runs are fast.

---

## Development

```bash
npm run tauri dev
```

This runs the full app: the Tauri CLI starts the Vite dev server (fixed on
port **1420**, per `vite.config.js` and `tauri.conf.json`) and launches a native
window pointed at it, with hot reload for frontend changes.

Useful related commands:

```bash
npm run dev        # frontend only, in a plain browser (no native window)
npm run preview    # serve the last production build locally
```

> Note: the Vite watcher intentionally ignores `src-tauri/`, `target/`, and
> `dist/`. Rust-side changes are rebuilt by the Tauri CLI's own cargo watcher,
> not Vite (this avoids a Windows `EBUSY` crash).

---

## Production build (frontend only)

```bash
npm run build
```

Compiles the frontend into `dist/` (es2021 target). By itself this only produces
the web assets; you normally don't run it directly — `tauri build` calls it for
you via the `beforeBuildCommand`.

---

## Packaging / distribution

```bash
npm run tauri build
```

This runs `npm run build`, compiles the Rust backend in release mode, and bundles
an installer. The configured bundle target is **NSIS** (see
`tauri.conf.json` → `bundle.targets`), so on Windows you get a native
installer under:

```
src-tauri/target/release/bundle/nsis/   →  DoctorMarkdown_x.y.z_x64-setup.exe
```

(Release binaries also land in `src-tauri/target/release/`.)

The app identity is defined in `src-tauri/tauri.conf.json`:
`productName: DoctorMarkdown`, `identifier: com.doctormarkdown.app`. Bump the
version in **both** `package.json` and `tauri.conf.json` (and
`src-tauri/Cargo.toml`) when releasing — and note it in `CHANGELOG.md`. To
target other packagers (e.g. `msi`, `dmg`, `deb`, `appimage`), add them to
`bundle.targets` or use the platform defaults.

---

## Verifying your changes

There is a browser-based formatting harness that drives the real `doc.js` wiring
via a local dev server and system Chrome:

```bash
# terminal 1
npx vite --config test/vite.config.mjs   # serves the app on :5199 with mocked Tauri APIs

# terminal 2
node test/run.mjs
```

Set `CHROME_PATH` if Chrome is not at the default Windows location, and
`HARNESS_URL` to point at a different server. A clean run ends with
`N passed, 0 failed`.

---

## Project layout

```
DoctorMarkdown/
├─ index.html            # app entry (loads src/main.js)
├─ vite.config.js        # frontend build/dev config (port 1420)
├─ package.json          # npm scripts + frontend deps
├─ src/                  # frontend source (home, doc windows, markdown, etc.)
├─ src-tauri/            # Rust backend
│  ├─ tauri.conf.json    # app windows, build hooks, bundle targets
│  ├─ Cargo.toml         # Rust deps
│  ├─ capabilities/      # permission grants for the windows
│  ├─ icons/             # app icons (per-platform)
│  └─ src/               # Rust commands (read_file/write_file, window mgmt)
└─ test/                 # browser formatting harness
```
