import { motion } from "motion/react";
import type { ReactNode } from "react";
import {
  ArrowRight,
  BadgeCheck,
  Bot,
  Clock,
  Coins,
  Cpu,
  EyeOff,
  Fingerprint,
  Gavel,
  Hand,
  KeyRound,
  Lock,
  Megaphone,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import { Link } from "react-router-dom";
import { Logo } from "../components/ui";

const DEMO_VIDEO = "https://youtu.be/ZFZqwsxOOQQ";
const REPO = "https://github.com/02Aditya2323/VeilAds-QOR";
const MARKET = "0x8b5a2cd38d17b9aeba284ae2b0c704ebfab37986";
const MARKET_URL = `https://explore.qore.network/address/${MARKET}?network=testnet`;

const ROWS = [
  ["Public chain", "Campaign escrow and total spend, viewer earnings totals, commitments", "Profiles, bids, targeting, who saw which ad"],
  ["Advertiser", "Aggregate views, spend, recall rate", "Any viewer's identity or profile, rivals' bids"],
  ["Envelope relay", "Ciphertext sizes and recipients", "Any plaintext at all"],
  ["Attention Oracle", "Which views were verified, answer correctness", "Profiles (never sent)"],
  ["Your phone", "Everything about you, bids sealed to you", "Anything about other viewers"],
];

const fade = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] as const },
};

function GitHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.2 1.77 1.2 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.08-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.82 1.19 3.08 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

function Kicker({ children }: { children: ReactNode }) {
  return <div className="text-sm font-semibold tracking-[0.18em] text-teal-300 uppercase">{children}</div>;
}

