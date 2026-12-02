// Network constants for QoreChain testnet `qorechain-diana`.
// Every value can be overridden by the caller (services read them from .env,
// the browser from Vite env vars), so nothing here is a secret.

export const NETWORK = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  explorerTx: "https://explore.qore.network/tx/",
  denom: "uqor",
  /** Network fee floor: 0.1 uqor per unit of gas. */
  gasPriceUqor: 0.1,
} as const;

/** QoreChain precompiles (lowercase: solc rejects mixed case). */
export const PRECOMPILES = {
  crossVmBridge: "0x0000000000000000000000000000000000000901",
  pqcVerify: "0x0000000000000000000000000000000000000a01",
  pqcKeyStatus: "0x0000000000000000000000000000000000000a02",
} as const;

/**
 * QoreSeal purpose strings. The purpose is bound into the key derivation of
 * every envelope, so an envelope made for one context never opens in another.
 */
export const PURPOSE = {
  /** Standing bid, advertiser agent -> viewer. */
  bid: "veilads-bid-v1",
  /** View receipt + attention answers, viewer -> Attention Oracle. */
  receipt: "veilads-receipt-v1",
  /** Campaign answer key, advertiser -> Attention Oracle. */
  answerKey: "veilads-answerkey-v1",
  /** Private campaign config (targeting, max price), advertiser -> its bidder agent. */
  campaignConfig: "veilads-campaign-v1",
} as const;

/** The governance-approved Native receipt book used by the (stretch) cross-VM receipt. */
export const QDAY_RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";

/** 1 QOR = 10^18 wei on the EVM side; 10^6 uqor on the native side. */
export const WEI_PER_QOR = 10n ** 18n;
export const WEI_PER_MQOR = 10n ** 15n;
export const WEI_PER_UQOR = 10n ** 12n;
export const UQOR_PER_QOR = 1_000_000n;
