# Tests with other wallets

Written 2026-11-28. The plan for running a test with a wallet of the user's choice: our own wallet,
or the real MetaMask, Rabby, Coinbase Wallet or Trust Wallet extension. It replaces the environment
variable that chose the real MetaMask for a whole run (`real-metamask.md`).

## What a user gets

- Every app is tested with the **DappDrill wallet** by default. It is the wallet tests are made with:
  it is fast, it runs anywhere, and it can answer in ways no real wallet can be made to (an error code
  of our choosing, a chain it pretends not to know). An app's setting says which wallet it is listed
  as in the app (MetaMask, Rabby, Coinbase Wallet, Trust Wallet).
- A test can be **tested with another wallet**: a copy of the test that runs with the real extension.
  The copy is a test of its own (its own steps, results and repairs) that remembers which test it is a
  copy of. One copy per wallet.
- Copies are made from one test (its menu, or the wallet switcher on its page), from the selected
  tests, or from every test of the app at once.
- The tests list shows one wallet at a time, with a tab per wallet once an app has copies. The page of
  a test has a switcher between the test and its copies.

Why copies and not one test run several times: a recording is of one wallet. The steps that choose the
wallet in the app differ, a repair with Rabby must not rewrite what MetaMask's run relies on, and each
copy needs a result, a history and a "bug found" of its own. The price is that a copy doesn't follow a
later edit of its original; "Take the original's steps again" on a copy is the way to bring it back.

## Words

| In code | Means |
| --- | --- |
| `WalletProfileId` (core) | A wallet brand: `metamask`, `rabby`, `coinbase`, `trust`. What the DappDrill wallet is listed as, and the id of that brand's real extension. |
| `WalletId` (core) | The wallet a test runs with: `builtin` (the DappDrill wallet) or a brand (its real extension). |
| `DEFAULT_WALLET` | `builtin`. A test with no `wallet` runs with it. |
| copy / original | `tests.variant_of` points from a copy to its original. Always one level: a copy of a copy points to the first original. |

## Data

Core (`packages/core`):

- `Test.wallet?: WalletId`. Missing means the default.
- `Suite.wallets: Record<WalletId, { setup?, reset? }>`: the setup and reset for the tests of a wallet
  whose way into the app is another than the default wallet's. `startOf(suite, wallet)` reads with the
  default's as the fallback; `withStart(suite, wallet, start)` writes (`builtin` writes `suite.setup` /
  `suite.reset`). `suiteFor(suite, wallet)` is the suite as one wallet's tests see it.
- `TestResult.wallet?: { id, version? }`: what it ran with.

Database (`packages/db`): `tests.wallet` (null is the default) and `tests.variant_of` (the original's
id; set to null when the original is deleted, so the copy lives on as a test of its own). A unique
index on `(variant_of, wallet)`.

The setup for a wallet: when the first copy for wallet W is made and W is not the brand the DappDrill
wallet is listed as, the app gets `suite.wallets[W].setup`: the default setup's lines with their
recordings taken off and the brand's name written where the default's was ("it is listed as Rabby").
The first run stops there as Couldn't verify, the repair that follows does the setup once with a model
in a browser that has W, records it, and the copies are run again. Nothing was broken, so while that
repair works the page says what it is ("Recording the setup with Rabby", each test Ready or Not ready);
a setup that had a recording and lost it is told as a repair. When W is the brand the DappDrill
wallet is listed as, the default setup's recording fits the real extension too and nothing is added.
A repair done with W never rewrites the default setup: what it changes is kept under W.

A copy's own lines get the same treatment, one line at a time (`linesForWallet` in core): a line that
names the brand the default is listed as, in its sentence or in its code ("Click Disconnect MetaMask"),
says W's name instead and loses its code, so the same repair writes it for W. Every other line keeps
its code, which is what makes a copy cheap: most lines never mention a wallet.

## Engine

```
src/wallet/
  session-wallet.ts   What a session needs of any wallet (today's SessionWallet, RequestContext, PendingSignRequest, DEFAULT_POLICY, kindOf, errorLine)
  builtin/            The DappDrill wallet: the page side (inject.ts) and the node side (today's controller.ts)
  extension/          Everything a real extension needs that isn't about one wallet
    wallet.ts           ExtensionWallet: the requests seen, the policy's answers, the queue of what waits to be signed, approve / reject
    driver.ts           WalletDriver: what one wallet must say about itself (below)
    build.ts            A pinned build: fetched, checked against its sha256, unpacked (zip, or crx with the store's id kept)
    profile.ts          The browser profile a wallet lives in: made, carried to the next session, kept, removed
    tap.ts              What passes between the page and the wallet, seen at the provider
  metamask/ rabby/ coinbase/ trust/    One driver each: the pinned build and the wallet's own screens
  wallets.ts          The list: WalletId → what makes its session wallet
```

