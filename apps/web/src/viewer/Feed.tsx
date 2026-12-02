import { AnimatePresence, motion } from "motion/react";
import { Check, Flame, Heart, Info, Mail, ThumbsDown, Volume2, VolumeX, X, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatMqor, mqorFloat, REL_SCALE, topTopics, TOPICS } from "@veilads/core";
import { Sheet, Spinner, Toast } from "../components/ui";
import { QualityTracker } from "../lib/quality";
import {
  dismiss,
  makeRecallCard,
  nudgeProfile,
  pickAd,
  refreshBids,
  submitRecall,
  submitView,
  viewer,
  type OracleResult,
  type RecallCard,
  type Slot,
} from "../lib/viewer";

type Item = { key: string; kind: "ad"; slot: Slot } | { key: string; kind: "recall" } | { key: string; kind: "empty" };

let audioOn = false;

export function Feed({ onOpenWallet }: { onOpenWallet: () => void }) {
  const bidCount = viewer.use((s) => Object.keys(s.bids).length);
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState(!audioOn);
  const box = useRef<HTMLDivElement>(null);
  const sinceRecall = useRef(0);
  const recallEvery = useRef(3 + Math.floor(Math.random() * 2));

  const fill = useCallback((upTo: number) => {
    setItems((prev) => {
      const out = [...prev];
      // A trailing "empty" card is retried when new offers arrive.
      if (out.length && out[out.length - 1].kind === "empty") out.pop();
      while (out.length < upTo + 3) {
        const views = viewer.get().history.filter((h) => h.kind === "view").length + out.filter((x) => x.kind === "ad").length;
        if (sinceRecall.current >= recallEvery.current && views >= 2) {
          out.push({ key: `r${Date.now()}${out.length}`, kind: "recall" });
          sinceRecall.current = 0;
          recallEvery.current = 3 + Math.floor(Math.random() * 3);
          continue;
        }
        const ads = out.filter((x): x is Extract<Item, { kind: "ad" }> => x.kind === "ad");
        // Most recent first: the picker relaxes from the oldest when it runs short.
        const recent = ads.slice(-3).reverse().map((x) => x.slot.bid.campaignId);
        const queued: Record<number, number> = {};
        out.forEach((x, k) => {
          if (k >= upTo && x.kind === "ad") queued[x.slot.bid.campaignId] = (queued[x.slot.bid.campaignId] ?? 0) + 1;
        });
        const slot = pickAd(recent, queued);
        if (!slot) {
          out.push({ key: `e${Date.now()}`, kind: "empty" });
          break;
        }
        out.push({ key: slot.key, kind: "ad", slot });
        sinceRecall.current++;
      }
      return out;
    });
  }, []);

  useEffect(() => {
    if (bidCount) fill(active);
  }, [bidCount, active, fill]);

  useEffect(() => {
    const t = setInterval(() => void refreshBids(), 5000);
    return () => clearInterval(t);
  }, []);

  // Which reel is on screen.
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (es) => {
        for (const e of es) if (e.isIntersecting && e.intersectionRatio > 0.6) setActive(Number((e.target as HTMLElement).dataset.index));
      },
      { root, threshold: [0.6] },
    );
    root.querySelectorAll("[data-index]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items.length]);

  const next = useCallback((from: number) => {
    const el = box.current?.querySelector(`[data-index="${from + 1}"]`);
    el?.scrollIntoView({ behavior: "smooth" });
  }, []);

  if (!bidCount) return <Waiting />;

  return (
    <div className="relative h-full bg-black">
      <TopBar onWallet={onOpenWallet} />
      <div ref={box} className="reels">
        {items.map((it, i) => (
          <div key={it.key} data-index={i} className="reel">
            {it.kind === "ad" && Math.abs(i - active) <= 1 ? (
              <ReelAd
                slot={it.slot}
                active={i === active}
                muted={muted}
                onToggleMute={() => {
                  audioOn = !audioOn;
                  setMuted(!audioOn);
                }}
                onDone={() => next(i)}
                onToast={setToast}
              />
            ) : it.kind === "ad" ? (
              <Poster slot={it.slot} />
            ) : it.kind === "recall" ? (
              <RecallReel active={i === active} onDone={() => next(i)} />
            ) : (
              <CaughtUp onRetry={() => fill(active)} />
            )}
          </div>
        ))}
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </div>
  );
}

