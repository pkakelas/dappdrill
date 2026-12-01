# Tests with a phone wallet

Written 2026-12-01. The plan for running tests with a wallet that lives on a phone: Xaman first (the XRP
Ledger, for Axelar), MetaMask Mobile next. It builds on `wallets.md`: a phone wallet is one more wallet a
test runs with, and nothing in the runner, the checks or the tests page learns a second way of doing things.

What the spike on 2026-12-01 showed: Xaman 5.4.0 on an Android emulator signed in to app.axelar.network,
with every step done from adb. Opening the link from the page's QR code worked, and so did sliding to accept
and typing the passcode. Xaman blocks screenshots, but its accessibility tree has every label and button.

## What a user gets

- In New app and Settings, "Test with" has a second row, **On a phone**: Xaman and MetaMask Mobile. Ticking one
  works like ticking an extension, with one difference. A phone wallet that can do the app's tests (MetaMask
  Mobile on an EVM app) gets copies of them. A phone wallet that can't (Xaman, on the XRP Ledger) gets tests of
  its own, which the look finds by looking at the app with that wallet. Most phone wallets get both.
- The tests list has the wallet's tab, as for extensions. A test of its own and a copy are listed the same
  way. Only a copy's menu has "Take the original's steps again".
- A line of a test can be **"Scan the code with Xaman"**. The phone reads the QR code on the page, the way a
  person holds their phone up to the screen. The wallet's screens on the phone (connect, sign, refuse) are
  answered by the wallet, as with an extension, so a test says what the user does and never which button the
  phone has.
- A run with a phone wallet shows the browser's video as today. Beside it is the **phone's log**: each screen
  the phone showed, in its own words ("Sign In · rPdSh…45nAv · Slide to accept"). A phone wallet blocks
  screen recording, so there is no picture of it.
- Nobody touches the phone and nothing is asked: no passcode, no confirmation, no device to plug in.

## Decided

