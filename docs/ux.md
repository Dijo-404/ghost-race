# Web experience: user flow, pages and design rules

This is the plan for the website. It replaces the phone-only layout with a responsive site: a landing page, a login and setup flow, and a dashboard that works on a desktop and on a phone.

## Who uses it

- **Visitor.** Wants to know what this is and whether it is real. Never needs a wallet.
- **Player.** Wants to race the ghost for 0.5 HBAR a round. Needs a HashPack wallet and some testnet HBAR.
- **Judge or skeptic.** Wants to verify a round without trusting us. Needs the Verify page, the ledger and the raw HCS links.

## The user flow

1. **Land on `/`.** The page says what the product is in one sentence and shows the live system: the current round, the ghost's record and the last verified round. Two actions: **Launch app** and **Verify a round**.
2. **Look around without an account.** Everything read-only is public: the dashboard, the live race, the ghost profile, the ledger, any Verify page and any replay.
3. **Decide to play.** Pressing **Play** or **Sign in** goes to `/connect`.
4. **Login is a wallet connection.** There are no passwords. `/connect` explains why (the wallet is the account and signs the 0.5 HBAR entry) and offers **Connect HashPack** or **Continue as spectator**. A connected wallet shows as an account chip in the top bar.
5. **First-time setup at `/onboarding`.** Three steps with a progress rail: connect the wallet, get testnet HBAR from the faucet, make a first pick. Returning players skip it.
6. **Play from `/app`.** The dashboard shows the current round. During the entry window the player picks UP or DOWN (buttons on desktop, swipe on a phone) and approves the payment in the wallet.
7. **Wait and watch.** The race screen (`/live`) shows the price line against the ghost's sealed move.
8. **Result.** The ghost's plan and salt are revealed. The result page (`/reveal/[id]`) says who won, shows the refund transaction if the player won, and links to Verify.
9. **Verify.** `/verify/[id]` runs the six checks in the browser from the Mirror Node. `/replay/[id]` replays the round.
10. **Come back.** `/picks` lists the player's own picks, outcomes and refunds.
11. **Side path: Ghost's Fortune.** `/fortune` buys a sealed forecast for 1 HBAR, with a cookie that cracks open at the deadline, then a share card at `/share/f/[id]`.

## Sitemap

| Route | Page | Audience | Needs wallet |
| --- | --- | --- | --- |
| `/` | Landing | everyone | no |
| `/connect` | Login: connect a wallet or continue as spectator | players | to finish |
| `/onboarding` | First-time setup in three steps | new players | yes |
| `/app` | Dashboard: current round, pick panel, ghost summary, recent rounds | everyone | to pick |
| `/live` | Live race | everyone | no |
| `/picks` | My picks: history, outcomes, refunds | players | yes |
| `/fortune`, `/fortune/[id]` | Ghost's Fortune | everyone | to buy |
| `/ghost` | Ghost profile and calibration | everyone | no |
| `/ledger` | Revenue and cost ledger | everyone | no |
| `/verify/[id]` | Six-check verification | everyone | no |
| `/replay/[id]` | Round replay | everyone | no |
| `/reveal/[id]` | Result of a round | players | no |
| `/share/f/[id]` | Public fortune card | everyone | no |

## Layout shells

- **Marketing shell** (`/`, `/connect`): sticky top bar, 64 px, hairline bottom border, with the wordmark, text links (How it works, Ghost, Ledger, Docs), a thin divider, **Sign in** as a text link and **Launch app** as the near-white pill. Footer with the same links, the live IDs and the testnet notice.
- **App shell** (`/app`, `/live`, `/picks`, `/fortune`, `/ghost`, `/ledger`, `/verify`, `/replay`, `/reveal`, `/onboarding`): at 1024 px and wider a fixed left sidebar (Overview, Live, Fortune, My picks, Ghost, Ledger, Setup) and a top bar with the round status pill and the wallet chip. Below 1024 px a top bar and the existing bottom tab bar.
- Content width: pages sit in a container of at most 1280 px. Cards are 3-up at 1280, 2-up at 1024 and 1-up on a phone.

## Design rules

The look follows Linear's dark system, tuned for a verification product.