Rules:

- `browser/session.ts` and `browser/launch.ts` know no wallet by name. A session asks `wallets.ts` for
  the wallet of its `WalletId` and treats every wallet through one interface: what the browser must be
  launched with, attaching to the context, which pages are the wallet's own, keeping state for the next
  session, cleaning up.
- Adding a wallet is: a folder with its driver, a line in `wallets.ts`, its id and name in core, its
  icon in the web app. Nothing else.
- Which wallet a session uses comes from `SessionOptions.wallet` (a `WalletId`), set by the runner from
  the test. No environment variable chooses it. The dev scripts and the CLI take `--wallet <id>`: run
  these tests with this wallet in place of their own.
- What a real wallet cannot do is refused once, in `ExtensionWallet`, with the reason: an answer with
  another code than 4001, a chain it pretends not to know, two wallets at once.

The driver (`extension/driver.ts`). What is one wallet's own is its build, its screens and its quirks
(MetaMask: a fee it has to give headroom, a Confirm it keeps shut). That is what a driver is:

```ts
interface WalletDriver {
  id: WalletProfileId;
  build: { version: string; url: string; sha256: string; format: "zip" | "crx" };
  /** The wallet's screens in a browser launched with it. Nothing is done on them yet. */
  open(context: BrowserContext, extensionId: string, log: (m: string) => void): Promise<WalletScreens>;
}

interface WalletScreens {
  /** First run: a wallet whose account is this key. */
  setUp(key: Hex): Promise<void>;
  /** A profile carried from an earlier session: unlocked, ready to be asked. */
  unlock(): Promise<void>;
  /** Selects the account, importing its key when the wallet doesn't hold it. */
  useAccount(address: Hex, key: Hex): Promise<void>;
  /** Selects the network, adding it when the wallet doesn't have it. `rpcUrl` is missing when the run has none for the chain. */
  useNetwork(network: { id: number; name: string; rpcUrl?: string; symbol: string }): Promise<void>;
  /** Waits for the wallet to ask about a request. Undefined when `over()` says it was answered unasked, or nothing was asked in time. */
  asked(request: WalletRequest, over: () => boolean, timeoutMs: number): Promise<Ask | undefined>;
}

interface Ask {
  /** Presses the button that agrees. When the wallet keeps it shut: refuses instead and returns what the wallet says. */
  yes(): Promise<{ pressed: true } | { pressed: false; why?: string }>;
  no(): Promise<void>;
}
```