- **One passcode for every phone wallet on every machine**, a constant in the engine (`PHONE_PASSCODE`). It is
  set when the phone is prepared and typed by the driver. It is no secret: the accounts on the phones are test
  accounts. (The user's call, 2026-12-01: simplicity over security.)
- **Copies where the goal is the same, tests of their own where it isn't.** A phone wallet gets a copy of a
  test only when it speaks that test's chain (`family`, below). Everything else it is tested with is made with
  it from the start (`tests.wallet` set, `variant_of` null), which the data allows already.
- **The phone is the official Android emulator**, not a container that shares the host's kernel (Redroid) and
  not a device cloud. It runs anywhere with hardware virtualisation (KVM on the server, Hypervisor.framework on
  a Mac). Its snapshots give every test a clean phone in seconds, the way a new browser profile does. Redroid
  needs the binder module, which the server's kernel lacks, and it has no snapshots. A device cloud costs per
  minute, is slow to drive from far away, and can't install a build that only Play has.
- **The engine talks to phones through adb and nothing else.** A phone is an adb server address
  (`DAPPDRILL_PHONES=adb://phone-1:5037,adb://phone-2:5037`). The engine never starts an emulator. Where the
  phones come from is the deployment's business, so a laptop's emulator and a container on the server look
  the same to it.
- **The test doesn't tap the phone.** The driver reads the phone's screen and answers it, as an extension's
  driver does. The only new action a test has is the scan.

## Words

| In code | Means |
| --- | --- |
| `PhoneWalletId` (core) | A wallet on a phone: `xaman`, `metamask-mobile`. Part of `WalletId`, not of `WalletProfileId`: the DappDrill wallet is never listed as one. |
| phone | One Android emulator, reached through its adb server. A test has a phone to itself. |
| snapshot | A phone saved as it was: `<wallet>` after the wallet was installed and prepared, `<wallet>-<run>` after an app's setup. |
| scan | The step that reads a QR code on the page and opens it on the phone. |
| `family` | Which kind of chain a wallet or a chain is: `evm` or `xrpl`. A test's family is its chains'. |

## The phone

**Image.** `deploy/phone/` builds one container image. It has the emulator, the `android-35;google_apis;x86_64`
system image (Play services, no Play Store), and the pinned APK of every phone wallet. When the container
starts, it boots one emulator and runs `adb -a server` beside it on the internal network only. Docker can't
build with KVM, so the snapshots are made when the container first starts and kept in a volume (below).

**Builds.** A phone wallet's APK is pinned by version and sha256 in its driver, as extensions are, and fetched
from `DAPPDRILL_WALLET_BUILDS`. Play is the only place Xaman and MetaMask Mobile are published, so a pinned
build is pulled from a phone that has it (`pnpm phone pull <wallet>`: `pm path`, `adb pull`, the split APKs
together). It is put in the builds folder once per version. No Google account is needed after that.

**Prepare.** `pnpm phone prepare <wallet>` takes a phone that has just booted. It installs the wallet,
lets the driver take it through its first screens with `PHONE_PASSCODE` (`setUp`), and saves the snapshot
`<wallet>`. The wallet then holds no account. The container runs it for each wallet that has no snapshot yet,
and a new pinned version makes the snapshot again.

**Where it runs.**
- On a Mac: the AVD from the spike, with `DAPPDRILL_PHONES=adb://127.0.0.1:5037`.
- On the server: a `phone` service in the compose file with `/dev/kvm` passed through, which `sassman` has.
  An emulator wants about 3 GB of memory, and the server has 7 GB with three browsers running. So the server
  is moved up a size before phone tests run there, or phones go on a second machine with KVM, reached the same
  way.

**Pool.** `src/phone/pool.ts` hands out the phones in `DAPPDRILL_PHONES`, one test each. A test that finds
none free waits, as a test waits for its key to be paid back. The worker is one process, so the pool is in
memory. Several workers would share phones through `packages/db/src/locks.ts`, which isn't needed yet.

## Engine

```
src/phone/
  adb.ts        Commands to one phone over its adb server: shell, input (tap, swipe, text, key), am start, install, emu avd snapshot
  screen.ts     What is on the phone: the accessibility tree read with uiautomator, as nodes (text, description, bounds, clickable),
                and find / tap / waitFor by label, the way clicks.ts does for a page. What x.sh did in the spike
  pool.ts       The phones in DAPPDRILL_PHONES, one per test
  prepare.ts    Install a pinned build, set the wallet up, save the snapshot (`pnpm phone prepare`, `pnpm phone pull`)
src/wallet/phone/
  driver.ts     PhoneDriver: what one phone wallet says about itself (below)
  wallet.ts     PhoneWallet: a SessionWallet whose screens are on a phone
  qr.ts         The QR codes in a page's screenshot, read (jsQR)
src/wallet/xaman/            driver.ts, ui.ts
src/wallet/metamask-mobile/  driver.ts, ui.ts
```

**The driver.** It matches `WalletDriver`, with a phone where an extension has a browser context:

```ts
interface PhoneDriver {
  id: PhoneWalletId;
  family: "evm" | "xrpl";
  build: { version: string; package: string; files: { name: string; sha256: string }[] };
  /** The wallet's screens on a phone that was just loaded from a snapshot. */
  open(phone: Phone, log: (m: string) => void): Promise<PhoneScreens>;
}

interface PhoneScreens {
  /** Prepare only: first screens, PHONE_PASSCODE, nothing imported. */
  setUp(): Promise<void>;
  /** The wallet in front and unlocked. */
  unlock(): Promise<void>;
  /** Selects the account, importing it when the wallet doesn't hold it. */
  useAccount(account: { address: string; secret: string }): Promise<void>;
  /** EVM wallets: the network, added when the wallet doesn't have it. */
  useNetwork?(network: { id: number; name: string; rpcUrl?: string; symbol: string }): Promise<void>;
  /** Opens what a scan read (a wc: URI, a xumm.app/sign link) in the wallet. */
  open(uri: string): Promise<void>;
  /** Waits for the wallet to ask the user something, and says what it asks, read off its screen. */
  asked(timeoutMs: number): Promise<PhoneAsk | undefined>;
}

interface PhoneAsk {
  request: WalletRequest;            // kind, and for a signature what the screen says: type, to, amount, data when it shows it
  yes(): Promise<{ pressed: true } | { pressed: false; why?: string }>;   // slide or press, then the passcode
  no(): Promise<void>;
}
```

The whole Xaman spike fits in its driver. `setUp` goes through the first screens with the passcode, declines
push notifications and accepts the terms. `open` is `am start -d <link> -p com.xrpllabs.xumm`. `yes` slides to
accept and types the passcode. `unlock` types the passcode when Xaman was in the background.

`asked` takes a request from either of two places: a sign screen that is already open, or the newest entry
under Events, Requests. An app that keeps Xaman's user token sends every request after the sign-in there, as
Axelar does. So a test scans only to sign in, and a transaction line needs no scan.

**PhoneWallet.** It is a `SessionWallet`, so `browser/session.ts`, the runner, the checks and the makers take
it as they take every wallet. It has no extension, and `owns()` is false for every page. The policy follows
`ExtensionWallet`'s rules: connect and switch are answered yes at once unless a `refuse` waits, a signature
waits in the queue for `approve` or `reject`, and there is the same 60 s for an answer. It is a class of its
own, because its requests come from the phone's screen and an extension's come from the tap. If the policy and
the queue end up copied, they move to one small module both use.

- `attach`: takes a phone from the pool, loads `<wallet>-<run>` when the session carries on from an app's
  setup and `<wallet>` otherwise, then `unlock` and `useAccount`. After that it watches the phone with `asked`
  for as long as the session is open.
- `keep(storageState)`: saves the snapshot `<wallet>-<run>`, so a test that starts from the setup's saved
  storage finds the phone connected too. The run deletes it at the end.
- `closeAll` and `dispose`: write the phone's log and give the phone back.

**The scan step.** Core gets one more step kind, `{ kind: "scan", target?: Locator }`. It takes a screenshot of
the target (or the page), reads the QR code in it, and calls `wallet.scan(uri)`, which a phone wallet opens on
the phone. Every other wallet answers it Couldn't verify: "Scanning needs a wallet on a phone". With no code on
the page, the line no longer fits it, and the test is repaired as for any recording. A `refuse` goes before the
scan, as it goes before the click that makes the app ask. Reading the picture works for every "log in with a
QR code" (WalletConnect's dialog, Xaman's sign-in, an app's own), and needs no knowledge of the app.

**What was asked.** Requests come from the phone's screen, not from the page. The relay between them
(WalletConnect, Xaman) is encrypted, so we see what the wallet shows its user. That is enough for `signed` and
`not-signed`, which look for an address, a function name or an amount in what was signed. The signing review
works on the same reading: a field the screen doesn't show is unverified, and nothing is simulated that wasn't
read in full. MetaMask Mobile shows a transaction's data under its details, so its review can be the whole one.
Xaman's shows the transaction's type, destination, amount, tag and memos.

**Phone log.** At every phone step (scan, ask, answer, unlock) the driver writes the screen's labels to
`phone.json` under the test's artifacts. A result's message quotes the last screen when a phone step is what
failed.

**Accounts.** A phone wallet uses the test's account as extensions do: `useAccount` imports the key when the
wallet doesn't have it. On EVM that is the usual new or kept account. On the XRP Ledger an account costs a
reserve that only a fee-paying deletion gets back, so XRPL is kept accounts only. Xaman imports a 66-hex-character
private key, and `00` followed by an EVM key is a valid secp256k1 XRPL key. So the test wallet's own key is
its XRPL account too (its address comes from `ripple-keypairs`), and there is no second secret to keep. The
suite's `reset` puts the account back before each test.

## The XRP Ledger

Xaman tests need a chain that isn't EVM. That is kept small and apart from the EVM chains, not a rewrite of
`ChainController`:

- Core: `ChainConfig.family?: "xrpl"` (EVM when missing). An XRPL chain's `id` is its network id plus a fixed
  offset, so it never meets an EVM id in the maps that are keyed by id. `rpcUrl` is a `wss://` rippled endpoint.
- Engine: `src/chain/xrpl.ts` with the xrpl client, reading balances (XRP and issued tokens), account info and a
  transaction by hash. Only what `changes`, `figures` and `mined` read on an XRPL chain is added, and the checks
  pick the client by the chain's family.
- `WalletController.address()` returns a string. The few places that hand it to viem take it through
  `evmAddress()`, which refuses an XRPL wallet. A test of one family never reaches the other's code.
- Funding and the sweep stay EVM only, since XRPL accounts are kept.

Axelar offers the XRP Ledger on mainnet only, so these tests move real XRP. How much the account holds and
which tests may sign is the owner's to say (`signing` in the suite, as today). We ask before the first test
that signs.

## Data

- Core: `PhoneWalletId`, `WalletId = builtin | WalletProfileId | PhoneWalletId`, `WALLET_NAME` for both,
  `familyOf(wallet)`, `isPhone(wallet)`, the `scan` step, `ChainConfig.family`, and `canCopy(test, wallet)`,
  which is `usesWallet` and the same family.
- Database: no new column on `tests`. `makes.wallet`, the wallet a test is made with (null for the default).
  `AppSettings.testWith` takes phone wallets.
- `addCopies` copies only what `canCopy` allows. `setTestWith` unticking a phone wallet deletes its copies and
  its own tests alike, and Settings says how many of each before Save.

## Making tests with a phone wallet

- `MakeInput.wallet` and `MakeTestsInput.wallet`: the wallet a test is made with, the default when missing. The
  maker opens its sessions with it, and the test it keeps names it.
- The maker's tools get `scan_qr`, and what the phone asked shows up in tool results as an extension's
  requests do. The model answers with `wallet_approve` and `wallet_reject` as today, and never taps the phone.
- The look with a phone wallet: ticking one runs a look in a session with that wallet. Its prompt adds who
  the user is ("comes with Xaman on their phone") and, when the wallet has copies, asks for what the copies
  don't already cover. Goals of the phone itself are fair game here: a QR code that expires, a sign-in refused
  on the phone, a second request after sign-in.
- Repairs need no change: a repair of a Xaman test is done with Xaman, by `byWallet`.

## Product

- Worker: a batch with phone tests runs them in that wallet's turn, at most one per free phone. A wallet turn
  with no phone configured ends its tests Couldn't verify: "No phone is set up for Xaman tests".
- Web: the "On a phone" chips, the wallet tabs that phone wallets get as soon as they are ticked (while the
  look runs, the tab says it is looking), the phone's log under a test's video, the wallet's name beside a test
  in Runs.
- CLI and dev scripts: `--wallet xaman`, and `pnpm phone prepare|pull`.
- Fake engine: results with a phone wallet and a phone log.

## Order of work

Each step ends with something that runs on its own.

0. **Checks first.** Done 2026-12-01; see "Checked" below. One question is still open: whether Xaman *runs*
   well under ARM translation, which needs an x86 machine with KVM.
1. **A phone in the engine, and Xaman's sign-in.** First, Xaman on an x86_64 emulator, to settle the open check. `src/phone`, `PhoneWallet`, the Xaman driver, the scan
   step, `pnpm phone pull|prepare`. Done when a suite file run with `pnpm suite --wallet xaman` passes twice
   in a row with nobody at the phone. It holds three tests by hand: connecting shows the account, refusing in
   Xaman says it couldn't connect, and the code expires after 5 minutes.
2. **In the product.** Core ids, `makes.wallet`, makes and the look with a phone wallet, the pool in the
   worker, the phone service on the server, the tabs and chips, the phone's log. Done when ticking Xaman on the
   Axelar app makes its own tests, and they pass on the server.
3. **The XRP Ledger.** `family`, `src/chain/xrpl.ts`, the XRPL seed, kept accounts, what Xaman's screen says
   about a signature, the review on it. Done when "Send XRP from the XRP Ledger" passes twice, on an account the
   owner funded.
4. **MetaMask Mobile.** Its driver, a WalletConnect scan, copies of EVM tests, the whole review from its
   screen. Done when the Axelar testnet suite's copies with MetaMask Mobile pass.

## Checked

On 2026-12-01, on the Mac's arm64 emulator (6 GB, 4 cores) with Xaman 5.4.0:

- **Snapshots.** Saving one takes 6 s. Loading one takes 5–6 s, and Xaman's screen can be read 7.5 s after
  the load starts. Xaman comes back in front and unlocked, with nothing to type. It was loaded three times
  over another app. A snapshot is 4.7 GB on disk with 6 GB of memory, so the snapshot a run saves after an
  app's setup is deleted when the run ends. A phone with less memory makes a smaller snapshot; 4 GB on the
  Play Store image hung, so try the lighter `google_apis` image.
- **Import.** Add account, Import an existing account, Full access, Family Seed / Private Key, then one field
  that takes "your account secret (Family Seed) or 66 HEX char. private key" (it can also scan one). Getting
  there is five taps, under 10 s. What comes after the secret is typed, and how long it takes, is measured by
  `.drill/xaman/import.sh` with a throwaway key; nobody has run it yet.
- **Axelar after the sign-in.** Read from its public code. A transaction is a new Xaman payload made with the
  user token from the sign-in, which the page keeps in local storage. The page shows a new QR code, and when
  the payload was pushed it adds "Scan the QR, or approve it in your Xaman app's Events tab". The Events tab
  has a Requests list. Each request waits 5 minutes on Xaman's WebSocket, and a refusal or expiry ends it as
  "rejected or expired". Bifrost, Girin and Joey are WalletConnect wallets with an `xrpl` namespace, so a
  scan reaches them too.
- **x86_64 phones.** The `google_apis` x86_64 images for Android 34 and 35 list `arm64-v8a` beside `x86_64`,
  through `libndk_translation` (read from their `build.prop` in Google's repository). Xaman is one 92 MB
  `base.apk` that is arm64-only. So it installs on the server's kind of phone. Whether it runs well there is
  the one question left, and it needs an x86 machine with KVM.

## Limits

- One phone is one test at a time. An emulator takes about as much memory as three browsers.
- A phone wallet answers as its user can: scan, approve, refuse. Closing the wallet halfway through or taking
  the phone offline are not steps yet.
- No picture of the phone, only its log. The wallets block screen recording.
- What a phone wallet was asked is what its screen says. A field it doesn't show stays unverified.
- A pinned APK goes stale when Play drops the version, so a newer build is pulled and pinned on purpose. A
  build is never fetched from Play during a run.