- **Canvas and surfaces.** Page `#08090a`. Surface ladder: `#0f1011`, `#161718`, `#1c1d20`, `#232428`. Borders are 1 px white at 8 percent (`rgba(255,255,255,0.08)`), 12 percent for raised panels and inputs. Hairlines `#23252a`, strong `#34363c`. No drop shadows; depth comes from the surface ladder and 1 px borders.
- **Text.** Ink `#f7f8f8`, muted `#d0d6e0`, subtle `#8a8f98`, disabled `#62666d`.
- **One accent.** Lavender-blue `#5e6ad2` (hover `#828fff`) for the primary button, focus rings, the brand mark and link emphasis. Nothing else is purple. The ghost keeps its own pale blue (`#9fb6d9`), the player amber (`#e9a65a`), win green and fail red, and only inside charts and results.
- **Type.** Inter (variable), weights 400 to 600. Measured on the live Linear site: hero h1 64 px, weight 510 to 600, line height 1.0, letter spacing -1.4 px; section h2 48 px in the **muted grey** (`#8a8f98`) with only the key phrase in white; h3 20 px weight 590; body 15 px with a 24 px line height and -0.17 px tracking. Scale down on narrow screens (h1 36 px at 390 px). JetBrains Mono for IDs, hashes, topic numbers, counters and status tokens. Eyebrows are 12 to 13 px, weight 500, upper case, +0.4 px to +1.5 px tracking.
- **Shapes.** Buttons and inputs 8 px radius, cards 12 px, product panels 16 px, pills fully round only for status pills and tabs. Never pill-round the main buttons.
- **Buttons.** Two families. In the **top bar and the hero**: a near-white pill (`#e5e5e6` fill, `#08090a` text) as the one solid call to action, and a 5 percent white pill with a hairline as the secondary, as on the live Linear site. **Inside the app** (Pick, Connect, Buy): lavender with 8 px corners, secondary surface with hairline, tertiary text. Labels 14 px weight 500, at least 40 px tall (44 px on touch).
- **Rhythm.** 4 px base unit. 96 px between sections on desktop, 64 px on a phone. Card padding 24 px.
- **Patterns borrowed from the research** (details in [ux-research.md](ux-research.md)):
  - Round portrait tile: a small price chart above a one-line mono result (ghost move, verdict) with Verify and Replay links, in a 4-up grid on desktop. Used on the landing page and the dashboard.
  - Chart window: a chart panel with a mono title bar and tag-style series labels.
  - Spec bar under the hero: three cells separated by vertical hairlines (network, commit lead time, verification rules).
  - Label-left, content-right layout (a 4 of 12 column label, 8 of 12 content) for method, ledger and ghost sections.
  - Live UTC clock in the hero panel and the app top bar; bracketed side notes for method remarks.
  - A "How we work" section stating the principles in plain words.
  - From Linear: the real product screen is the hero. The landing hero frames the live dashboard, built from live data, not a picture.
  - From BenchLM: evidence labels on results ("Verified", "Not measured", "Swap skipped"), a visible data snapshot time, a method line under every table.
  - From Ausdata: an instrument panel of key-value rows with a status token (round, topics, ghost status, last commit) and small corner marks.
  - From the World Cup data portraits: numbered sections ("01 Seal", "02 Race", "03 Verify") and large stat counters.
  - From Greenlock and TypeSafe: oversized display type used sparingly, never on dense screens.
- **Honesty.** Never invent a number. Show `n` beside every statistic. When data is missing show "No data yet". A skipped swap is shown plainly.
- **Motion.** Subtle only (fade and slide up to 8 px, 150 to 250 ms). Respect `prefers-reduced-motion`.
- **Accessibility.** Contrast of AA or better, visible focus rings, buttons are real buttons, the chart has a text summary, touch targets of at least 44 px on phones.
- **No emoji, no gradients as backgrounds, no second accent colour.**

## Landing page sections

1. **Hero.** Eyebrow "ETHGlobal Agentic Markets, testnet". Headline "Race an AI trader whose move is sealed before the round opens." Sub line one sentence. **Launch app** and **Verify a round**. Beside or below it, an instrument panel with live data: current round and countdown, ghost status, newest commit sequence, record, with a status token.
2. **How it works,** numbered: 01 Seal (the ghost commits a hash on Hedera before the round opens), 02 Race (you pick, both are scored on two Uniswap quotes), 03 Verify (the browser re-checks six rules from the Mirror Node).
3. **Live proof.** A table of the latest rounds (round, ghost move, result, verified) with links to Verify, plus counters: rounds sealed, rounds verified, paid entries, HBAR refunded. A "data as of" time.
4. **Six rules.** The six verify rules in plain words.
5. **The ghost.** Record, Brier score and the calibration bars with an honest sample-size note.
6. **Ledger.** Revenue and cost in tinybar, team accounts excluded, link to the ledger.
7. **Built on.** Hedera HCS and x402, Uniswap quotes, ENS (`moth.ghost-run.eth`), as text, with one line each on what it does.
8. **FAQ.** Is this real money (testnet only), why FLAT, what if the ghost cheats, how do I get HBAR.
9. **Closing call to action** and the footer.

## Dashboard (`/app`)

- Top row: round status pill, countdown, ghost sealed badge, wallet chip.
- Left (8 of 12 columns): the current round card with the price chart and the pick panel (UP, DOWN, SIT and the entry fee), then the recent rounds table.
- Right (4 of 12 columns): ghost summary (record, Brier, n), my last picks (or "Connect to see your picks"), ledger summary, system status (api, ghost, settlement, last commit).
- States: sealed, entry, racing, closed, revealed, void. Each has plain text saying why the buttons are disabled.

## Login (`/connect`)

Two panes. Left: why a wallet, what it signs (a 0.5 HBAR entry, nothing else), what it never does (it never holds keys or approves anything else). Right: **Connect HashPack**, **Continue as spectator**, a link to `/onboarding` for new players. After a successful connection go to `/onboarding` for a new wallet or `/app` for a returning one.

## Out of scope for this pass

Light theme, a password or email login, user profiles beyond the wallet, a docs site, and localisation.
