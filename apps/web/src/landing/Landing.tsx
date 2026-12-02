import { motion } from "motion/react";
import { ArrowRight, Bot, Coins, EyeOff, Gavel, KeyRound, Megaphone, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "../components/ui";

const ROWS = [
  ["Public chain", "Campaign escrow and total spend; viewer earnings totals; commitments", "Profiles, bids, targeting, which viewer saw which ad"],
  ["Advertiser", "Aggregate views, spend, recall %", "Any viewer's identity or profile; competitors' bids"],
  ["Envelope relay", "Ciphertext sizes and recipients", "Any plaintext"],
  ["Attention Oracle", "Which viewer verified which views; answer correctness", "Profiles (never sent)"],
  ["Viewer's device", "Everything about itself; bids sealed to it", "Other viewers' anything"],
];

export function Landing() {
  return (
    <div className="min-h-dvh overflow-x-hidden bg-ink-950">
      <div className="pointer-events-none absolute -left-40 -top-40 h-[520px] w-[520px] rounded-full bg-violet-700/25 blur-3xl" />
      <div className="pointer-events-none absolute -right-40 top-40 h-[420px] w-[420px] rounded-full bg-cyan-500/15 blur-3xl" />
      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-6 py-6">
        <Logo size={30} />
        <nav className="flex items-center gap-2 text-sm">
          <Link to="/studio" className="rounded-xl px-3 py-2 text-ink-300 hover:text-white">
            Campaign Studio
          </Link>
          <Link to="/judge" className="rounded-xl bg-white/5 px-3 py-2 text-white ring-1 ring-white/10 hover:bg-white/10">
            Judge mode
          </Link>
        </nav>
      </header>
      <main className="relative mx-auto max-w-6xl px-6">
        <section className="grid items-center gap-10 py-10 md:grid-cols-[1.15fr_0.85fr] md:py-16">
          <div>
            <span className="chip bg-white/5 text-ink-300 ring-1 ring-white/10">Build Before Q-Day · Encrypted Apps · QoreChain testnet</span>
            <motion.h1 className="mt-5 text-5xl font-black leading-[1.02] tracking-tight text-white md:text-7xl" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}>
              The ad network that pays you,
              <span className="text-veil"> and never learns who you are.</span>
            </motion.h1>
            <p className="mt-6 max-w-xl text-lg text-ink-300">
              Ad companies harvest your profile today. On any other chain it could be decrypted after Q-Day. VeilAds never puts it on the network at all, and pays you instead.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/app" className="btn-primary px-6 py-4 text-lg">
                Start watching <ArrowRight size={20} />
              </Link>
              <Link to="/studio" className="btn-ghost px-6 py-4 text-lg">
                <Megaphone size={20} /> I'm an advertiser
              </Link>
            </div>
            <p className="mt-4 text-sm text-ink-400">No wallet. No sign-up. Your keys are made in your browser.</p>
          </div>
          <motion.div className="relative mx-auto" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.1 }}>
            <div className="relative h-[520px] w-[280px] overflow-hidden rounded-[40px] border-[8px] border-[#16131f] shadow-2xl shadow-violet-900/40">
              <video src="/creatives/stride.mp4" poster="/creatives/stride.jpg" autoPlay muted loop playsInline className="h-full w-full object-cover" />
              <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
                <span className="glass rounded-full px-3 py-1 text-xs font-bold text-white">+1.24 mQOR</span>
                <span className="rounded-full bg-earn px-2.5 py-1 text-xs font-black text-ink-950">1.20×</span>
              </div>
              <div className="absolute inset-x-3 bottom-3 rounded-2xl bg-black/55 p-3 text-xs text-white backdrop-blur">
                <div className="font-bold">What colour were the shoes?</div>
                <div className="mt-2 grid grid-cols-2 gap-1.5">
                  {["Orange", "Blue", "Green", "Black"].map((o) => (
                    <span key={o} className={`rounded-lg px-2 py-1.5 text-center ${o === "Orange" ? "bg-emerald-400/30 ring-1 ring-emerald-300" : "bg-white/10"}`}>
                      {o}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        </section>

        <section className="grid gap-4 pb-16 md:grid-cols-4">
          {[
            { icon: EyeOff, t: "Profile stays on device", b: "Your interests live in an encrypted vault in your browser. The auction runs there too." },
            { icon: KeyRound, t: "Post-quantum sealed bids", b: "Advertisers seal bids to your registered ML-KEM-1024 key (QoreSeal). Only you can open them." },
            { icon: Gavel, t: "Unlinkable settlement", b: "ML-DSA-87 signed netting batches: campaign totals and viewer totals, never who saw what." },
            { icon: Bot, t: "Bots don't pay", b: "Attention moments, an earnings bond, caps, a holding period and a watchdog make farms unprofitable." },
          ].map((f) => (
            <div key={f.t} className="card p-5">
              <f.icon className="text-veil-300" />
              <div className="mt-3 font-bold text-white">{f.t}</div>
              <div className="mt-1 text-sm text-ink-400">{f.b}</div>
            </div>
          ))}
        </section>

        <section className="pb-20">
          <h2 className="text-3xl font-black text-white">Who learns what</h2>
          <div className="card mt-5 overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-white/[0.03] text-ink-400">
                <tr>
                  <th className="p-4">Party</th>
                  <th className="p-4">Learns</th>
                  <th className="p-4">Never learns</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r) => (
                  <tr key={r[0]} className="border-t border-white/5">
                    <td className="p-4 font-semibold text-white">{r[0]}</td>
                    <td className="p-4 text-ink-300">{r[1]}</td>
                    <td className="p-4 text-emerald-300">{r[2]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-3 text-sm text-ink-400">
            <ShieldCheck size={16} className="text-emerald-300" /> ML-KEM-1024 · ML-DSA-87 · pqcVerify on QoreChain
            <Coins size={16} className="ml-4 text-amber-300" /> Paid in native QOR
          </div>
        </section>
      </main>
    </div>
  );
}