function Phone({ src, poster, className = "", children }: { src?: string; poster: string; className?: string; children?: ReactNode }) {
  return (
    <div className={`overflow-hidden rounded-[44px] border-[9px] border-[#141225] bg-black shadow-2xl shadow-black/60 ${className}`}>
      <div className="relative h-full w-full">
        {src ? (
          <video src={src} poster={poster} autoPlay muted loop playsInline className="h-full w-full object-cover" />
        ) : (
          <img src={poster} alt="" className="h-full w-full object-cover" />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/50" />
        {children}
      </div>
    </div>
  );
}

function FloatChip({ className, delay = 0, children }: { className: string; delay?: number; children: ReactNode }) {
  return (
    <motion.div
      className={`absolute z-20 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-[#0b1020]/90 px-4 py-3 text-sm text-white shadow-xl shadow-black/50 backdrop-blur ${className}`}
      initial={{ opacity: 0, y: 16, scale: 0.95 }}
      animate={{ opacity: 1, y: [0, -8, 0], scale: 1 }}
      transition={{ opacity: { delay: 0.5 + delay, duration: 0.5 }, scale: { delay: 0.5 + delay, duration: 0.5 }, y: { delay: 0.5 + delay, duration: 5 + delay, repeat: Infinity, ease: "easeInOut" } }}
    >
      {children}
    </motion.div>
  );
}

export function Landing() {
  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[#05060d] text-ink-200">
      {/* ambient background */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -left-48 -top-48 h-[720px] w-[720px] rounded-full bg-violet-600/20 blur-[140px]" />
        <div className="absolute right-[-200px] top-[120px] h-[640px] w-[640px] rounded-full bg-teal-500/15 blur-[140px]" />
        <div className="absolute left-1/3 top-[900px] h-[600px] w-[600px] rounded-full bg-blue-600/10 blur-[140px]" />
        <div
          className="absolute inset-x-0 top-0 h-[1100px] opacity-[0.35]"
          style={{
            backgroundImage: "linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)",
            backgroundSize: "72px 72px",
            maskImage: "radial-gradient(ellipse at 50% 30%, black 20%, transparent 70%)",
            WebkitMaskImage: "radial-gradient(ellipse at 50% 30%, black 20%, transparent 70%)",
          }}
        />
      </div>

      {/* nav */}
      <header className="sticky top-0 z-40 border-b border-white/5 bg-[#05060d]/70 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <Logo size={32} />
          <nav className="flex items-center gap-1 text-[15px]">
            <a href="#how" className="hidden rounded-xl px-3.5 py-2 text-ink-300 hover:text-white md:block">How it works</a>
            <a href="#quantum" className="hidden rounded-xl px-3.5 py-2 text-ink-300 hover:text-white md:block">Why quantum</a>
            <Link to="/studio" className="hidden rounded-xl px-3.5 py-2 text-ink-300 hover:text-white sm:block">For advertisers</Link>
            <a href={REPO} target="_blank" rel="noreferrer" className="rounded-xl p-2.5 text-ink-300 hover:text-white" title="GitHub">
              <GitHubIcon />
            </a>
            <Link to="/judge" className="ml-1 rounded-xl bg-white/[0.06] px-4 py-2 font-medium text-white ring-1 ring-white/10 hover:bg-white/10">
              Judge mode
            </Link>
          </nav>
        </div>
      </header>

      <main className="relative">
        {/* hero */}
        <section className="mx-auto grid max-w-7xl items-center gap-14 px-6 pb-20 pt-14 lg:grid-cols-[1.1fr_0.9fr] lg:pt-20">
          <div>
            <motion.a
              href={MARKET_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2.5 rounded-full border border-emerald-400/25 bg-emerald-400/[0.07] px-4 py-2 text-sm text-emerald-200 hover:bg-emerald-400/10"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
            >
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400" />
              </span>
              Live on QoreChain testnet · post-quantum by default
            </motion.a>
            <motion.h1
              className="mt-7 text-[52px] font-black leading-[0.98] tracking-[-0.035em] text-white sm:text-7xl xl:text-[88px]"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.05, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            >
              Get paid to watch ads.
              <span className="mt-2 block bg-gradient-to-r from-violet-400 via-indigo-300 to-teal-300 bg-clip-text pb-2 text-transparent">Stay a stranger.</span>
            </motion.h1>
            <motion.p
              className="mt-7 max-w-xl text-xl leading-relaxed text-ink-300"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15, duration: 0.6 }}
            >
              VeilAds pays you in QOR for every ad you really watch. Your interests stay on your phone, bids reach you sealed with post-quantum encryption, and the
              auction runs on your device. Nobody learns who you are, now or after Q-Day.
            </motion.p>
            <motion.div className="mt-10 flex flex-wrap items-center gap-4" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25, duration: 0.6 }}>
              <Link
                to="/app"
                className="group inline-flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-violet-500 via-indigo-500 to-cyan-400 px-8 py-[18px] text-lg font-bold text-white shadow-[0_18px_50px_-12px_rgba(99,102,241,0.7)] transition hover:brightness-110"
              >
                Start earning <ArrowRight size={21} className="transition group-hover:translate-x-1" />
              </Link>
              <Link to="/studio" className="inline-flex items-center gap-2.5 rounded-2xl bg-white/[0.05] px-7 py-[18px] text-lg font-semibold text-white ring-1 ring-white/12 transition hover:bg-white/10">
                <Megaphone size={20} /> I'm an advertiser
              </Link>
              <a href={DEMO_VIDEO} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 px-2 py-3 text-[17px] font-medium text-ink-300 hover:text-white">
                <PlayCircle size={22} className="text-teal-300" /> Watch the demo
              </a>
            </motion.div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-[15px] text-ink-400">
              {[
                [Wallet, "No wallet needed"],
                [Fingerprint, "No sign-up, no email"],
                [KeyRound, "Keys made in your browser"],
              ].map(([I, t]) => {
                const Icon = I as typeof Wallet;
                return (
                  <span key={t as string} className="inline-flex items-center gap-2">
                    <Icon size={16} className="text-teal-300" /> {t as string}
                  </span>
                );
              })}
            </div>
          </div>

          {/* phone stack */}
          <motion.div
            className="relative mx-auto h-[600px] w-full max-w-[520px]"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.15, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="absolute left-1/2 top-1/2 h-[420px] w-[420px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-gradient-to-br from-violet-600/40 via-indigo-500/25 to-teal-400/30 blur-[90px]" />
            <Phone poster="/creatives/skyline.jpg" className="absolute left-0 top-[70px] h-[440px] w-[220px] -rotate-[8deg] opacity-70" />
            <Phone poster="/creatives/forge.jpg" className="absolute right-0 top-[70px] h-[440px] w-[220px] rotate-[8deg] opacity-70" />
            <Phone src="/creatives/velocity.mp4" poster="/creatives/velocity.jpg" className="absolute left-1/2 top-0 z-10 h-[580px] w-[290px] -translate-x-1/2">
              <div className="absolute inset-x-0 top-0 flex items-center justify-between p-4">
                <span className="rounded-full bg-black/50 px-3 py-1.5 text-xs font-bold text-white backdrop-blur">+1.24 mQOR</span>
                <span className="rounded-full bg-gradient-to-r from-amber-300 to-emerald-300 px-2.5 py-1 text-xs font-black text-ink-950">1.20×</span>
              </div>
              <div className="absolute inset-x-3 bottom-3 rounded-2xl bg-black/60 p-3.5 text-[13px] text-white backdrop-blur-md">
                <div className="font-bold">How much does the Glide 2 weigh?</div>
                <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                  {["150 g", "190 g", "240 g", "300 g"].map((o, i) => (
                    <span key={o} className={`rounded-lg px-2 py-2 text-center ${i === 1 ? "bg-emerald-400/30 ring-1 ring-emerald-300" : "bg-white/10"}`}>
                      {o}
                    </span>
                  ))}
                </div>
              </div>
            </Phone>
            <FloatChip className="left-[-28px] top-[150px]" delay={0}>
              <Lock size={17} className="text-teal-300" />
              <div>
                <div className="font-semibold">Sealed bid opened</div>
                <div className="font-mono text-xs text-ink-400">ML-KEM-1024 · on your phone</div>
              </div>
            </FloatChip>
            <FloatChip className="right-[-24px] top-[330px]" delay={0.6}>
              <Coins size={17} className="text-amber-300" />
              <div>
                <div className="font-semibold text-emerald-300">+2.18 mQOR cashed out</div>
                <div className="font-mono text-xs text-ink-400">ML-DSA-87 signed claim</div>
              </div>
            </FloatChip>
            <FloatChip className="bottom-[34px] left-[-8px]" delay={1.2}>
              <EyeOff size={17} className="text-violet-300" />
              <div className="font-semibold">0 bytes of your profile sent</div>
            </FloatChip>
          </motion.div>
        </section>

        {/* numbers */}
        <section className="mx-auto max-w-7xl px-6">
          <motion.div {...fade} className="grid grid-cols-2 gap-px overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.07] lg:grid-cols-4">
            {[
              ["70%", "of every verified view goes to you"],
              ["~94 s", "from first tap to cash-out"],
              ["2", "transactions per viewer, ever (gas sponsored)"],
              ["1", "batch settles thousands of views"],
            ].map(([n, t]) => (
              <div key={t} className="bg-[#080a14] px-7 py-8">
                <div className="bg-gradient-to-r from-white to-ink-300 bg-clip-text text-4xl font-black tracking-tight text-transparent sm:text-5xl">{n}</div>
                <div className="mt-2 text-[15px] text-ink-400">{t}</div>
              </div>
            ))}
          </motion.div>
        </section>

        {/* problem */}
        <section id="quantum" className="mx-auto max-w-7xl scroll-mt-24 px-6 pt-32">
          <motion.div {...fade} className="max-w-3xl">
            <Kicker>The problem</Kicker>
            <h2 className="mt-4 text-4xl font-black leading-tight tracking-tight text-white sm:text-5xl">Your attention is sold every second. You never see a cent.</h2>
          </motion.div>
          <div className="mt-12 grid gap-5 lg:grid-cols-2">
            <motion.div {...fade} className="rounded-3xl border border-white/[0.07] bg-gradient-to-b from-white/[0.04] to-transparent p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-400/10 text-rose-300 ring-1 ring-rose-400/20">
                <Hand size={22} />
              </div>
              <h3 className="mt-6 text-2xl font-bold text-white">Profiles are harvested and auctioned</h3>
              <p className="mt-3 text-[17px] leading-relaxed text-ink-400">
                Every pause, like and skip feeds a profile of you. Ad networks auction access to it in milliseconds, billions of times a day. It leaks, gets resold,
                gets breached, and you are never paid for any of it.
              </p>
            </motion.div>
            <motion.div {...fade} className="rounded-3xl border border-white/[0.07] bg-gradient-to-b from-white/[0.04] to-transparent p-8">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/10 text-amber-300 ring-1 ring-amber-400/20">
                <Cpu size={22} />
              </div>
              <h3 className="mt-6 text-2xl font-bold text-white">Harvest now, decrypt later</h3>
              <p className="mt-3 text-[17px] leading-relaxed text-ink-400">
                Today's encryption falls to a large quantum computer. Attackers copy encrypted data now and wait. A profile of your health, money and habits is still
                worth stealing in ten years, so it has to be protected with post-quantum cryptography today.
              </p>
              <div className="mt-6 flex items-center gap-3 font-mono text-sm">
                <span className="rounded-lg bg-white/5 px-2.5 py-1 text-ink-300">2026 · copied</span>
                <span className="h-px flex-1 bg-gradient-to-r from-white/20 via-amber-300/50 to-rose-400/70" />
                <span className="rounded-lg bg-rose-400/10 px-2.5 py-1 text-rose-300">Q-Day · decrypted</span>
              </div>
            </motion.div>
          </div>
        </section>

        {/* how it works */}
        <section id="how" className="mx-auto max-w-7xl scroll-mt-24 px-6 pt-32">
          <motion.div {...fade} className="max-w-3xl">
            <Kicker>So we flipped the deal</Kicker>
            <h2 className="mt-4 text-4xl font-black leading-tight tracking-tight text-white sm:text-5xl">Ads come to you sealed. The auction happens on your phone.</h2>
          </motion.div>
          <div className="relative mt-14 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            <div className="pointer-events-none absolute left-[12%] right-[12%] top-[46px] hidden h-px bg-gradient-to-r from-violet-400/0 via-teal-300/40 to-violet-400/0 lg:block" />
            {[
              { icon: Sparkles, t: "Pick what you like", b: "Swipe a few topics. They go into an encrypted vault in your browser and never leave it." },
              { icon: Lock, t: "Bids arrive sealed", b: "Advertisers seal one bid for you with your ML-KEM-1024 key. Only your phone can open it." },
              { icon: Gavel, t: "Your phone runs the auction", b: "The best match plays. A quick question at the end proves you really watched." },
              { icon: BadgeCheck, t: "Get paid in QOR", b: "Views settle on chain in ML-DSA-87 signed batches. Cash out with one tap, gas covered." },
            ].map((s, i) => (
              <motion.div key={s.t} {...fade} transition={{ ...fade.transition, delay: i * 0.08 }} className="relative rounded-3xl border border-white/[0.07] bg-[#090b16]/90 p-7">
                <div className="flex items-center gap-3">
                  <div className="flex h-[52px] w-[52px] items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/25 to-teal-400/20 text-white ring-1 ring-white/10">
                    <s.icon size={22} />
                  </div>
                  <span className="font-mono text-sm text-ink-400">0{i + 1}</span>
                </div>
                <h3 className="mt-6 text-xl font-bold text-white">{s.t}</h3>
                <p className="mt-2.5 text-[16px] leading-relaxed text-ink-400">{s.b}</p>
              </motion.div>
            ))}
          </div>
        </section>

        {/* features */}
        <section className="mx-auto max-w-7xl px-6 pt-24">
          <div className="grid gap-5 md:grid-cols-2">
            {[
              { icon: EyeOff, t: "Your profile stays on your device", b: "Not encrypted-and-uploaded. Not hashed-and-shared. It simply never leaves. Open \"What Veil knows\" to see every request your phone made.", tone: "text-violet-300" },
              { icon: ShieldCheck, t: "Post-quantum end to end", b: "Bids, receipts and answers are sealed with QoreSeal (ML-KEM-1024 + X25519). Payouts are signed with ML-DSA-87 and checked on chain by pqcVerify.", tone: "text-teal-300" },
              { icon: Gavel, t: "Settlement that can't link you", b: "Each batch lists campaign totals and viewer totals in two separate lists. The chain never records who saw what.", tone: "text-blue-300" },
              { icon: Bot, t: "Bot farms lose money", b: "Attention questions, an earnings bond, caps, a holding period and a watchdog. Flagged farms are slashed on chain and advertisers refunded.", tone: "text-rose-300" },
            ].map((f, i) => (
              <motion.div key={f.t} {...fade} transition={{ ...fade.transition, delay: (i % 2) * 0.08 }} className="group rounded-3xl border border-white/[0.07] bg-gradient-to-br from-white/[0.035] to-transparent p-8 transition hover:border-white/15">
                <f.icon size={26} className={f.tone} />
                <h3 className="mt-5 text-2xl font-bold text-white">{f.t}</h3>
                <p className="mt-3 text-[17px] leading-relaxed text-ink-400">{f.b}</p>
              </motion.div>
            ))}
          </div>
        </section>

        {/* who learns what */}
        <section className="mx-auto max-w-7xl px-6 pt-32">
          <motion.div {...fade} className="flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-2xl">
              <Kicker>Privacy, spelled out</Kicker>
              <h2 className="mt-4 text-4xl font-black tracking-tight text-white sm:text-5xl">Who learns what</h2>
            </div>
            <p className="max-w-md text-[16px] text-ink-400">Every party sees only what it needs to do its job. You can check this live in the app under "Prove it".</p>
          </motion.div>
          <motion.div {...fade} className="mt-10 overflow-hidden rounded-3xl border border-white/[0.07] bg-[#080a14]/90">
            <table className="w-full text-left text-[15px]">
              <thead className="border-b border-white/[0.07] text-xs tracking-[0.14em] text-ink-400 uppercase">
                <tr>
                  <th className="px-7 py-5 font-semibold">Party</th>
                  <th className="px-7 py-5 font-semibold">Learns</th>
                  <th className="px-7 py-5 font-semibold">Never learns</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r, i) => (
                  <tr key={r[0]} className={i ? "border-t border-white/[0.05]" : ""}>
                    <td className="px-7 py-5 font-semibold whitespace-nowrap text-white">{r[0]}</td>
                    <td className="px-7 py-5 text-ink-300">{r[1]}</td>
                    <td className="px-7 py-5 text-emerald-300">{r[2]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </motion.div>
        </section>

        {/* qorechain */}
        <section className="mx-auto max-w-7xl px-6 pt-32">
          <motion.div {...fade} className="relative overflow-hidden rounded-[36px] border border-teal-300/15 bg-gradient-to-br from-teal-500/[0.08] via-[#080b16] to-violet-600/[0.08] p-8 sm:p-12">
            <div className="grid gap-10 lg:grid-cols-[1fr_1.1fr]">
              <div>
                <Kicker>Built on QoreChain</Kicker>
                <h2 className="mt-4 text-4xl font-black leading-tight tracking-tight text-white">Post-quantum isn't bolted on. It's in the chain.</h2>
                <p className="mt-5 text-[17px] leading-relaxed text-ink-400">
                  QoreChain registers post-quantum keys for every account and verifies ML-DSA-87 signatures inside contracts. That makes a private, payable ad network
                  possible without trusting anyone with your data.
                </p>
                <a href={MARKET_URL} target="_blank" rel="noreferrer" className="mt-7 inline-flex items-center gap-2 rounded-xl bg-white/[0.06] px-4 py-3 font-mono text-sm text-teal-200 ring-1 ring-white/10 hover:bg-white/10">
                  VeilAdsMarket 0x8b5a…b37986 <ArrowRight size={15} />
                </a>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ["QoreSeal", "ML-KEM-1024 + X25519 sealed bids and receipts"],
                  ["PQC key registry", "ML-DSA-87 + ML-KEM-1024 keys on chain"],
                  ["pqcVerify · 0x…0a01", "checks every batch and payout signature"],
                  ["pqcKeyStatus · 0x…0a02", "only proven keys can earn"],
                  ["MsgCrossVMCall", "services call the contract, no EVM key"],
                  ["Fee grants", "new viewers start with 0 QOR"],
                ].map(([a, b]) => (
                  <div key={a} className="rounded-2xl border border-white/[0.07] bg-black/30 p-5">
                    <div className="font-semibold text-white">{a}</div>
                    <div className="mt-1 text-sm text-ink-400">{b}</div>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-7xl px-6 py-32">
          <motion.div {...fade} className="text-center">
            <h2 className="mx-auto max-w-3xl text-5xl font-black leading-[1.05] tracking-tight text-white sm:text-6xl">
              Your attention is worth something.
              <span className="block bg-gradient-to-r from-violet-400 via-indigo-300 to-teal-300 bg-clip-text text-transparent">Start collecting.</span>
            </h2>
            <div className="mt-10 flex flex-wrap justify-center gap-4">
              <Link to="/app" className="group inline-flex items-center gap-2.5 rounded-2xl bg-gradient-to-r from-violet-500 via-indigo-500 to-cyan-400 px-8 py-[18px] text-lg font-bold text-white shadow-[0_18px_50px_-12px_rgba(99,102,241,0.7)] hover:brightness-110">
                Start earning <ArrowRight size={21} className="transition group-hover:translate-x-1" />
              </Link>
              <Link to="/studio" className="inline-flex items-center gap-2.5 rounded-2xl bg-white/[0.05] px-7 py-[18px] text-lg font-semibold text-white ring-1 ring-white/12 hover:bg-white/10">
                <Megaphone size={20} /> Launch a campaign
              </Link>
            </div>
            <p className="mt-6 inline-flex items-center gap-2 text-[15px] text-ink-400">
              <Clock size={15} /> Under two minutes from first tap to your first payout.
            </p>
          </motion.div>
        </section>
      </main>

      <footer className="relative border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-6 py-10 text-sm text-ink-400">
          <div className="flex items-center gap-4">
            <Logo size={24} />
            <span>Post-quantum ads on QoreChain · MIT</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <a href={DEMO_VIDEO} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-white"><PlayCircle size={15} /> Demo video</a>
            <a href={REPO} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-white"><GitHubIcon size={15} /> Source</a>
            <a href={MARKET_URL} target="_blank" rel="noreferrer" className="hover:text-white">Contract</a>
            <Link to="/judge" className="hover:text-white">Judge mode</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
