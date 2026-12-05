# Cloudflare R2 Hosting for True Offline LaTeX (BusyTeX WASM)

This folder is kept **outside** the Next.js / Vercel app bundle so heavy WebAssembly and TeX Live `.data` packages (~80–250 MB) are hosted for free on **Cloudflare R2** (0 egress fees) instead of consuming Vercel deployment size or bandwidth.

Once a user downloads the assets the **first time**, the app caches every `.js`, `.wasm`, and `.data` file inside browser **CacheStorage (`grindboard-latex-wasm-v1`)** and **IndexedDB (`EM_PRELOAD_CACHE` + `GrindboardLatexDB`)**, so True LaTeX works **100% offline**.

---

## Step 1: Download the BusyTeX WASM & TeX Live Packs

Run from the workspace root:

```bash
node latex-wasm-r2/download-assets.mjs --with-extra
```

*(Omit `--with-extra` if you only want the base TeX Live pack first; `--with-extra` also fetches extended macro packages such as `tikz`, `forest`, `tcolorbox`, and `listings`.)*

This populates `latex-wasm-r2/dist/busytex/` and generates `manifest.json`. (`latex-wasm-r2/dist/` is git-ignored.)

---

## Step 2: Create R2 Bucket & Apply CORS

1. In Cloudflare Dashboard → **R2 Object Storage**, create a bucket (e.g. `grindboard-latex-wasm`).
2. Enable **Public Access** (`pub-xxxx.r2.dev` or a custom domain like `tex.yourdomain.com`).
3. Under bucket **Settings → CORS Policy**, paste the contents of [`cors-policy.json`](./cors-policy.json) (or tighten `AllowedOrigins` to your Vercel production URL + `http://localhost:3000`).

---

## Step 3: Upload Assets to Cloudflare R2

Log in to Wrangler (`npx wrangler login`) and run:

```bash
node latex-wasm-r2/upload-r2.mjs <your-bucket-name>
```

*(Alternatively, upload all files inside `latex-wasm-r2/dist/busytex/` under a `/busytex/` prefix via R2 dashboard, `rclone`, or S3 CLI.)*

---

## Step 4: Configure Your App & Vercel

Add to `.env` (local) and **Vercel Project → Settings → Environment Variables**:

```env
NEXT_PUBLIC_LATEX_WASM_URL=https://pub-xxxxxxxxxxxxxxxx.r2.dev/busytex
```

*(You can also override this live inside the Notes / Roadmap Notes **True LaTeX** panel without rebuilding.)*
