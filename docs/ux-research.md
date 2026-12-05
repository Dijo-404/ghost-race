# Reference review for the website

Seven sites were opened in a browser at 1440 px on 2026-12-05. For each one the type, colours, spacing and component styles were read from the live page (computed styles), and the page was scrolled top to bottom and looked at. This document records what each site does well, what we take, and what we leave out. The design rules that follow from it are in [ux.md](ux.md).

## Summary of what we take

| Need | Pattern | Source |
| --- | --- | --- |
| The hero shows the real product | A large framed product screen under the headline, cropped at the bottom edge | Linear |
| Show live status at a glance | An instrument panel of label and value rows with a status token and corner marks | Ausdata |
| Trust through evidence | Evidence labels, a "data refreshed" time, a method line, honest "not measured" states, a "how we work" statement of principles | BenchLM |
| Make each round a unit you can scan | A grid of "round portraits": a small chart and a one-line result in mono type | World Cup data portraits |
| Numbered story | Sections numbered 01, 02, 03 with large mono counters | World Cup data portraits, Ausdata |
| Dense data pages | A label-left, content-right layout for method, ledger and ghost sections | BenchLM |
| Login as a quiet text link | "Log in" as a text link beside one solid call to action in the top bar | Linear, Greenlock |
| Charts as objects | A chart framed like a window with a mono title bar and labelled tags | TypeSafe |
| A live clock | A UTC clock in the hero and in the app top bar, brackets around side notes | Sarah Zaheer |
| Calm confidence | Generous whitespace, big plain statements, a security and transparency section | Greenlock |

What we leave out: newsletter pop-ups and cookie banners (BenchLM, TypeSafe), a loading screen before the page (Sarah Zaheer), saturated pink and neon backgrounds (TypeSafe, World Cup), heavy 3D art (Greenlock), serif display everywhere (Ausdata, Greenlock), and scroll-jacking.

## 1. Linear (linear.app): the main model

**What it is.** A dark product-marketing site built around large, real screenshots of the app.

**Measured.**
- Page background `#08090a`, footer the same. Text `#f7f8f8`; secondary `#8a8f98`; tertiary `#62666d`; soft `#d0d6e0`. A pink `#f79ce0` appears only as a tiny tag colour.
- Font Inter Variable. Hero h1 64 px, weight 510, line height 64 px (1.0), letter spacing -1.4 px. Section h2 48 px, weight 510, letter spacing -1.05 px, and **coloured in the muted grey**, so the section title reads as quiet and the content carries the page. h3 20 px, weight 590. Body 15 px, line height 24 px, letter spacing -0.17 px.
- Top bar 73 px tall with a hairline bottom border: logo left, five text links, a thin divider, then **Log in** as a text link and **Sign up** as a small near-white pill (`#e5e5e6` fill, dark text, 32 px tall, 13 px weight 510).
- Hero buttons are 44 px pills: the primary is the same near-white pill, the secondary is a 5 percent white fill with a hairline. Lavender `#5e6ad2` is used only on small in-product things (the send button, focus), not on marketing buttons.
- Cards `#0f1011` and `#161718`, borders `rgba(255,255,255,0.08)` to `0.12`, radius 9 to 16 px. No shadows.
- Container about 1320 px.

**Structure.** Hero (left-aligned headline, one-line sub, an "announcement" link on the right), then a huge product frame. Then one block per feature group, each led by a large product visualisation (an issue board whose lower cards fade out, a code diff, a chat composer), with a plain list of feature names beside it that expands with a plus sign. Closing call to action as two pills. Footer: logo plus five columns (Product, Features, Company, Resources, Connect), a legal row, no colour.

**Take.** The hero frame that is the real product. Muted section titles. The top bar pattern. The five-column footer. The surface ladder and the hairline borders. Fade-out at the bottom of a framed panel to say "there is more".
**Differences from the pasted design notes.** The notes say primary buttons are lavender with 8 px corners and never pill-shaped. The live site uses near-white pills for the marketing calls to action. We use both: the near-white pill for the top bar and hero calls to action, lavender with 8 px corners for actions inside the app (Pick, Connect).

## 2. BenchLM (benchlm.ai): evidence and method

**What it is.** A light, warm, very data-dense leaderboard.

