# Real MetaMask mode: handoff

Written 2026-11-27 from a chat session that could read this repo but could not launch a browser
or reach the Axelar app. Nothing below has been run. Treat the "not verified" items as leads.

## Goal

Run the Axelar suite (`fixtures/axelar/tests.json` on `main`, 7 tests) end to end with the real
MetaMask extension instead of our injected wallet, and keep the injected wallet as the default.
Done means: `pnpm suite https://testnet.app.axelar.network fixtures/axelar/tests.json` can be
pointed at real MetaMask with one flag or env var, the 7 tests run, and each ends Passed, Failed
or Couldn't verify for a reason that is the app's or the test's, not the wallet driver's.

## Why

The injected wallet (`packages/engine/src/wallet/builtin/`: `inject.ts` + `wallet.ts`) imitates MetaMask:
EIP-1193 provider on `window.ethereum`, EIP-6963 announce as `io.metamask`, and MetaMask's two
postMessage streams (`metamask-provider`, `metamask-multichain-provider`). It is fast and lets us
inject faults, but it is our reading of MetaMask. Real MetaMask is the check on it: run the same
tests with both and compare the wallet request traces, error codes and events. A difference is a
bug in the fake, or a dApp bug only the real extension shows.

## What exists today

- `browser/launch.ts` is the one place a browser is launched. Default is Playwright's bundled
  Chromium with a fresh context. `DAPPDRILL_STEALTH=1` uses Patchright from a throwaway
  persistent profile. `DAPPDRILL_CHANNEL=chrome` uses installed Chrome.
- `browser/session.ts` builds one `Wallet`, exposes the `__dappdrillBridge` binding and adds the
  init script. It also saves `{connected, chainId}` beside the storage state.
- `types.ts` has `WalletController` (`nextSign`, `approve`, `reject`, `switchAccount`,
  `switchChain`, `onRequest`, `requests`, policy). The runner, replay and signing review only
  know this interface.
- `WalletPolicy`: `autoConnect`, `autoSwitch`, `autoSign`, `unknownChainOnce`. `main` also lets a
  test refuse a connection or a network switch (commit db3146a).
- Accounts A and B are viem local accounts; a `new` account is paid from `fundedKey` on start.
- `main` runs four tests of a suite at once on new accounts (6e6e7d9) and can run on a virtual
  display (ead059b).
- Axelar's testnet app sits behind a Cloudflare managed challenge. What passed before:
  `DAPPDRILL_STEALTH=1` with a shown browser (headless was blocked 3 of 3). See the message of
  commit 5b864a5.

## Proposed shape

1. Launch: a mode in `launch.ts` that uses
   `launchPersistentContext` with `--disable-extensions-except` and `--load-extension` on a
   pinned MetaMask build. Chromium only. It must compose with stealth, since Axelar needs both.
   (Built, and since chosen per test as the wallet `metamask` rather than by an env var: see `wallets.md`.)
2. Profile cache: onboard once (import keys, add networks pointing at our RPCs), keep the
   profile folder, start each session from a copy. With `account: new` the keys change every
   start, so either import the private key per session or restrict this mode to kept accounts
   first. Parallel tests each need their own profile copy.
3. Driver: a `RealMetaMask` class implementing `WalletController`. `nextSign()` waits for the
   notification popup, `approve()` / `reject()` click it, `switchAccount()` / `switchChain()`
   go through MetaMask's UI. Prefer an existing driver for the selectors over writing our own:
   dappwright (TenKeyLabs, Playwright, MetaMask + Coinbase Wallet) or Synpress. Our research
   notes list both as active: `research_notes/Browser testing entity model/ai_native_and_web3_tools.md`.
4. Keep the signing review: add a small init script that wraps the real `window.ethereum`
   `request()` and reports each call over the existing binding before passing it on, so
   decoding, "the button said" and verdicts work on real traffic. Requests that go over
   MetaMask's postMessage streams skip `window.ethereum`; decide whether to tap those too.
5. Policy mapping: `autoConnect` / `autoSwitch` / `autoSign` become "click approve as soon as
   the popup opens". `unknownChainOnce` and forced error codes have no real-extension
   equivalent: fail clearly when a test asks for them in this mode.

## Known limits and open questions

- Not verified: branded Google Chrome stopped accepting `--load-extension` around version 137.
  If true, this mode needs Chromium (bundled or Patchright's), not `DAPPDRILL_CHANNEL=chrome`.
- Not verified: extensions under Patchright's persistent context, and under new headless.
- MetaMask and Rabby share one `Wallet` today (same keys, chain, connection); only the page-side
  identity differs. Real extensions would each need a driver. Out of scope here.
- Every Axelar test still has steps marked `by: "llm"`, so the suite needs a `pnpm repair` pass
  (uses models) before a plain run can pass.
- The bridge tests send real transactions from the funded key. Which key and chain is the
  owner's call (see Rules in CLAUDE.md); confirm the key before a full run.
- Never bypass a CAPTCHA or bot check. If Cloudflare blocks the run, report it as blocked.

## Suggested order

1. Branch from `main` in a worktree (the main checkout is on `claude/cloudflare-access-probe`).
2. Get real MetaMask working on the local fixture first: `pnpm fixture`, then the Harbor Vault
   suite. No Cloudflare, no real funds.
3. Compare the wallet request trace with the injected wallet's on the same tests.
4. Then Axelar: repair, run, report per test.
