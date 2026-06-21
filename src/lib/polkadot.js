// Polkadot reader. Reads the account's balance via direct state_getStorage
// JSON-RPC (keyless, CORS-open) on BOTH the relay chain and Asset Hub — since
// the 2025 migration, balances and staking largely live on Asset Hub, so the
// relay chain alone reads empty. `frozen` (relay staking locks) and `reserved`
// (Asset Hub staking holds + deposits) are the bonded/staked portion.
import { decodeAddress, blake2AsU8a } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { binancePrices } from './prices.js'

const DOT = 1e10
// twox128("System") ++ twox128("Account") — the constant System.Account prefix.
const SYSTEM_ACCOUNT = '0x26aa394eea5630e07c48ae0c9558cef7b99d880ec681799c0cf30e8886371da9'
const ENDPOINTS = [
  ['https://rpc.polkadot.io', 'https://polkadot-rpc.publicnode.com', 'https://1rpc.io/dot'],
  ['https://polkadot-asset-hub-rpc.polkadot.io', 'https://statemint.api.onfinality.io/public', 'https://polkadot-asset-hub-rpc.publicnode.com'],
]

async function getStorage(rpcs, key) {
  let lastErr
  for (const url of rpcs) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'state_getStorage', params: [key] }) })
      if (!res.ok) throw new Error(`Polkadot RPC ${res.status}`)
      const j = await res.json()
      if (j.error) throw new Error(j.error.message)
      return j.result || null
    } catch (e) { lastErr = e }
  }
  throw lastErr || new Error('Polkadot RPC unavailable')
}

function u128(hex, off) {
  let v = 0n
  for (let i = 15; i >= 0; i--) v = (v << 8n) | BigInt(parseInt(hex.substr((off + i) * 2, 2), 16) || 0)
  return v
}

export async function fetchPolkadot(dotAddress) {
  try {
    const pubkey = decodeAddress(dotAddress.trim()) // SS58 → 32-byte account id
    const key = SYSTEM_ACCOUNT + u8aToHex(blake2AsU8a(pubkey, 128), -1, false) + u8aToHex(pubkey, -1, false)

    const [raws, prices] = await Promise.all([
      Promise.all(ENDPOINTS.map((rpcs) => getStorage(rpcs, key).catch(() => null))),
      binancePrices(['DOTUSDT']),
    ])

    // Sum across relay chain + Asset Hub.
    let free = 0n, reserved = 0n, frozen = 0n
    for (const raw of raws) {
      if (!raw) continue
      const hex = raw.replace(/^0x/, '')
      // AccountInfo: 4×u32 (16 bytes), then { free u128, reserved u128, frozen u128, flags u128 }.
      free += u128(hex, 16)
      reserved += u128(hex, 32)
      frozen += u128(hex, 48)
    }

    const price = prices.DOTUSDT || 0
    const available = Number(free - frozen) / DOT      // transferable
    const staked = Number(reserved + frozen) / DOT     // bonded/held (staking)

    const positions = []
    const push = (title, kind, amount) => {
      const value = amount * price
      if (value >= 0.01) positions.push({ title, subtitle: `Polkadot · ${kind}`, value, amount, amountSymbol: 'DOT', chainLabel: 'Polkadot' })
    }
    push('DOT', 'Available', available)
    push('Staked DOT', 'Bonded', staked)

    return { positions, total: positions.reduce((s, p) => s + p.value, 0) }
  } catch (e) {
    throw new Error('Polkadot read failed: ' + (e.message || e))
  }
}
