# Shotgun Clause

https://github.com/user-attachments/assets/103cd6e1-a23c-4830-a9c0-befaa077cc59

**Two founders can no longer work together. One names a price per share. The other must sell at
that price, or buy at it. Shares and money move in the same transaction.**

A [Stellar](https://stellar.org) (Soroban) contract and a two-button page, running on testnet.
Built for the _Stellar Hacks: Full Orbit_ hackathon.

```bash
npm run demo
```

That installs the page and opens it on the contract already deployed to testnet. It needs Node
22.18 or later and nothing else: no wallet, no keys, no account.

## The problem

Asha and Ben own a small studio half and half and no longer agree. Neither will leave, neither
trusts the other's valuation, and the business waits while they argue about what it is worth.

A **shotgun clause** (also called a Texas shootout) is the contractual way out. One owner names a
price per share; the other must either accept it and sell, or buy the first owner's shares at that
same price. Because whoever names the price does not know which side they will end up on, a price
that is too low or too high can be turned against them.

On paper it still has to be performed: someone must find the money, someone must hand over the
shares, and either side can stall. Here both sets of shares are already in a contract, the price
comes with the money behind it, and the answer settles everything at once.

**Who it is for:** two partners whose ownership is held as tokens and who want the exit rule
enforced by the thing that holds the shares, agreed while they still get along.

## Evidence

- **The clause is an established exit provision.** It is described, including the rule that a
  recipient who does not respond is assumed to have accepted, in
  [Wikipedia: Shotgun clause](https://en.wikipedia.org/wiki/Shotgun_clause) (the article itself
  asks for more citations).
- **Courts have enforced it.** In _FSC (Annex) Limited Partnership_, 2020 ONSC 5055, an Ontario
  court ordered the buying side of a shotgun clause to complete the purchase and rejected the
  argument that the COVID-19 downturn had frustrated it. See the
  [note by Norton Rose Fulbright lawyers, republished by Legal 500](https://www.legal500.com/intelligence/canada/food-drugs-healthcare-life-sciences/strong-medicine-and-a-bitter-pill-ontario-court-upholds-shotgun-clause-despite-covid-19-pandemic).
- **It has a known weakness.** The same Wikipedia article says shotgun clauses "tend to favour
  people with cash readily available". This contract lets another account put up money for the
  side that is short; it does not remove the advantage.

We found no usage figures for the clause and claim none.

### What already exists

- [Pacta](https://github.com/pzprado/Pacta) ([ETHGlobal Brussels 2024](https://ethglobal.com/showcase/pacta-9oobb))
  already puts a shotgun clause on an Ethereum-style chain, with offers, counter-offers, expiry and
  a price oracle. In [its contract](https://github.com/pzprado/Pacta/blob/main/src/Shotgun.sol) the
  parties bind themselves by granting a token allowance, so the shares stay in their wallets until
  a trade. Here the shares are deposited when each founder signs.
- [SwapDesk](https://github.com/Temi-suwa18/swapdesk) is a Stellar swap desk: the maker posts an
  offer and a taker fills it, so who buys and who sells is fixed by the offer. Here the _other_
  side chooses, which is the whole point of the clause.

On 26 December 2026 we searched GitHub for a shotgun clause on Stellar and found none. That is a
search of public repository names, descriptions and code, not proof that none exists.

## What it does

| Step                                             | Who signs         | What moves                                                           |
| ------------------------------------------------ | ----------------- | -------------------------------------------------------------------- |
| **Propose** the terms: stakes and time to answer | First founder     | Their shares into the contract                                       |
| **Sign**                                         | Second founder    | Their shares into the contract. Neither can now leave alone          |
| **Name a price** per share                       | Either founder    | Cash to buy the other out, into the contract                         |
| **Back** the buyer (optional)                    | Any account       | Cash towards the answering founder buying                            |
| **Sell**                                         | The other founder | All shares to the namer, the locked cash to the seller               |
| **Buy**                                          | The other founder | All shares to the buyer, the namer's lock and the price to the namer |
| **Settle** after the deadline                    | Anyone            | Same as Sell                                                         |

The rules that matter:

- **No answer counts as Sell.** Answers are accepted up to and including the deadline. After it,
  _somebody has to submit `settle`_: nothing on the network runs by itself. It needs no founder's
  signature; the founder who named the price has the obvious reason to send it, and the page shows
  a button for it.
- **One price per agreement,** and it cannot be withdrawn. Whoever names it first does so.
- **Unequal stakes work.** The price is per share, so with 60/40 at $2 the 60% founder locks $800
  to buy 400 shares, and the other pays $1,200 to buy 600.
- **Rounding:** an amount is `shares × price`, rounded **up** to the next 0.0000001, so a seller is
  never paid less than the named price.
- **Nothing is stranded.** Before the second signature the first founder can cancel. If no price is
  ever named, the founders can unwind together and each gets their own shares back. If one of them
  has vanished, the other can still name a price and, after the deadline, settle. Unused backing is
  returned to whoever put it up.
- **Nobody can block it by refusing to receive.** A founder could remove their trustline so that a
  payment to them fails. The settlement still happens; what could not be delivered is held for them
  and `claim` sends it once they can receive.

## Try it

`npm run demo`, then:

1. **Start the demo.** The page makes three test accounts, gives them test tokens, has Asha
   propose, Ben sign and Asha name $1 a share with $500 locked (about half a minute).
2. On Ben's card press **Sell** (or **Buy**). One transaction later the cards show the new holdings,
   with a link to that transaction.
3. Press **Reset and replay** and press the other button.

Also in the set-up: 60/40 stakes; a Ben who is short of cash, with a third account that backs them;
and a one-minute deadline, to watch silence count as Sell. **Demo deadlines are minutes and are
labelled on screen. A real agreement would give weeks** (the page defaults to 30 days, and the
contract accepts from 1 minute to 90 days).

**Your agreement** is where two real founders act, each in their own browser: make a test key (or
connect [Freighter](https://www.freighter.app)), get test tokens, propose to the other founder's
address, send them the link, sign, name a price, answer.

The four recorded runs listed [below](#testnet) can also be opened from that page, with each step and its
transaction, and no key at all.

## Testnet

<!-- testnet:start -->

|                       | Id                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agreement contract    | [`CAQ34ALR4EUGCEB3DCNKDYXBSPPIJWYVNDL6SSCDL6PNFEFC2VYWCGKP`](https://stellar.expert/explorer/testnet/contract/CAQ34ALR4EUGCEB3DCNKDYXBSPPIJWYVNDL6SSCDL6PNFEFC2VYWCGKP) |
| Wasm hash             | `456b0642cec02374f2e1a75fde4f227b927b6b0ed6f58736f5dd3f90fd4fda4b`                                                                                                      |
| Test share `STUDIO`   | [`CBTJ4PXCY5GDDFSZZYBL75FWPMMAZOOB46VKG7VCFAW3STLFYTNOFRK6`](https://stellar.expert/explorer/testnet/contract/CBTJ4PXCY5GDDFSZZYBL75FWPMMAZOOB46VKG7VCFAW3STLFYTNOFRK6) |
| Test dollar `TESTUSD` | [`CD4W25U7YHKTLK7VTGL64D5OGTCJCUHDE4OM7NJRVM7MDTCBZRDHC7HO`](https://stellar.expert/explorer/testnet/contract/CD4W25U7YHKTLK7VTGL64D5OGTCJCUHDE4OM7NJRVM7MDTCBZRDHC7HO) |

Four recorded runs, one for each way an agreement can go:

**Sell: Asha names $1 a share and Ben sells** (agreement `126408361453136`)

- Asha proposes 500/500 and deposits 500 shares: [`4afdf8e80b34`](https://stellar.expert/explorer/testnet/tx/4afdf8e80b34b3decbcb8013b03e95c0c881c9215838622b04976d876a83ce85)
- Ben signs and deposits 500 shares: [`0a6db83d7ddf`](https://stellar.expert/explorer/testnet/tx/0a6db83d7ddfc1cf729f4af6427e0b7141211a618f9ff58265171036302185f1)
- Asha names $1 a share and locks $500: [`e584b84167ce`](https://stellar.expert/explorer/testnet/tx/e584b84167ce0b5a048ec172287fd991959ab6bf5bc3e0fabc8e7b7fab597acb)
- Ben sells: 1,000 shares to Asha and $500 to Ben: [`917ac3eda10f`](https://stellar.expert/explorer/testnet/tx/917ac3eda10ff681dfe5e20a7946f00d98671ae0df4d3f05ed9ac60e57fc5601)

**Buy: 60/40, and another account backs Ben** (agreement `225389544251046`)

- Asha proposes 600/400 and deposits 600 shares: [`a7a87aab0708`](https://stellar.expert/explorer/testnet/tx/a7a87aab07082ba25007f38819c93a1e72406b717f2925a8ebbd796eaf2f5c4d)
- Ben signs and deposits 400 shares: [`52d267005ea2`](https://stellar.expert/explorer/testnet/tx/52d267005ea2b693f4db2a807085c0be0cb04b4bfbc72b064b336e3a69b6a792)
- Asha names $2 a share and locks $800: [`739fb2d4682d`](https://stellar.expert/explorer/testnet/tx/739fb2d4682dd6940ec812ee14b369b39f8dca2d7ebe6dba57c61b05451ddeaa)
- Chen puts up $1,000 towards Ben buying: [`2abbf2b331c9`](https://stellar.expert/explorer/testnet/tx/2abbf2b331c9bf2bf32db432745c0533930d2365ee9a8844348e4a7fbd426189)
- Ben buys with $200 of their own: 1,000 shares to Ben and $2,000 to Asha: [`33bee6c8acc1`](https://stellar.expert/explorer/testnet/tx/33bee6c8acc18a79399b5e62c86e599463b7feed2f10b254f98d349a27bff0ac)

**Unwind: both agree to call it off before any price** (agreement `134263177299806`)

- Asha proposes 500/500: [`321365fad47a`](https://stellar.expert/explorer/testnet/tx/321365fad47a83ed716dd43bfde85c7b25b110622bad03f628bf068dc3facf15)
- Ben signs: [`dd63eeda5adf`](https://stellar.expert/explorer/testnet/tx/dd63eeda5adfb07473a3bf60298550c7060ae3eed68a3c5013b05c79435c4475)
- Asha agrees to unwind: [`130839590ec8`](https://stellar.expert/explorer/testnet/tx/130839590ec8e1062e85d27b1e98939f611613fb4ace58f49822fdef50007685)
- Ben agrees: each gets their own shares back: [`32b3abc95914`](https://stellar.expert/explorer/testnet/tx/32b3abc959141da100547cf70aa419f88ec1d641690342a4bcc9f3da8c91e999)

**Silence: no answer counts as Sell, even with Ben unable to receive the money** (agreement `92912424410345`)

- Asha proposes 500/500 with a 60-second window: [`2db1319e03c9`](https://stellar.expert/explorer/testnet/tx/2db1319e03c93e0b48ac16623dfb31a393f2a81aab7cd18e7dac8bbbdeb3fbd9)
- Ben signs: [`042fad9918f4`](https://stellar.expert/explorer/testnet/tx/042fad9918f4425a33150eff4eb86acfcb9ecf185533457c74dd32e477513275)
- Asha names $1 a share and locks $500: [`ef48792d931d`](https://stellar.expert/explorer/testnet/tx/ef48792d931dd40b3f43bd5fe0b1d160a6dcba5d3aa3cdaf2409247aa65d14fa)
- Ben removes their cash trustline to block the payment: [`37bdb47f574e`](https://stellar.expert/explorer/testnet/tx/37bdb47f574e3ec193532aa46e040382270a766d88380d1bd1eb3e438c01c83b)
- Asha submits it after the deadline: the shares move, the $500 is held for Ben: [`7463d66324df`](https://stellar.expert/explorer/testnet/tx/7463d66324df371b896d75ed9c512bca946ff89ee9aa08a0fb808de017f270d3)
- Ben adds the trustline back: [`0be651b5a578`](https://stellar.expert/explorer/testnet/tx/0be651b5a5781bbb489204fc17bfb01653703a9d524775f0ef92c5fbd91917e5)
- Ben collects the $500: [`4c16c45f122a`](https://stellar.expert/explorer/testnet/tx/4c16c45f122ab2a683675935fe703db59a8276808c0c38fafac869f119ad5378)

<!-- testnet:end -->

Check all of it without a key:

```bash
npm ci
```

```bash
npm run verify
```

It confirms that each transaction below succeeded, that the contract runs the recorded Wasm and
exposes no administrator or upgrade function, that each recorded agreement is in the recorded state
with those balances, and that the contract and token entries live at least 120 days.

## How it is built

```
contracts/agreement/   the agreement contract (Rust, soroban-sdk 30) and its tests
web/src/               the page (React, TypeScript, @stellar/stellar-sdk); chain/ talks to the network
scripts/               deploy, verify, and a private local network
tests/                 browser tests
deployments/           contract ids and recorded runs
```

One contract holds every agreement, each under its own id. Shares and cash are ordinary Stellar
assets used through their built-in token contracts, so there is no custom token to trust.

A settlement on a block explorer also shows transfers of **0** from the contract to itself. They
are deliberate. When a token refuses a payment, the network still counts the contract's balance
entry as written, while the pre-flight simulation does not, so the transaction was rejected on
testnet for exceeding its declared write bytes (the unit tests passed). Writing the entry first
with an empty transfer puts it in the estimate, so an ordinary client can settle.

**For Solidity readers:** `require_auth()` plays the role of checking `msg.sender`, but takes the
address as an argument. There is no `approve` step: a founder's signature covers the call and the
token transfer inside it. Storage is rented, so every write extends the agreement's life to 150
days. There is no reentrancy: the network does not allow it.

### Run the tests

```bash
npm ci && npm run check && npm test
```

The contract tests need Rust (the pinned toolchain installs itself) and
[Stellar CLI 30](https://developers.stellar.org/docs/tools/cli). Every one runs twice, against the
Rust code and against the built Wasm:

```bash
npm run contracts:test
```

The browser tests send real transactions, to testnet by default:

```bash
npx playwright install chromium && npm run test:browser
```

CI runs them against a private network in Docker instead (`npm run local -- --no-page`, then
`VITE_NETWORK=local npm run test:browser`).

### Deploy your own

```bash
stellar contract build && npm run deploy
```

This creates fresh accounts from friendbot, deploys the contract and two test assets, records four
runs and rewrites `deployments/testnet.json`. No key is saved. Testnet is reset from time to time;
after a reset this is how to bring the demo back.

## What is mocked

- **The company and its shares.** `STUDIO` is a test asset that stands for a studio's shares.
- **The money.** `TESTUSD` is our own test dollar, not USDC.
- **Getting tokens.** The issuer left standing offers on testnet's exchange that sell both assets
  for test XLM, which friendbot gives away. Anyone can buy them; they are worth nothing.
- **The founders.** In the demo one person holds both keys, in the browser.

The contract, the transactions, the deadlines and the balances are real testnet ones.

## Limits

- **This moves tokens, not registered company shares.** It does not change any share register, and
  whether a court would treat a token transfer as performing a shareholders' agreement is untested
  here. It is not legal advice.
- **It favours the founder with cash.** Someone who cannot raise the price in time, even with a
  backer, can only sell. Backing is a loan or gift between those two people; the contract does not
  record who owes whom, and the shares bought go to the founder, not the backer.
- **Silence loses.** A founder who never sees the price (away, ill, lost key) sells at whatever was
  named. The contract cannot notify anyone. Choose a long window.
- **Two founders, one price, no negotiation.** No counter-offers, no third shareholders, no
  dividends, vesting or voting.
- **The token issuer still has its powers.** An issuer with freeze or clawback enabled could freeze
  or take back tokens the contract holds. The test assets here have neither enabled. Both founders
  should check the two token addresses before signing; only standard Stellar assets are supported.
- **Not audited.** Testnet only.
- **Freighter is unverified:** the connect button and signing path are written, but were never run
  with the wallet installed.
- The page finds past transactions through the RPC server, which keeps events for a few days. The
  agreement itself stays readable; older links come from a block explorer.

## Licence

[MIT](LICENSE)
