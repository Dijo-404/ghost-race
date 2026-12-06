# Wallet and payment setup

Ghost Race signs in with HashPack through WalletConnect. The app asks the wallet to sign one transfer per entry, and the API settles it. The app never sends a transaction itself. This is testnet only.

The hosted deployment has a Reown project ID. On December 6, a fresh browser reached the WalletConnect relay and created a pairing link from the Connect button. [Live sign-in](https://ghost-race-psi.vercel.app/connect) · [Funded browser-payment check](https://github.com/Dijo-404/ghost-race/issues/48)

## What a person must create

1. **A Reown project ID.** Create a project at Reown Cloud (the WalletConnect project dashboard) and copy its project ID. Nothing in this repo can create it.
2. **A HashPack wallet with a funded testnet account.** Install HashPack, switch it to testnet, create or import an account, and fund it from the Hedera testnet faucet (linked from the onboarding screen). Each entry costs 0.5 HBAR and each fortune costs a fee set by the API, so the account needs more than that.

## Environment variable

`NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` holds the Reown project ID.

- Set it in the **Vercel project environment** for `apps/web` (the variable is in `.env.example` with no value; never commit the value).
- Next inlines `NEXT_PUBLIC_*` values at build time, so **redeploy** the web app after setting or changing it. A saved variable does nothing for the running build.

Without the variable the deployment still works as a spectator. `/connect` says wallet connect is not configured, onboarding shows the connect step with a not-set-up message and a Skip link, and picks show "Connect a wallet" with no way to pay.

## How pairing works here

- **Connect.** Click **Connect HashPack** to open the HashPack Chrome extension. The app requests a WalletConnect session on `hedera:testnet` with the `hedera_signTransaction` method. If the popup doesn't open, use the pairing link shown on the connect screen. [HashPack manual pairing guide](https://hashpackapp.zendesk.com/hc/en-us/articles/35674226251281-How-to-connect-a-dApp-using-its-Pairing-String)
- **Approval.** The page waits up to 2 minutes for the whole pairing, including reaching the relay. After that it stops waiting and reports that HashPack did not answer. A late approval is disconnected, so no session is left behind.
- **Reload.** The WalletConnect session is kept in the browser, so a reload restores the account without pairing again. A session on another network or without the signing method is ignored.
- **Sign out.** The header shows the account ID. Click it, then **Sign out**. The same button is on `/connect`. Sign out clears the account at once, and the dashboard and My picks update. A payment waiting in HashPack stops at once with "The wallet changed the account while signing", and no signature is returned. It asks the relay to end the session. If the relay refuses, the session, its relay subscription, its expiry and its keys are still removed from the browser, so a reload stays signed out.
- **Account switch.** If HashPack changes the account inside the same session (a `session_update`), the header and the pages follow the new account, and a reload restores it. If the updated session no longer has a testnet account that can sign, the page signs out and the session is removed. A payment waiting on the old account stops the same way as a sign-out.
- **Paying.** For an entry, the app checks that the connected account is the one the pick was made for. It builds a transfer from that account to the ghost account for the exact fee, has HashPack sign that account, checks the signed bytes (payee, amount, network account, fee payer, no token legs, not expired within the shorter of the requirement's timeout and the transfer's own valid duration), then sends the signed transaction to the API as `PAYMENT-SIGNATURE`. The API settles it.
- **Routing.** A wallet that has finished onboarding before goes to `/app`. A new wallet goes to `/onboarding`.

The manual test below checks that HashPack approves the proposal on `hedera:testnet` and signs a transfer that the facilitator accepts.

## Manual test checklist

Run on the deployed web app with a funded testnet account in HashPack.

1. Open `/connect`. The page shows "Connect HashPack", not the "not configured" message.
2. Click **Connect HashPack**. Approve in HashPack. The page shows your account ID and moves on.
3. Reload the page. The header still shows your account (no new pairing).
4. Place a paid pick on the dashboard. HashPack asks you to sign one transfer of the entry fee. Approve it.
5. Open **My picks**. The new pick is listed for your account.
6. Click your account ID in the header, then **Sign out**. The header shows "Sign in" at once. Reload and confirm you stay signed out.

If step 2 times out, check the Reown project ID and that HashPack is on testnet. If step 4 fails with "the wallet changed the payment", the signed bytes did not match the requirement and nothing was sent.