**Measured.** Page `#f2f0eb`, header `#f8f7f4`, cards `#f8f7f4` with a `#dddad3` border and 12 px radius, ink `#121314`, body `#5c5b56` and `#66645e`. One accent, a deep green `#345e50`, used for the solid button (8 px radius, 40 px tall, 14.5 px weight 500) and for the bars. Font Geist. The h1 is modest: 42 px, weight 500, letter spacing -1.26 px. Section titles are 16 px, weight 500, set in a **left column** with the content in a wide right column. Top bar 68 px with the active tab underlined, a search box with a Ctrl K hint, a theme toggle and one solid button.

**Structure.** H1 and a paragraph that states the facts and the snapshot date. "Current leaders" as three cards: an icon tile, the name, a "SUPPORTED" tag, the score with the decimal in a lighter weight, "90% interval 88.5 to 97.0", one bar per category (a dotted empty bar and "Not measured" when there is no data), and a footer "Supported, enough independent evidence" with a Details link. A thin facts line: "Price context ... Data refreshed December 4, 2026 ... Ranking method v6.0". A stat strip of four tiles with big numerals (100%, 6, 114, 355). A methodology block, "label left, text right". A comparison builder. A closing section called "How we work" with plain principles: "A ranking is a shortlist. We do not invent scores to fill a table. When we were wrong, the fix is on the page."

**Take.** Evidence labels and the uncertainty interval beside every score (for us: n and the Brier score). The dotted "Not measured" state. The snapshot line with the refresh time and the method version. The stat strip. The "How we work" statement, which becomes our honest limits section. The two-column label and content layout for dense sections.
**Leave.** The newsletter modal that opens as you scroll.

## 3. Ausdata (ausdata.ai): the instrument panel

**What it is.** A dark, technical corporate site with a serif display face and small tracked capitals.

**Measured.** Page `#050505`, panels `#0a0a0a`, hairlines `rgba(255,255,255,0.15)`. Indigo `#818cf8` for accents and links, deeper indigo `#4f46e5` and `#6366f1` in icons. Display serif at 79 px, weight 700, letter spacing -2.8 px; h2 56 px weight 600; body 18 px with a 1.8 line height. Eyebrows and buttons are 11 to 12 px, upper case, letter spacing about 1.5 px. Buttons are outlined with a 1 px 15 percent white border and a 2 px radius, 44 px tall. The top bar is a bordered floating strip: logo with a green status dot, centred upper-case links, two outlined buttons, a theme toggle and a language switch.

**Structure.** Two-column hero split by a thin vertical rule: the headline on the left, and on the right a **"Intelligence Nexus" instrument panel**, a bordered box with small L-shaped corner marks and rows of "LABEL ... value" (stack, standard, delivery, classification) ending in a status row "OPERATIONAL" in indigo. Below it a three-cell spec bar ("Engineering standard", "The philosophy", "Golden ratio"). A bordered strip of three feature cells with line icons. A pull quote in large italic serif with an upper-case attribution, beside a bordered table of formulas. Numbered value cards (01 to 04) in a bordered grid, each with an icon tile. A call to action with the heading on the left and one outlined button on the right, separated by a vertical rule. Footer in four tracked-capital columns.

**Take.** The instrument panel for the hero: our version shows the round, the ghost status, the newest commit and the record. The spec bar. Bordered grids with numbered cells. Vertical rules between columns. Upper-case tracked eyebrows. The heading-left, button-right call to action.
**Leave.** Serif body text (our product is mostly numbers and tables) and the mathematical decoration.

## 4. FIFA World Cup 2026 data portraits (wc26.bogachev.fr): the portrait grid

**What it is.** One long page of generated "portraits" of every match, on a deep indigo background.

**Measured.** Font Space Grotesk, with Space Mono for labels. H1 106 px, weight 600, letter spacing -3 px, one word in a multi-colour gradient. H2 52 px. Body 20 px, line height 32 px. Colours: text `#f1eff8`, soft `#cfcbe4`, muted `#5b5686`, periwinkle `#a9b8ff` for the links and highlights.

**Structure.** A full-bleed hero image with a small mono eyebrow and a hairline ("FIFA WORLD CUP 2026"), the headline, a short paragraph with two highlighted phrases, and a **large mono counter** "104 MATCHES" at the right with an "About the project" link. Then numbered sections ("01 Knockout", "32 MATCHES") with a hairline. Each section is a grid of four portraits: a small 3D data plot above a mono row "MEX 2 to 0 SAF" with flags, and groups introduced by a large letter badge ("A GROUP A, 6 matches").

