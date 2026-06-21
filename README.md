# Pouls

_Pouls_ (French for "pulse") — a Vue 3 + PrimeVue dashboard that tracks the live pulse of your DeFi positions across:

- **Kamino** (Solana) — lending/borrowing, multiply, leverage, concentrated liquidity, earn vaults, and staking — from a **Solana** address.
- **Beefy** (EVM) — auto-compounding vaults on **Ethereum** and **BNB Chain** — from an **EVM (0x)** address.

## How it works

| Source | Data |
| --- | --- |
| Kamino | Official Kamino API — `GET https://api.kamino.finance/portfolio/{address}` returns every position section, already priced in USD. |
| Beefy | Vault registry + price feeds from `api.beefy.finance`, then **live on-chain** mooToken (share) balances read via **Multicall3** with viem. USD = `shares × pricePerFullShare × underlyingPrice`. |

Beefy reads use viem's `fallback()` transport across several public RPCs, so a single
flaky endpoint won't break the read. If *all* RPCs fail, the UI shows a warning rather
than a misleading $0.

## Run

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle in dist/
```

Enter a Solana address, an EVM address, or both. Addresses are saved to
`localStorage` and reloaded on the next visit. Use **Refresh** to re-fetch.

## Structure

```
src/
  lib/
    kamino.js        # Kamino portfolio API + normalization
    beefy.js         # Beefy registry + on-chain multicall pricing
    format.js        # USD/token/percent formatters + address validation
  components/
    AddressForm.vue
    SummaryCards.vue
    AllocationChart.vue   # doughnut allocation by protocol/chain
    KaminoPanel.vue
    BeefyPanel.vue
  App.vue            # orchestration, state, error handling
  main.js            # PrimeVue (Aura dark theme) setup
```

## Notes

- Both APIs are public and CORS-enabled, so everything runs client-side with no backend or keys.
- Beefy positions are valued at the API's `pricePerFullShare` snapshot (refreshed each harvest); share balances are always read live on-chain.
- To track more EVM chains, add them to `CHAINS` in [src/lib/beefy.js](src/lib/beefy.js) (any Beefy-supported chain with a Multicall3 deployment).