No test id, URL or quirk of a wallet lives outside its folder. Which pages are the wallet's own is not
the driver's to say: every page that is not http(s), and every page there was before the wallet was ready.
A driver that has to ask its wallet something from a page (Trust Wallet's network is chosen that way) opens
one of ours on a `*.dappdrill.test` host, served from the session itself; what such a page asks is no part of
the test. The page's own script does the asking: a stealth browser evaluates what node sends in a world apart,
which shares the page's elements and events and none of its globals, so `window.ethereum` isn't there (the
DappDrill wallet's events from the test's side go as an event on the window for the same reason). A wallet that still has work of its own after it answered the page (Coinbase Wallet puts a site on
its network only once it is connected) says when it is done with `settled()`, and an action waits for it.

The tap (`extension/tap.ts`). Every wallet has its own transport between its content script and its page
script, so the tap is at what they share: the provider. An init script,
in place before any script of the app, wraps `request` (and `send`, `sendAsync`, `enable`) on every
provider announced over EIP-6963 and on `window.ethereum`, and listens to `chainChanged` and
`accountsChanged`. It reports what the app asked and what it was answered, per document, as today. A
call that passes through two wrapped objects is one request.

Builds are pinned by version and sha256 and come from the wallet's official source: a GitHub release
(MetaMask, Rabby) or the Chrome Web Store (Coinbase Wallet, Trust Wallet). The store serves only its
latest build, so a pin there goes stale when the wallet updates: `DAPPDRILL_WALLET_BUILDS` names a
folder or URL that holds the pinned files, tried first, and the worker's image is built with every
pinned build inside it. A crx is unpacked with its public key written into the manifest, so the
extension keeps the id it has in the store.

The runner. A run is of one wallet: `openSuite` takes it, uses that wallet's setup and reset, and
opens every session with it. `runSuite` and `repairSuite` take a suite whose tests are of several
wallets, do them a wallet at a time (the default first) and hand back one result in the tests' order.
`repairSuite` repairs the setup and reset of each wallet that a test of the given suite runs with, and
says what it changed in the suite's own shape: `setup` and `reset` for the default wallet, `wallets` for
the others. Making tests stays with the default wallet.

## Product

- `packages/db`: the two columns, `testOf` / `addTest` carry `wallet`, `addCopies(db, appId, testIds, wallet)`
  makes the missing copies in one transaction and adds the wallet's setup when it is needed.
- `apps/worker`: a batch is one `runSuite` whatever its wallets. A repair is given the tests it repairs
  and the tests it runs after, so the engine knows whose setup to do; what it changed is kept by wallet.
- `apps/web`:
  - Tests list: a tab per wallet once the app has copies (count and a status dot on each), the
    DappDrill wallet's first. "Run all" still runs every test of the app; the tab has its own "Run these".
  - A test's menu and the selection bar: "Test with another wallet". The app's menu: the same for every
    test, in a dialog that says how many copies it makes and asks whether to run them now.
  - A test's page: a switcher between the test and its copies with each one's status, and the wallets
    still to add. A copy's menu: "Take the original's steps again".
  - Renaming a test or moving it to another group takes its copies along.
  - New app and Settings: "Test with", the DappDrill wallet and a chip per real wallet (`AppSettings.testWith`).
    Ticking one copies the tests that have to do with the wallet, and the make copies those it keeps later;
    unticking one deletes its copies, said before Save. Settings shows a wallet ticked whose tests were copied
    one by one too, and the setup of each wallet that has its own. The brand the DappDrill wallet is listed
    as is MetaMask, and no form asks for it (`AppSettings.wallets` keeps another one an app was saved with).
  - Runs: the wallet beside the name of a test that isn't the default's.
- `packages/cli`: a test in the file may say `"wallet": "rabby"`; `--wallet` on `run` and `repair`.
- `packages/engine/src/fake`: results carry the wallet, repairs answer in the new shape.

## Limits

- A copy doesn't follow its original's edits (see above).
- A real wallet answers as a user can: approve or refuse. Tests that need more stay with the default wallet.
- A real wallet needs Chromium, and a browser of its own per test: slower, by the time the wallet takes
  to be set up (about 20 s for MetaMask on a laptop, a minute on the server). On a new account the setup is one
  test's alone, so that test goes on in the setup's browser, on a page of its own (`carryOn` in
  browser/session.ts), and the wallet isn't closed, opened and unlocked again. One set-up wallet for every test
  would save little more: unlocking it and importing the test's key takes most of that time, and tests would
  share what the wallet remembers.
- Tests are made with the default wallet only.
- Phantom is left out: it has no custom EVM networks, so it can't be pointed at a test chain.

## What each wallet does its own way

A copy fails or stops where its wallet really differs from the default, which is what it is for. What was
seen with the pinned builds, so a result that surprises can be told from a fault of ours:

- **MetaMask** asks again after an app disconnects it. It adds headroom to a fee, and keeps Confirm shut
  on a transaction the account can't pay: the request is answered "insufficient funds" with what MetaMask says.
- **Rabby** answers a switch to a chain it doesn't have with -32603 where others say 4902. A site that
  isn't connected is on Rabby's own default chain, whatever was chosen. A chain Rabby integrates keeps
  Rabby's RPC; with no RPC from the run a chain is found by its name. Its security check can hold the
  button: the driver presses "Ignore all", as a user can, and the request goes on.
- **Coinbase Wallet** keeps a network per site and offers it only once the site is connected, so the driver
  sets it right after the connection (Settings, Connected dapps: about 12 s on every connect). A site that
  first connects in a carried session starts on Ethereum. Its built-in networks use Coinbase's RPCs, not the
  run's. It stays connected to a site that disconnected on its own side, and it switches to a network it
  knows without asking: a test that refuses a second connection, or a network switch, has nothing to refuse
  and ends Couldn't verify. It sets a fee with no headroom, so on a chain whose base fee is moving the node
  can refuse the transaction ("max fee per gas less than block base fee", seen on Arbitrum Sepolia): the
  line ends Couldn't verify with what the chain said, and a run goes through only when the base fee holds
  still. Nothing in the recording is at fault, so the test isn't marked for repair and no repair follows the
  run (`underpriced` in `wallet/errors.ts`, for any wallet whose own fee a chain refuses). The window it asks about an app's transaction in shows the fee ("$0" there) with nothing to choose
  or type, so the driver has no fee to raise, as a user has none. It asks for its password
  again before a signature in a carried session.
- **Trust Wallet** shows itself on https pages and localhost only, and answers `eth_accounts` with nothing
  for the first moments of a page: an app that reads its accounts once, at load, starts disconnected and has
  to be connected by a line of the test. Its network is one for all sites, chosen with a switch request
  from a page of ours and added under Settings, Developer when it is unknown. It warns about a contract it
  doesn't know ("Critical Risk Alert"): the driver goes on past it, as a user can, and the log says so.

Not tried yet: selecting the second account in Coinbase Wallet from its account switcher.
