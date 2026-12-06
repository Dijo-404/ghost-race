# Judge walkthrough

Ghost Race is a five-minute ETH prediction game. The ghost seals its decision on Hedera before entries open, then reveals enough data for anyone to reproduce the score in a browser. The hosted demo runs on testnet. [Start here](https://ghost-race-psi.vercel.app) · [Setup and architecture](../README.md)

## Two-minute review

1. **See the round.** Replay the December 6 round from the seal through settlement. A team test wallet paid for one entry on Hedera testnet. [Round replay](https://ghost-race-psi.vercel.app/replay/r-2026-12-06T11%3A50Z)
2. **Try the tamper test.** Open Verify and check that the commitment matches the reveal. Switch **Tamper test** on and off to see the commitment check fail and recover. [Verify this round](https://ghost-race-psi.vercel.app/verify/r-2026-12-06T11%3A50Z)
3. **Follow the money and identity.** Open the public ledger, then the ghost profile. The ledger labels team payments and shows fees separately. The profile resolves `moth.ghost-run.eth` and reads its record on Sepolia. [Ledger](https://ghost-race-psi.vercel.app/ledger) · [Ghost profile](https://ghost-race-psi.vercel.app/ghost)
4. **Try the side game.** Open the revealed speed fortune. It was purchased by a team wallet and can be checked through its own commit and reveal. [Shared fortune](https://ghost-race-psi.vercel.app/share/f/f-405ec035) · [Verify the fortune](https://ghost-race-psi.vercel.app/verify/f-405ec035)

## On-chain evidence

| What to check | Direct evidence |
| --- | --- |
| Round seal and reveal | [HCS commitment #680](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/680) · [HCS reveal #683](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/683) |
| Round result and Uniswap quote prices | [HCS result #1190](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729596/messages/1190) · [Round API](https://ghost-race.onrender.com/api/rounds/r-2026-12-06T11%3A50Z) |
| x402 entry payment from a team wallet | [HashScan](https://hashscan.io/testnet/transaction/0.0.7162784-1796557798-639483516) · [Mirror transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796557798-639483516) · [HCS revenue #1749](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729597/messages/1749) |
| HCS publishing cost during that round | [HashScan](https://hashscan.io/testnet/transaction/0.0.11717277-1796558108-208460434) · [Mirror transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11717277-1796558108-208460434) · [HCS cost #1757](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729597/messages/1757) |
| Winning pick refunded in an earlier round | [HashScan](https://hashscan.io/testnet/transaction/0.0.11729591-1796458811-549727201) · [Mirror transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.11729591-1796458811-549727201) |
| Speed fortune payment and reveal | [Mirror transaction](https://testnet.mirrornode.hedera.com/api/v1/transactions/0.0.7162784-1796557608-840154512) · [HCS fortune revenue #1758](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729597/messages/1758) · [HCS fortune reveal #684](https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.11729595/messages/684) |
| ENS hot key denied when writing the payout address | [Reverted Sepolia transaction](https://sepolia.etherscan.io/tx/0xc0619bd3e1aa297fdf42b480fabbc65444e842b210aa0175ab2330c551e5b41d) |

HashScan may send HTTP 404 before its browser app renders a deep link. The Mirror Node links provide direct JSON proof. [All live topic IDs](live.md)

## What this run demonstrates

- The paid entry and fortune used testnet team wallets. The outside payer count was zero on December 6. [Live ledger data](https://ghost-race.onrender.com/api/ledger)
- The round sealed FLAT. The Verify panel shows `Swap skipped: not_planned`. Quotes and the score remain checkable. [Decision model](../README.md#how-the-ghost-decides)
- The public demo uses live services. The optional local mock mode uses canned data for unpaid testing. [Run guide](run.md)
- WalletConnect pairing starts in production. A completed browser payment through HashPack needs its own receipt. [Wallet acceptance test](https://github.com/Dijo-404/ghost-race/issues/48)

[AI usage and track](../AI_USAGE.md) · [Uniswap feedback](../FEEDBACK.md) · [Submission requirements](submit.md)
