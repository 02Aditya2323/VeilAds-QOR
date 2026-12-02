import { AnimatePresence, motion, useMotionValue, useTransform, type PanInfo } from "motion/react";
import { Check, Heart, KeyRound, Lock, ShieldCheck, X } from "lucide-react";
import { useState } from "react";
import { TOPICS } from "@veilads/core";
import { Spinner, TxLink } from "../components/ui";
import { finishOnboarding, register, setTopic, viewer } from "../lib/viewer";

const DECK = ["gaming", "fitness", "travel", "food", "fashion", "tech", "music", "coffee", "outdoors", "finance", "pets", "movies"];

export function Onboarding() {
  const [i, setI] = useState(0);
  const [likes, setLikes] = useState<string[]>([]);
  const done = i >= DECK.length;
  const choose = (yes: boolean) => {
    const id = DECK[i];
    setTopic(id, yes ? 0.75 : 0.03);
    if (yes) setLikes((l) => [...l, id]);
    setI((x) => x + 1);
  };
  if (done) return <VaultReady likes={likes} />;
  return (
    <div className="relative flex h-full flex-col bg-ink-950 px-5 pb-6 pt-12">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-ink-400">
            {i + 1} of {DECK.length}
          </div>
          <h2 className="text-2xl font-black text-white">What are you into?</h2>
        </div>
        <button className="text-sm text-ink-400 underline-offset-4 hover:underline" onClick={() => setI(DECK.length)}>
          Skip
        </button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
        <motion.div className="h-full bg-veil" animate={{ width: `${(i / DECK.length) * 100}%` }} />
      </div>
      <p className="mt-3 text-sm text-ink-400">Swipe right for yes, left for no. This stays on your phone.</p>
      <div className="relative mt-6 flex-1">
        <AnimatePresence>
          {DECK.slice(i, i + 3)
            .reverse()
            .map((id, k, arr) => (
              <SwipeCard key={id} id={id} top={k === arr.length - 1} depth={arr.length - 1 - k} onChoose={choose} />
            ))}
        </AnimatePresence>
      </div>
      <div className="mt-6 flex items-center justify-center gap-8">
        <motion.button whileTap={{ scale: 0.85 }} className="grid h-16 w-16 place-items-center rounded-full border border-white/10 bg-ink-800 text-rose-400" onClick={() => choose(false)} aria-label="No">
          <X size={30} />
        </motion.button>
        <motion.button whileTap={{ scale: 0.85 }} className="grid h-16 w-16 place-items-center rounded-full bg-veil text-white shadow-lg shadow-violet-900/50" onClick={() => choose(true)} aria-label="Yes">
          <Heart size={28} fill="currentColor" />
        </motion.button>
      </div>
      <RegistrationPill />
    </div>
  );
}

function SwipeCard({ id, top, depth, onChoose }: { id: string; top: boolean; depth: number; onChoose: (yes: boolean) => void }) {
  const t = TOPICS.find((x) => x.id === id)!;
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-14, 14]);
  const yes = useTransform(x, [20, 120], [0, 1]);
  const no = useTransform(x, [-120, -20], [1, 0]);
  const onEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.x > 110) onChoose(true);
    else if (info.offset.x < -110) onChoose(false);
  };
  return (
    <motion.div
      className="absolute inset-0 overflow-hidden rounded-[32px] shadow-2xl"
      style={{ x, rotate, background: `linear-gradient(160deg, ${t.hue[0]}, ${t.hue[1]})`, zIndex: 10 - depth }}
      initial={{ scale: 0.92 - depth * 0.04, y: depth * 14, opacity: 0 }}
      animate={{ scale: 1 - depth * 0.05, y: depth * 16, opacity: 1 }}
      exit={{ x: x.get() >= 0 ? 420 : -420, opacity: 0, transition: { duration: 0.28 } }}
      drag={top ? "x" : false}
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={0.9}
      onDragEnd={onEnd}
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.35),transparent_55%)]" />
      <div className="relative flex h-full flex-col justify-end p-7">
        <motion.div className="text-[7rem] leading-none drop-shadow-xl" animate={top ? { y: [0, -6, 0] } : {}} transition={{ repeat: Infinity, duration: 3 }}>
          {t.emoji}
        </motion.div>
        <div className="mt-4 text-4xl font-black text-white">{t.label}</div>
        <div className="mt-1 text-lg text-white/80">{t.blurb}</div>
      </div>
      <motion.div style={{ opacity: yes }} className="absolute left-6 top-6 rounded-2xl border-4 border-emerald-300 px-4 py-1 text-2xl font-black text-emerald-200">
        YES
      </motion.div>
      <motion.div style={{ opacity: no }} className="absolute right-6 top-6 rounded-2xl border-4 border-rose-300 px-4 py-1 text-2xl font-black text-rose-200">
        NOPE
      </motion.div>
    </motion.div>
  );
}

