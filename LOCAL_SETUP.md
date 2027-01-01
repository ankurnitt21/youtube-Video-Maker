# Local Installation & Run Guide

This guide explains how to install, configure API keys, and run **Hinglish Documentary Studio** on your own computer (Windows, macOS, or Linux).

---

## 1. Prerequisites

- **Node.js v20+** (recommended: **Node.js v22 LTS**)
- **npm** (included automatically with Node.js)

Verify your installation in Terminal / Command Prompt / PowerShell:

```bash
node -v
npm -v
```

---

## 2. Install Dependencies

Open your terminal inside the project folder and run:

```bash
npm install
```

---

## 3. Configure API Keys (`.env` File)

This application keeps all API keys strictly on the Node.js backend (`server.ts`) for security. Do not hardcode keys in frontend files.

1. Create a file named `.env` in the root folder (same folder as `package.json`).
   - On macOS / Linux:
     ```bash
     cp .env.example .env
     ```
   - On Windows (PowerShell):
     ```powershell
     Copy-Item .env.example .env
     ```
   *(Or create `.env` manually in VS Code / Notepad.)*

2. Edit `.env` and add your keys:

```env
GEMINI_API_KEY="your_google_gemini_api_key_here"
KIE_API_KEY="your_kie_ai_api_key_here"
PORT=3000
```

### Where to get each key
- **`GEMINI_API_KEY`**: Get from Google AI Studio (`https://aistudio.google.com/apikey`). Powers Stage 01 (Research), Stage 02 (Master Script), Stage 03 (Visual Bible & Scene Prompts), Stage 03b (Animation Plan), Stage 04 (DaVinci/Music/Placement), Stage 05 (Publishing Pack), and Stage 06 (AI Audit).
- **`KIE_API_KEY`**: Get from Kie.ai (`https://kie.ai`). Powers live generation in Stage 03 (Muse 2.0 images), Stage 03b (Veo 3.1 Lite / Grok / Muse Video clips), Stage 04 (ElevenLabs V4 TTS audio), Stage 05 (Thumbnails), and live pricing/credit balance in Channel Settings.

> **Important:** Whenever you edit `.env`, stop the server (`Ctrl + C`) and start it again so the backend reloads the updated environment variables.

---

## 4. Run Locally

### Development Mode (Recommended for Local Use)

```bash
npm run dev
```

This starts the Express backend + Vite frontend server on **http://localhost:3000**.

Open **http://localhost:3000** in your browser.

### Verify Setup Inside the App
1. Go to **Channel Settings** in the left sidebar.
2. Check the **Server & Local `.env` Key Status** card — both `GEMINI_API_KEY` and `KIE_API_KEY` should show **Configured**.
3. Click **Check Status & Live Pricing** to confirm your Kie.ai credit balance loads.

---

## 5. Production Build & Start (Optional)

If you want to run the compiled static frontend behind Express:

```bash
npm run build
```

Then run in production mode:
- **macOS / Linux:**
  ```bash
  NODE_ENV=production npx tsx server.ts
  ```
- **Windows PowerShell:**
  ```powershell
  $env:NODE_ENV="production"; npx tsx server.ts
  ```
*(Or `NODE_ENV=production npm start` on Node.js v23.6+.)*

---

## 6. Where Your Data & Generated Files Are Saved

- **Scripts, Episode Plans & Settings:** Saved in your browser's `localStorage` (`hinglish_doc_studio_workspace_v2`) for `http://localhost:3000`.
- **Generated Images, Video Clips & Voiceover Audio:** Automatically downloaded from Kie.ai and saved permanently on your local disk under:

```text
generated_assets/
  EP01/
    03_Visual_Bible/       # STYLE_REF.png, C01_host_REF.png, L01_desk_REF.png
    03_Scene_Images/       # 001_IMG-001_shot-slug.png, ...
    03b_Animation_Clips/   # 001_IMG-001_shot-slug_6s.mp4, ...
    04_Voiceover_Audio/    # S01_Narration.wav, ...
    05_Thumbnails/         # TH01_concept-slug.png, ...
```

You can drag these folders directly into **DaVinci Resolve**, or preview/download any file right inside the app.

---

## 7. Helpful Commands & Troubleshooting

| Command | Purpose |
|---|---|
| `npm run dev` | Start local server at `http://localhost:3000` |
| `npm run lint` | Run TypeScript type check (`tsc --noEmit`) |
| `npm run build` | Build production frontend into `dist/` |

- **Port 3000 already in use?** Run on another port: `PORT=3001 npm run dev` (PowerShell: `$env:PORT=3001; npm run dev`).
- **API key not detected?** Make sure the file is named `.env` (not `.env.txt` or `.env.example`), has no spaces around `=`, and restart `npm run dev`.
- **Browser shows empty episodes after moving from cloud preview?** `localStorage` is per-domain (`http://localhost:3000` has its own clean storage). Use **Export Episode (.md)** in the top bar on the cloud preview to save any existing episode work before switching to local.
