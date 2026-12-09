<p align="center">
  <img src="public/icon/128.png" alt="Diggit logo" width="96" height="96">
</p>

<h1 align="center">Diggit</h1>

<p align="center">AI-powered search for everything you've saved on X, Reddit, YouTube and LinkedIn.</p>

Diggit is a Chrome extension that pulls in what you've saved on X (bookmarks), Reddit (saved posts and comments), YouTube (Watch Later and Liked) and LinkedIn (saved posts), indexes it on your device, and lets you find any of it with exact keywords or a vague half-memory like *"that thread about pricing for agencies"*. A local AI model runs on-device, so nothing leaves your browser.

> **Status:** in active development, not yet on the Chrome Web Store. Connectors for all four platforms are built: Reddit is complete, and YouTube, X and LinkedIn are in testing.

## Why Diggit

- **Half-memory search with on-device AI.** A local AI embedding model understands what each saved item is *about*, so you can find it by meaning, not only by the words in it. Its results are merged with keyword search (BM25 with prefix and typo tolerance), so exact names and phrases still land on top.
- **Private by design.** Everything stays in your browser. There are no Diggit servers, accounts, analytics or tracking. The AI model ships inside the extension and runs locally (WebGPU when available, WASM otherwise), so search works offline and no item text is sent to any cloud AI service.
- **Read-only.** Diggit only reads your saved lists through the sessions you're already logged into. It never posts, likes, unsaves or changes anything on any platform.
- **Fast at scale.** Search is built to feel instant with 10,000+ items.
- **Failures stay contained.** Each platform is an isolated connector. If one platform changes its API or logs you out, the others keep syncing and searching, and Diggit tells you plainly what went wrong and what to do next.

## How it works

1. You click **Connect** on a platform. Chrome asks for access to that one site at that moment; nothing is granted up front.
2. Diggit imports your saved items in small, resumable steps, then keeps them up to date in the background (every 30 minutes) or when you press **Sync now**.
3. Items are stored locally in IndexedDB and indexed in an offscreen worker: a keyword index plus AI embeddings (vectors that capture each item's meaning) computed on-device by a small bundled model.
4. Your query is embedded the same way, matched against both indexes, and the two result lists are fused into one ranking.

## Development

Requirements: Node 24 (see `.nvmrc`, minimum 22.12) and pnpm 10.

```bash
pnpm install

# One-time: copy the ONNX Runtime files and fetch the bundled embedding model.
# Both are gitignored and verified by sha256.
pnpm ort:copy
node scripts/fetch-models.mjs --only bge-small
node scripts/fetch-models.mjs --ship bge-small

pnpm dev        # run the extension in a dev browser with hot reload
pnpm build      # production build in .output/chrome-mv3
```

To load a build by hand, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `.output/chrome-mv3`. A demo library of sample items is available from the full page, so you can try search without connecting any account.

### Checks

```bash
pnpm check      # lint + typecheck + unit tests
pnpm e2e        # Playwright end-to-end and screenshot tests (headless Chromium)
pnpm eval       # search-quality eval over the labelled half-memory query set
```

End-to-end tests never contact real platforms; they replay recorded responses from local fixture servers.

## Tech stack

[WXT](https://wxt.dev) (Manifest V3, Vite) · React 19 · TypeScript · Tailwind CSS 4 + [shadcn/ui](https://ui.shadcn.com) · [MiniSearch](https://github.com/lucaong/minisearch) for keywords · a flat Float32 vector index with reciprocal rank fusion · [Transformers.js](https://github.com/huggingface/transformers.js) running the [bge-small-en-v1.5](https://huggingface.co/BAAI/bge-small-en-v1.5) embedding model on-device · [Dexie](https://dexie.org) over IndexedDB · Vitest and Playwright.

## Privacy

Diggit has no backend. Your saved items, the search index and your settings live only in your browser's extension storage, and uninstalling Diggit removes them. The extension requests access to each platform's site only when you connect that platform, and you can disconnect a platform and delete its items at any time.

## License

Diggit is licensed under the [GNU General Public License v3.0](LICENSE). You're free to use, study, modify and share it. If you distribute a modified version, for example a fork published to the Chrome Web Store, you must release its full source code under the same license.
