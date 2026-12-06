# Three-minute demo

Record from the hosted app on a desktop or laptop. Use the settled proof round below to avoid waiting five minutes during the take. WalletConnect pairing is live. The recorded entry and fortune were paid through the CLI from team testnet wallets. [Judge walkthrough and receipts](judge.md)

## Script

| Time | Screen | Show and say |
| --- | --- | --- |
| 0:00–0:15 | [Landing page](https://ghost-race-psi.vercel.app) | “Ghost Race is a five-minute ETH prediction game. The ghost seals its move before you can pick.” |
| 0:15–0:40 | [HCS commit #680](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/680) and [Round replay](https://ghost-race-psi.vercel.app/replay/r-2026-12-06T11%3A50Z) | Show the seal before the entry and the replay through the result. “This round had one paid testnet entry. The opening and closing Uniswap quotes determine the score.” |
| 0:40–1:15 | [Verify the round](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z) | Show the commitment check, toggle **Tamper test**, and switch it back. “The browser recomputes the commitment from the revealed plan and salt. Changing the salt makes that check fail.” |
| 1:15–1:45 | [Ledger](https://ghost-race-psi.vercel.app/ledger) and [receipts](judge.md#on-chain-evidence) | Show the attributed testnet payment and HCS publishing cost. “The ledger separates team payments and excludes them from the outside payer count.” |
| 1:45–2:10 | [Ghost profile](https://ghost-race-psi.vercel.app/ghost) and [failed payout write](https://sepolia.etherscan.io/tx/0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d) | Show the resolved ENSv2 name and record. “The delegated key updates the ghost's record. Its attempt to change the payout address reverted.” |
| 2:10–2:35 | [Shared fortune](https://ghost-race-psi.vercel.app/share/f/f-405ec035) and [fortune proof](https://ghost-race-psi.vercel.app/verify/f-405ec035) | Show the claim, outcome and verification link. “The same commitment scheme works for a longer forecast. This prediction missed, and the proof remains public.” |
| 2:35–3:00 | [Verify the round](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z) | Point out `Swap skipped: not_planned`. “The current model seals FLAT. This round demonstrates quote-based scoring, the payment and the public proof.” |

## Judge questions

1. **Can the ghost choose again after the market moves?** The commitment is published before entry opens. Verify checks the Hedera consensus time and matches the revealed plan and salt against it. [Protocol](contracts/protocol.md)
2. **What trades or profits does the score prove?** The score uses the opening and closing Uniswap quotes. The live ghost currently seals FLAT, and outside revenue is zero. [Model and economics](../README.md#how-the-ghost-decides) · [Public ledger](https://ghost-race-psi.vercel.app/ledger)
3. **What does ENS add?** An on-chain name and a record the agent can update. The profile resolves this name live, and the hot key's attempt to overwrite the payout address reverted. [Live identity](https://ghost-race-psi.vercel.app/ghost) · [ENS evidence](judge.md#on-chain-evidence)

## Recording checklist

- Record a desktop or laptop screen at 1080p if available. ETHGlobal requires at least 720p and a real speaker.
- Target 3 minutes. Upload between two and four minutes. Cut dead air instead of speeding up playback.
- Keep the [judge walkthrough](judge.md) open as a backup. If a hosted page stalls, use `backup/race-<roundId>.mp4` from the recording folder and identify it as recorded.
- If demonstrating a wallet approval, use a funded Hedera testnet wallet and show the actual transaction once it settles. The settled replay works independently of the wallet.
- Confirm the MP4's duration and height with `ffprobe -v error -show_entries format=duration:stream=height -of default=nw=1 <file>`.
- Upload the recording in the Hacker Dashboard and add the published URL to the README.

[ETHGlobal video and judging rules](https://ethglobal.com/events/agenticmarkets/info/details)
