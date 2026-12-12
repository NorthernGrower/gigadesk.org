export const EXCHANGE_META = {
  binance_us: {
    name: 'Binance US',
    testnet: false,
    needsPassphrase: false,
    note: 'US-regulated venue on the same API surface as Binance — the market feed this desk already runs on.',
  },
  binance: {
    name: 'Binance',
    testnet: true,
    needsPassphrase: false,
    note: 'Global venue with a spot testnet for safe dry runs. Key access can be region-blocked.',
  },
  bybit: {
    name: 'Bybit',
    testnet: true,
    needsPassphrase: false,
    note: 'Large derivatives venue; unified account API with a testnet.',
  },
  kucoin: {
    name: 'KuCoin',
    testnet: false,
    needsPassphrase: true,
    passphraseHint: 'The phrase you typed when you created the key, exactly as you typed it. The desk signs it with your API secret before sending — never paste anything KuCoin did not ask you to type.',
    note: 'Live keys only: KuCoin has retired its public sandbox. Paste the passphrase you typed when creating the key, exactly as you typed it. Enable margin trading on the key to short through KuCoin — spot funds sit in the trading account and short collateral in the margin account.',
  },
  // A Hyperliquid connection is two things: the account's own 0x address, which
  // reads the account with no signature at all, and the API (agent) wallet's
  // private key, which is the only thing that can do. The key is stored encrypted
  // and never shown again; the address is public and is what the reads use.
  hyperliquid: {
    name: 'Hyperliquid',
    testnet: true,
    needsPassphrase: false,
    needsSecret: true,
    keyLabel: 'Account address',
    keyPlaceholder: '0x...',
    secretLabel: 'API wallet private key',
    secretPlaceholder: '0x...',
    secretHint: 'In the Hyperliquid app: More → API → Generate, name it "Gigadesk", paste the private key it shows here. The desk signs its perp orders with it; it can place trades on this account until you revoke it there. Never paste your main wallet\'s seed or private key.',
    note: 'Paste the account\'s own 0x address (not the API wallet\'s — an agent\'s address reads as an empty account), then the API wallet\'s private key. Reads need no key at all; the key is only for placing orders.',
  },
  kraken: {
    name: 'Kraken',
    testnet: false,
    needsPassphrase: false,
    note: 'Create the key with "Query Funds" enabled — the desk reads balances with it.',
  },
};

export const EXCHANGE_ORDER = ['binance_us', 'binance', 'bybit', 'kucoin', 'kraken', 'hyperliquid'];