// ------------------------------------------------------------- top bar

function TopBar({ onWallet }: { onWallet: () => void }) {
  const earned = viewer.use((s) => s.sessionEarned);
  const att = viewer.use((s) => s.attention);
  const [pop, setPop] = useState<{ id: number; amount: bigint } | null>(null);
  const prev = useRef(earned);
  const [info, setInfo] = useState(false);
  useEffect(() => {
    if (earned > prev.current) setPop({ id: Date.now(), amount: earned - prev.current });
    prev.current = earned;
  }, [earned]);
  const mult = att.multiplierBps / 10_000;
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-start justify-between bg-gradient-to-b from-black/60 to-transparent px-4 pb-8 pt-4">
      <button className="glass pointer-events-auto relative flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4" onClick={onWallet}>
        <span className="grid h-8 w-8 place-items-center rounded-full bg-earn text-sm font-black text-ink-950">Q</span>
        <span className="text-left leading-tight">
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-400">earned</span>
          <span className="block text-sm font-bold tabular-nums text-white">{formatMqor(earned, 2)} mQOR</span>
        </span>
        <AnimatePresence>
          {pop && (
            <motion.span
              key={pop.id}
              className="absolute -bottom-7 left-10 text-sm font-black text-earn"
              initial={{ y: 0, opacity: 0, scale: 0.8 }}
              animate={{ y: 8, opacity: 1, scale: 1.1 }}
              exit={{ y: 18, opacity: 0 }}
              transition={{ duration: 0.5 }}
              onAnimationComplete={() => setTimeout(() => setPop(null), 900)}
            >
              +{formatMqor(pop.amount, 2)} mQOR
            </motion.span>
          )}
        </AnimatePresence>
      </button>
      <div className="pointer-events-auto flex items-center gap-2">
        <motion.div key={att.streak} initial={{ scale: 1.4 }} animate={{ scale: 1 }} className="glass flex items-center gap-1 rounded-full px-3 py-2 text-sm font-bold text-white">
          <Flame size={16} className={att.streak ? "text-orange-400" : "text-ink-400"} fill={att.streak ? "currentColor" : "none"} />
          {att.streak}
        </motion.div>
        <motion.button
          key={att.multiplierBps}
          initial={{ scale: 1.3 }}
          animate={{ scale: 1 }}
          onClick={() => setInfo(true)}
          className={`flex items-center gap-1 rounded-full px-3 py-2 text-sm font-black ${mult >= 1 ? "bg-earn text-ink-950" : "glass text-rose-200"}`}
        >
          <Zap size={14} fill="currentColor" />
          {mult.toFixed(2)}×
        </motion.button>
      </div>
      <div className="pointer-events-auto">
        <Sheet open={info} onClose={() => setInfo(false)} title="Your attention multiplier">
          <p className="text-ink-300">
            Answer the quick questions and recall cards to show you're really watching. Your multiplier goes from <b className="text-white">0.5×</b> to{" "}
            <b className="text-white">1.4×</b> and scales what every verified view pays you.
          </p>
          <div className="mt-5 grid grid-cols-3 gap-3 text-center">
            <div className="card p-3">
              <div className="text-2xl font-black text-white">{att.streak}</div>
              <div className="text-xs text-ink-400">streak</div>
            </div>
            <div className="card p-3">
              <div className="text-2xl font-black text-white">{Math.round(att.accuracy * 100)}%</div>
              <div className="text-xs text-ink-400">attention score</div>
            </div>
            <div className="card p-3">
              <div className="text-2xl font-black text-white">{att.bestStreak}</div>
              <div className="text-xs text-ink-400">best streak</div>
            </div>
          </div>
          <p className="mt-5 text-sm text-ink-400">One miss never hurts much: it's a running average, not a gotcha. Answers faster than a human can read are ignored.</p>
        </Sheet>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ ad

type Phase = "playing" | "question" | "sending" | "result";

function ReelAd({
  slot,
  active,
  muted,
  onToggleMute,
  onDone,
  onToast,
}: {
  slot: Slot;
  active: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onDone: () => void;
  onToast: (m: string) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const tracker = useRef<QualityTracker | null>(null);
  const started = useRef(0);
  const submitted = useRef(false);
  const [phase, setPhase] = useState<Phase>("playing");
  const [progress, setProgress] = useState(0);
  const [qShownAt, setQShownAt] = useState(0);
  const [result, setResult] = useState<{ res?: OracleResult; choice?: number; error?: string } | null>(null);
  const [why, setWhy] = useState(false);
  const [liked, setLiked] = useState(false);
  const c = slot.bid.core.creative;

  const submit = useCallback(
    async (answer?: { choice: number; rtMs: number }, silent = false) => {
      if (submitted.current || !tracker.current) return;
      submitted.current = true;
      const q = tracker.current.snapshot();
      if (!silent) setPhase("sending");
      try {
        const res = await submitView(slot, q, started.current, answer);
        if (res.verified && q.completed) nudgeProfile(slot.bid.core.targeting, 0.05);
        if (!silent) {
          setResult({ res, choice: answer?.choice });
          setPhase("result");
          setTimeout(onDone, answer ? 1500 : 1100);
        }
      } catch (e) {
        if (!silent) {
          setResult({ error: (e as Error).message });
          setPhase("result");
          onToast("Couldn't reach the Oracle. This view wasn't counted.");
          setTimeout(onDone, 1400);
        }
      }
    },
    [slot, onDone, onToast],
  );

  useEffect(() => {
    const v = video.current;
    if (!v || !wrap.current) return;
    if (active) {
      if (!started.current) {
        started.current = Date.now();
        tracker.current = new QualityTracker(v, wrap.current);
      }
      if (phase === "playing") {
        v.currentTime = v.currentTime || 0;
        void v.play().catch(() => undefined);
      }
    } else {
      v.pause();
      // Swiped away: a finished ad still counts (no answer); an early skip only teaches the profile.
      if (tracker.current && !submitted.current) {
        const q = tracker.current.snapshot();
        if (q.completed) void submit(undefined, true);
        else if (q.watchedMs < q.durationMs * 0.3) nudgeProfile(slot.bid.core.targeting, -0.03);
      }
    }
  }, [active, phase, submit, slot]);

  useEffect(
    () => () => {
      // Unmount (also StrictMode's simulated one): stop and allow a fresh tracker on remount.
      tracker.current?.stop();
      tracker.current = null;
      if (!submitted.current) started.current = 0;
    },
    [],
  );

  const onTime = () => {
    const v = video.current!;
    if (!v.duration) return;
    setProgress(v.currentTime / v.duration);
  };
  const onEnded = () => {
    if (submitted.current) return;
    if (slot.question) {
      setPhase("question");
      setQShownAt(performance.now());
    } else void submit();
  };

  const verified = result?.res?.verified;
  const correct = result?.res?.results?.[0]?.correct;
  const credit = BigInt(result?.res?.credit ?? "0");
  const relPct = Number((slot.relW * 100n) / REL_SCALE);

  return (
    <div ref={wrap} className="absolute inset-0 overflow-hidden bg-black">
      <video
        ref={video}
        src={c.video}
        poster={c.poster}
        className={`h-full w-full object-cover transition duration-500 ${phase !== "playing" ? "scale-105 blur-md brightness-50" : ""}`}
        playsInline
        muted={muted}
        preload="auto"
        onTimeUpdate={onTime}
        onEnded={onEnded}
        onClick={() => {
          const v = video.current!;
          if (v.paused) void v.play();
          else v.pause();
        }}
      />
      {/* progress */}
      <div className="absolute inset-x-3 top-[74px] z-20 h-[3px] overflow-hidden rounded-full bg-white/20">
        <div className="h-full bg-white" style={{ width: `${progress * 100}%`, transition: "width 0.25s linear" }} />
      </div>
      {/* caption */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-80 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
      <div className="absolute bottom-[84px] left-4 right-20 z-20">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-full text-sm font-black text-white ring-2 ring-white/70" style={{ background: c.color }}>
            {c.brand[0]}
          </span>
          <span className="font-bold text-white">{c.brand}</span>
          <span className="chip bg-white/15 text-[10px] text-white/90">Sponsored · sealed offer</span>
        </div>
        <p className="mt-2 text-[15px] leading-snug text-white/95">{c.title}</p>
        <a
          href={c.url || "#"}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => !c.url && e.preventDefault()}
          className="mt-3 inline-flex items-center gap-1 rounded-xl px-4 py-2 text-sm font-bold text-white"
          style={{ background: c.color }}
        >
          {c.cta}
        </a>
      </div>
      {/* rail */}
      <div className="absolute bottom-[104px] right-3 z-20 flex flex-col items-center gap-4">
        <RailButton
          label="More"
          active={liked}
          onClick={() => {
            if (!liked) nudgeProfile(slot.bid.core.targeting, 0.12);
            setLiked(true);
            onToast("Saved on your device: more like this.");
          }}
        >
          <Heart size={26} fill={liked ? "currentColor" : "none"} />
        </RailButton>
        <RailButton
          label="Not for me"
          onClick={() => {
            nudgeProfile(slot.bid.core.targeting, -0.15);
            dismiss(slot.bid.campaignId);
            onToast("Got it. You won't see this one again.");
            onDone();
          }}
        >
          <ThumbsDown size={24} />
        </RailButton>
        <RailButton label="Why?" onClick={() => setWhy(true)}>
          <Info size={24} />
        </RailButton>
        <RailButton label={muted ? "Sound" : "Mute"} onClick={onToggleMute}>
          {muted ? <VolumeX size={24} /> : <Volume2 size={24} />}
        </RailButton>
      </div>

      {/* attention moment: advertiser question */}
      <AnimatePresence>
        {slot.question && (phase === "question" || ((phase === "sending" || phase === "result") && result?.choice !== undefined)) && (
          <motion.div className="absolute inset-0 z-30 flex flex-col justify-center px-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div className="glass rounded-[28px] p-6" initial={{ y: 40, scale: 0.95 }} animate={{ y: 0, scale: 1 }} transition={{ type: "spring", damping: 18 }}>
              <div className="chip bg-veil-500/20 text-veil-300">
                <Zap size={12} fill="currentColor" /> Quick question from {c.brand}
              </div>
              <h3 className="mt-3 text-2xl font-black leading-tight text-white">{slot.question.q}</h3>
              <div className="mt-5 grid gap-2.5">
                {slot.question.options.map((o, k) => {
                  const chosen = result?.choice === k;
                  const showRes = phase === "result" && chosen && correct !== undefined;
                  return (
                    <motion.button
                      key={o}
                      whileTap={{ scale: 0.97 }}
                      disabled={phase !== "question"}
                      onClick={() => {
                        setResult({ choice: k });
                        void submit({ choice: k, rtMs: performance.now() - qShownAt });
                      }}
                      className={`flex items-center justify-between rounded-2xl border px-4 py-3.5 text-left font-semibold transition ${
                        showRes
                          ? correct
                            ? "border-emerald-300 bg-emerald-400/20 text-emerald-100"
                            : "border-rose-300 bg-rose-400/15 text-rose-100"
                          : chosen
                            ? "border-violet-300 bg-violet-400/20 text-white"
                            : "border-white/12 bg-white/[0.06] text-white hover:bg-white/10"
                      }`}
                    >
                      {o}
                      {chosen && phase === "sending" && <Spinner className="h-4 w-4" />}
                      {showRes && (correct ? <Check size={20} /> : <X size={20} />)}
                    </motion.button>
                  );
                })}
              </div>
              {phase === "result" && (
                <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-4 text-center text-sm font-semibold">
                  {correct ? (
                    <span className="text-emerald-300">Nice! Streak +1 · +{formatMqor(credit, 2)} mQOR</span>
                  ) : verified ? (
                    <span className="text-ink-200">Not quite, still verified · +{formatMqor(credit, 2)} mQOR</span>
                  ) : (
                    <span className="text-rose-200">{result?.res?.reasons?.[0] ?? result?.error ?? "Not verified"}</span>
                  )}
                </motion.p>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* plain verified chip */}
      <AnimatePresence>
        {!slot.question && (phase === "sending" || phase === "result") && (
          <motion.div className="absolute inset-0 z-30 grid place-items-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div
              className={`flex items-center gap-3 rounded-3xl px-6 py-4 text-lg font-black ${verified ? "bg-earn text-ink-950" : phase === "sending" ? "glass text-white" : "glass text-rose-200"}`}
              initial={{ scale: 0.6 }}
              animate={{ scale: 1 }}
              transition={{ type: "spring", damping: 12 }}
            >
              {phase === "sending" ? (
                <>
                  <Spinner className="h-5 w-5" /> Verifying view…
                </>
              ) : verified ? (
                <>
                  <Check size={24} /> Verified · +{formatMqor(credit, 2)} mQOR
                </>
              ) : (
                <>{result?.res?.reasons?.[0] ?? "Not verified"}</>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <Sheet open={why} onClose={() => setWhy(false)} title="Why this ad?">
        <p className="text-ink-300">
          This was decided <b className="text-white">on your phone</b>. {slot.eligible.length} advertisers sealed offers to you; your device opened them and ran the auction. Nobody else saw
          the result.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="card p-4">
            <div className="text-xs text-ink-400">match with your interests</div>
            <div className="text-2xl font-black text-white">{relPct}%</div>
          </div>
          <div className="card p-4">
            <div className="text-xs text-ink-400">price (2nd-price auction)</div>
            <div className="text-2xl font-black text-white">{formatMqor(slot.price, 2)} mQOR</div>
          </div>
        </div>
        <div className="mt-4 text-sm text-ink-400">
          Targeted at: {topTopics(slot.bid.core.targeting, 3).map((t) => `${t.topic.emoji} ${t.topic.label}`).join(" · ")}
        </div>
        <div className="mt-2 text-sm text-ink-400">
          You'll earn about {(mqorFloat(slot.price) * 0.7 * (viewer.get().attention.multiplierBps / 10_000)).toFixed(2)} mQOR if the view is verified.
        </div>
      </Sheet>
    </div>
  );
}

function RailButton({ children, label, onClick, active }: { children: React.ReactNode; label: string; onClick: () => void; active?: boolean }) {
  return (
    <motion.button whileTap={{ scale: 0.8 }} onClick={onClick} className="flex flex-col items-center gap-1">
      <span className={`grid h-12 w-12 place-items-center rounded-full ${active ? "bg-rose-500 text-white" : "bg-black/35 text-white backdrop-blur"}`}>{children}</span>
      <span className="text-[10px] font-semibold text-white/85">{label}</span>
    </motion.button>
  );
}

function Poster({ slot }: { slot: Slot }) {
  const c = slot.bid.core.creative;
  return <div className="absolute inset-0 bg-cover bg-center" style={c.poster ? { backgroundImage: `url(${c.poster})` } : { background: c.color }} />;
}

// --------------------------------------------------------------- recall

function RecallReel({ active, onDone }: { active: boolean; onDone: () => void }) {
  const [card, setCard] = useState<RecallCard | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [shownAt, setShownAt] = useState(0);
  const [server, setServer] = useState<boolean | null>(null);
  useEffect(() => {
    if (active && !card) {
      const c = makeRecallCard();
      setCard(c);
      setShownAt(performance.now());
      if (!c) setTimeout(onDone, 300);
    }
  }, [active, card, onDone]);
  if (!card) return <div className="absolute inset-0 bg-ink-950" />;
  const pick = (k: number) => {
    if (chosen !== null) return;
    setChosen(k);
    void submitRecall(card, k, performance.now() - shownAt)
      .then((r) => setServer(r.results?.[0]?.correct ?? null))
      .catch(() => undefined)
      .finally(() => setTimeout(onDone, 1400));
  };
  const right = chosen !== null && chosen === card.correct;
  return (
    <div className="absolute inset-0 flex flex-col bg-ink-950 px-6 pb-10 pt-28">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_25%,rgba(139,92,246,0.35),transparent_60%)]" />
      <div className="relative chip w-fit bg-cyan-400/15 text-cyan-200">
        <Zap size={12} fill="currentColor" /> Recall card · boosts your multiplier
      </div>
      <h3 className="relative mt-3 text-3xl font-black leading-tight text-white">{card.prompt}</h3>
      <div className="relative mt-8 grid flex-1 grid-cols-1 content-start gap-3">
        {card.options.map((o, k) => (
          <motion.button
            key={o.campaignId}
            whileTap={{ scale: 0.97 }}
            onClick={() => pick(k)}
            className={`relative flex h-24 items-center gap-4 overflow-hidden rounded-3xl border-2 px-5 text-left ${
              chosen === null ? "border-white/10" : k === card.correct ? "border-emerald-300" : k === chosen ? "border-rose-300" : "border-white/5 opacity-50"
            }`}
          >
            <span className="absolute inset-0 bg-cover bg-center opacity-50" style={o.poster ? { backgroundImage: `url(${o.poster})` } : { background: o.color }} />
            <span className="absolute inset-0 bg-gradient-to-r from-black/80 to-black/20" />
            <span className="relative grid h-12 w-12 place-items-center rounded-2xl text-xl font-black text-white" style={{ background: o.color }}>
              {o.brand[0]}
            </span>
            <span className="relative">
              <span className="block text-lg font-black text-white">{o.brand}</span>
              <span className="block text-xs text-white/70">{o.title}</span>
            </span>
            {chosen !== null && k === card.correct && <Check className="relative ml-auto text-emerald-300" />}
          </motion.button>
        ))}
      </div>
      <AnimatePresence>
        {chosen !== null && (
          <motion.div className="relative mt-4 text-center text-lg font-black" initial={{ y: 10, opacity: 0 }} animate={{ y: 0, opacity: 1 }}>
            {right ? <span className="text-emerald-300">Sharp! Multiplier up</span> : <span className="text-ink-300">Close! One miss barely counts</span>}
            {server !== null && <div className="mt-1 text-xs font-medium text-ink-400">scored by the Attention Oracle</div>}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// -------------------------------------------------------------- states

function Waiting() {
  const reg = viewer.use((s) => s.reg);
  const stats = viewer.use((s) => s.envelopeStats);
  const profile = viewer.use((s) => s.profile);
  const top = useMemo(() => topTopics(profile, 3), [profile]);
  return (
    <div className="relative flex h-full flex-col items-center justify-center overflow-hidden bg-ink-950 px-8 text-center">
      <div className="pointer-events-none absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-violet-600/25 blur-3xl" />
      <div className="relative h-32 w-32">
        {[0, 1, 2].map((k) => (
          <motion.div
            key={k}
            className="absolute left-1/2 top-1/2 grid h-14 w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-2xl bg-veil text-white shadow-xl"
            animate={{ x: [-90 + k * 30, 0], y: [-70 + k * 50, 0], opacity: [0, 1, 0], scale: [0.6, 1, 0.8] }}
            transition={{ repeat: Infinity, duration: 2.2, delay: k * 0.7 }}
          >
            <Mail size={24} />
          </motion.div>
        ))}
      </div>
      <h2 className="relative mt-6 text-2xl font-black text-white">{reg.step === "done" ? "Sealing your first offers…" : "Finishing your vault…"}</h2>
      <p className="relative mt-2 text-ink-300">
        Advertisers' agents are encrypting offers to your new post-quantum key. Your phone opens them and picks what to show
        {top.length ? `, starting with ${top.map((t) => t.topic.label.toLowerCase()).join(", ")}` : ""}.
      </p>
      <div className="relative mt-6 text-sm text-ink-400">{stats.count ? `${stats.count} sealed offers received` : <Spinner className="mx-auto h-5 w-5" />}</div>
    </div>
  );
}

function CaughtUp({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-ink-950 px-10 text-center">
      <div className="text-6xl">✨</div>
      <h3 className="mt-4 text-2xl font-black text-white">You're all caught up</h3>
      <p className="mt-2 text-ink-400">You've seen today's offers. New sealed bids arrive as advertisers bid, and frequency caps reset tomorrow.</p>
      <button className="btn-ghost mt-6" onClick={() => {
        void refreshBids().then(onRetry);
      }}>
        Check for new offers
      </button>
      <div className="mt-8 text-xs text-ink-400">{TOPICS.length} topics in your private profile</div>
    </div>
  );
}