**Take.** The round portrait: a small chart above a one-line mono result, in a grid. Numbered sections with big counters. The mono labels. The short "about the project" paragraph that says exactly what the data is and that nothing is staged.
**Leave.** The gradient wordmark and the hero image.

## 5. Greenlock (greenlock.io): calm and trust

**What it is.** A light, airy site for private wealth oversight with a serif for headings.

**Measured.** White page, mint `#e0faef` and light grey `#f4f5f3` bands, text in a deep green `#0f3026` and near-black `#0a1516`, lilac accents in the artwork. Serif display (Reckless Neue) at 54 px weight 500 for section titles; Manrope for everything else, with 20 px body text. A transparent top bar: serif logo, four links, "Client portal" as a plain text link on the right.

**Structure.** Hero with abstract lilac and green shapes behind a two-line headline and one text link "View products". A strip of logos. Large plain statements. A horizontal row of statement cards with pager dots. A list of capabilities where the labels dim and light up as you scroll. A "Total transparency. No assumptions." section. A "Data security and confidentiality" section with an illustration and short headed paragraphs.

**Take.** Whitespace and plain statements. A trust section written as short headed paragraphs. "Client portal" as the quiet entry point for people who already have an account, which is our "Sign in".
**Leave.** The 3D artwork and the scroll-lit list.

## 6. TypeSafe AI (typesafe.ai): charts as windows

**What it is.** A loud, retro-terminal look: pink and sky gradient hero, halftone dot textures, mono text, black title bars.

**Measured.** A grotesque display face (Die Grotesk) at 150 px for the hero and 64 px for h2, weight 500, near-black `#1e1e1e` on off-white. Cookie banner and a boxed announcement ("We raised a really big Series A") at the top.

**Structure.** Announcement, a one-line intro, a giant headline, buttons. The proof is a set of **charts framed as windows**: a black title bar with a mono title ("Pareto.Curve", "Structured Output Error Rate"), a plot inside, and bar rows where each model name is a filled colour tag followed by its value. Big numerals ("$42", "238x") carry the claims.

**Take.** Frame our calibration chart and the ghost-versus-player comparison as titled windows, with tag-style labels for the series. Big claim numerals, but only for numbers we can back with data.
**Leave.** The colours, the halftone, the oversized type and the emoji.

## 7. Sarah Zaheer (sarahzaheer.site): editorial details

**What it is.** A designer's portfolio: dark charcoal `#1f1f1f` hero, then white and full-bleed colour panels for case studies. The page shows a loading screen for a few seconds before the content appears.

**Measured.** Archivo at very light weight, a headline of about 120 px that mixes upright and italic words. Body 18 px. Details: a registered mark after the name, a live clock "05:47 AM PST" in the top bar and again at the bottom of the hero, side notes set in square brackets ("[ I believe great design isn't just seen. It's felt."), a round "Let's Talk" button with a dashed ring, a "SCROLL DOWN" cue, a menu button that is a cluster of dots.

**Take.** The live clock. Bracketed side notes for method notes ("[ Scored on two Uniswap quotes"). Mixing weight or italic inside a headline for one emphasised word.
**Leave.** The loading screen, the cursor effects and the full-bleed case-study panels.

## Cross-cutting decisions

1. **One look: Linear's dark system**, because it is the strongest fit for a product that is a screen full of live data, and the current app is already dark. No light theme this pass.
2. **Hero = headline on the left, instrument panel on the right, a framed live product preview below.** The preview is the real dashboard component fed with live data, so it is never a stale picture.
3. **Muted section titles.** Section h2 is set in the muted grey and only the key phrase is white.
4. **Evidence everywhere.** Every statistic has an evidence label (Verified, Not measured, Swap skipped, Sample size n), a "data as of" time and a method line. A "How we work" section states the principles in plain words, including that nothing is simulated.
5. **Round portraits.** A recent round is a tile: a small price chart, the ghost's move and the verdict in mono type, with Verify and Replay links. The landing page and the dashboard both use this tile.
6. **Charts as windows.** Chart panels get a mono title bar and tag-style series labels.
7. **Numbered sections with counters** for the story on the landing page (01 Seal, 02 Race, 03 Verify), counters from real data only.
8. **Top bar.** Wordmark, five text links, a text "Sign in" and one solid pill "Launch app". Footer with five columns.
9. **A UTC clock** in the hero panel and the app top bar, and bracketed side notes for method remarks.
10. **No** pop-ups, banners, loading screens, scroll-jacking, decorative gradients, 3D art or emoji.