function RegistrationPill() {
  const reg = viewer.use((s) => s.reg);
  const label =
    reg.step === "done"
      ? "Vault keys registered"
      : reg.step === "error"
        ? `Setup paused: ${reg.error ?? "network error"}`
        : reg.step === "grant"
          ? "Getting your free pass…"
          : reg.step === "pq"
            ? "Registering your post-quantum signing key…"
            : reg.step === "kem" || reg.step === "card"
              ? "Publishing your encryption key…"
              : "Making your keys…";
  return (
    <div className="mt-5 flex items-center justify-center gap-2 text-xs text-ink-400">
      {reg.step === "done" ? <Check size={14} className="text-emerald-400" /> : reg.step === "error" ? <X size={14} className="text-rose-400" /> : <Spinner className="h-3.5 w-3.5" />}
      <span>{label}</span>
      {reg.step === "error" && (
        <button className="text-violet-300 underline" onClick={() => void register()}>
          retry
        </button>
      )}
    </div>
  );
}

function VaultReady({ likes }: { likes: string[] }) {
  const reg = viewer.use((s) => s.reg);
  const bids = viewer.use((s) => Object.keys(s.bids).length);
  const ready = reg.step === "done";
  const steps = [
    { label: "Keys made on this device", done: true, icon: KeyRound },
    { label: "Interests locked in your vault", done: true, icon: Lock },
    { label: "Post-quantum keys registered", done: ready, icon: ShieldCheck, tx: reg.kemTx ?? reg.pqTx },
  ];
  return (
    <div className="relative flex h-full flex-col items-center overflow-hidden bg-ink-950 px-7 pb-8 pt-16 text-center">
      <div className="pointer-events-none absolute left-1/2 top-24 h-72 w-72 -translate-x-1/2 rounded-full bg-violet-600/30 blur-3xl" />
      <div className="relative grid h-40 w-40 place-items-center">
        <span className="absolute inset-0 rounded-full border-2 border-violet-400/50 animate-pulse-ring" />
        <span className="absolute inset-3 rounded-full border border-cyan-300/40 animate-pulse-ring [animation-delay:0.6s]" />
        <motion.div
          className="grid h-28 w-28 place-items-center rounded-[34px] bg-veil shadow-2xl shadow-violet-700/50"
          initial={{ scale: 0.4, rotate: -20 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: "spring", damping: 12 }}
        >
          <Lock size={54} className="text-white" />
        </motion.div>
      </div>
      <motion.h2 className="relative mt-8 text-3xl font-black text-white" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }}>
        Your private vault is ready
      </motion.h2>
      <p className="relative mt-2 text-ink-300">
        {likes.length ? (
          <>
            {likes.length} interests saved {likes.slice(0, 5).map((l) => TOPICS.find((t) => t.id === l)!.emoji).join(" ")}, visible only to you.
          </>
        ) : (
          "We'll learn what you like as you watch, right here on your phone."
        )}
      </p>
      <div className="relative mt-8 w-full space-y-3 text-left">
        {steps.map((s, k) => (
          <motion.div key={s.label} className="glass flex items-center gap-3 rounded-2xl px-4 py-3" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 + k * 0.1 }}>
            <div className={`grid h-9 w-9 place-items-center rounded-xl ${s.done ? "bg-emerald-400/15 text-emerald-300" : "bg-white/5 text-ink-400"}`}>
              {s.done ? <Check size={18} /> : <Spinner className="h-4 w-4" />}
            </div>
            <div className="flex-1">
              <div className="text-sm font-semibold text-white">{s.label}</div>
              {s.tx && <TxLink hash={s.tx} label="view on chain" />}
            </div>
          </motion.div>
        ))}
      </div>
      <div className="relative mt-auto w-full">
        <button className="btn-primary w-full py-4 text-lg" disabled={!ready} onClick={finishOnboarding}>
          {ready ? (bids ? `Start watching · ${bids} sealed offers waiting` : "Start watching") : "Finishing up…"}
        </button>
        {reg.step === "error" && (
          <p className="mt-3 text-sm text-rose-300">
            {reg.error}{" "}
            <button className="underline" onClick={() => void register()}>
              Try again
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
