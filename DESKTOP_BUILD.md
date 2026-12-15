# GrindBoard Desktop Wallpaper App (Tauri v2)

GrindBoard Wallpaper wraps the live Next.js deployment (`https://wallpaper-dashboard-cloud.vercel.app`, configured in `src-tauri/tauri.conf.json`) into a native Windows desktop wallpaper shell backed by WebView2, persistent offline caching (`%LocalAppData%\GrindBoardWallpaper`), and an embedded fallback for `GrindBoard-ScrollHelper.exe`.

## Prerequisites (Windows)

1. **Node.js 20+** and `npm install` (includes `@tauri-apps/cli`).
2. **Rust toolchain (`x86_64-pc-windows-msvc`)**:
   ```powershell
   winget install Rustlang.Rustup
   rustup default stable-x86_64-pc-windows-msvc
   ```
3. **Visual Studio C++ Build Tools** (required by MSVC linker & Windows SDK):
   - Install **Visual Studio 2022 Build Tools** with the **"Desktop development with C++"** workload (includes `MSVC v143` + `Windows 10/11 SDK`).
4. **Microsoft Edge WebView2 Runtime** (pre-installed on Windows 11; the NSIS/MSI installer downloads the bootstrapper automatically if missing on Windows 10).

## Run in Development Mode

Runs `npm run dev` on `http://localhost:3000` (`build.devUrl` in `src-tauri/tauri.conf.json`) and attaches the live WebView2 window behind desktop icons (`WorkerW`):

```bash
npm run desktop:dev
```
(Or directly via `npx tauri dev`.)

## Verify Rust Compilation

```bash
cd src-tauri
cargo check
```

## Build Final `.exe` / `.msi` Installer

Uses `build.frontendDist` (`https://wallpaper-dashboard-cloud.vercel.app`) without requiring static Next.js export (`output: "export"`):

```bash
npm run desktop:build
```
(Or directly via `npx tauri build`.)

Generated installers will be written under:
- NSIS `.exe` setup: `src-tauri/target/release/bundle/nsis/`
- Windows `.msi` installer: `src-tauri/target/release/bundle/msi/`

## Customizing the Hosted URL

Edit `build.frontendDist` in `src-tauri/tauri.conf.json` (and matching remote capability URL in `src-tauri/capabilities/default.json`) before running `npm run desktop:build`. Future Next.js updates deployed to Vercel—including updates to default audio, wallpapers, and companions—are picked up automatically via the Service Worker without rebuilding the desktop `.exe`.
