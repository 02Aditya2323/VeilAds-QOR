// The optional "how this works" layer: crypto words live here, not in the main UI.
const STEPS = [
  {
    n: "1",
    title: "Three keys, made on your phone",
    body: "One secret phrase gives a classical key (secp256k1), a post-quantum signing key (ML-DSA-87, FIPS 204) and a post-quantum encryption key (ML-KEM-1024 + X25519, FIPS 203). The public halves are registered on QoreChain; a recipient card binds them together.",
  },
  {
    n: "2",
    title: "Advertisers seal offers to you",
    body: "Each advertiser's agent checks your recipient card against the chain, then seals a bid (price, targeting, the ad, its questions, never the answers) to your encryption key with QoreSeal. A fingerprint of every round of bids is committed on chain.",
  },
  {
    n: "3",
    title: "The auction runs on your device",
    body: "Your phone opens the envelopes and scores each bid: price × how well it matches your interests. The winner pays a second price. Your interests are never sent anywhere.",
  },
  {
    n: "4",
    title: "Attention, verified off-device",
    body: "After an ad, your phone signs a receipt (ML-DSA-87) with quality signals and your answers and seals it to the Attention Oracle. Only the Oracle holds the answer keys, which advertisers sealed to it and fingerprinted on chain.",
  },
  {
    n: "5",
    title: "Settled without linking you to ads",
    body: "Each epoch the Oracle posts one netting batch: totals per campaign and totals per viewer, in two unlinked lists, signed with ML-DSA-87 and checked on chain by pqcVerify. The contract enforces escrow, caps and conservation.",
  },
  {
    n: "6",
    title: "Cash out with a post-quantum signature",
    body: "Your cash-out is authorised by your ML-DSA-87 key, verified on chain. Even someone who stole your classical key couldn't take your earnings. A relayer pays the gas.",
  },
];

export function HowItWorks() {
  return (
    <div className="space-y-4">
      {STEPS.map((s) => (
        <div key={s.n} className="flex gap-4">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-veil text-sm font-black text-white">{s.n}</div>
          <div>
            <div className="font-bold text-white">{s.title}</div>
            <div className="mt-0.5 text-sm leading-relaxed text-ink-300">{s.body}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
