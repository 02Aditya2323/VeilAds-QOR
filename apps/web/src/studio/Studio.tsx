import { motion } from "motion/react";
import { BadgeCheck, Ban, BarChart3, Check, Film, Lock, Megaphone, Plus, ShieldAlert, Target, Upload, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { formatMqor, formatQor, TOPICS } from "@veilads/core";
import { Logo, Spinner, Stat, TxLink } from "../components/ui";
import { API, getJson } from "../lib/api";
import {
  adv,
  allCampaigns,
  campaignOnChain,
  campaignStats,
  createAdvertiser,
  initAdvertiser,
  launchCampaign,
  registerAdvertiser,
  resetAdvertiser,
  uploadCreative,
  type CampaignStats,
  type Draft,
} from "../lib/advertiser";

export function Studio() {
  const ready = adv.use((s) => s.ready);
  useEffect(() => void initAdvertiser(), []);
  return (
    <div className="min-h-dvh bg-ink-950">
      <header className="sticky top-0 z-30 border-b border-white/5 bg-ink-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <Link to="/studio" className="flex items-center gap-3">
            <Logo size={26} />
            <span className="chip bg-white/5 text-ink-300 ring-1 ring-white/10">Campaign Studio</span>
          </Link>
          <AccountChip />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">
        {!ready ? (
          <Spinner className="mx-auto h-8 w-8" />
        ) : (
          <Routes>
            <Route index element={<Home />} />
            <Route path="new" element={<Gate><Wizard /></Gate>} />
            <Route path="c/:id" element={<Dashboard />} />
          </Routes>
        )}
      </main>
    </div>
  );
}

function AccountChip() {
  const a = adv.use((s) => s.account);
  const qor = adv.use((s) => s.qor);
  const name = adv.use((s) => s.name);
  if (!a) return null;
  return (
    <div className="flex items-center gap-3 text-sm">
      <div className="text-right">
        <div className="font-semibold text-white">{name || "Advertiser"}</div>
        <div className="mono text-xs text-ink-400">{a.evm.slice(0, 10)}… · {qor.toFixed(2)} QOR</div>
      </div>
      <button className="text-xs text-ink-400 hover:text-rose-300" onClick={resetAdvertiser}>
        sign out
      </button>
    </div>
  );
}

function Gate({ children }: { children: React.ReactNode }) {
  const a = adv.use((s) => s.account);
  const registered = adv.use((s) => s.registered);
  const step = adv.use((s) => s.step);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (a && registered) return <>{children}</>;
  const go = async (sponsored: boolean) => {
    setBusy(true);
    setErr(null);
    try {
      if (a) await registerAdvertiser();
      else await createAdvertiser(name || "Sample Brand", sponsored);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card mx-auto max-w-lg p-8">
      <Megaphone className="text-veil-300" size={32} />
      <h2 className="mt-4 text-2xl font-black text-white">Set up your advertiser account</h2>
      <p className="mt-2 text-ink-300">Your keys are created in this browser. Escrow is paid from your account into the VeilAds contract; your targeting and answers are sealed, never public.</p>
      {!a && <input className="mt-5 w-full rounded-2xl border border-white/10 bg-ink-800 px-4 py-3 text-white outline-none focus:border-violet-400" placeholder="Brand name" value={name} onChange={(e) => setName(e.target.value)} />}
      <button className="btn-primary mt-4 w-full" disabled={busy} onClick={() => go(true)}>
        {busy ? <><Spinner className="h-5 w-5" /> {step ?? "Working…"}</> : a ? "Register keys" : "Use a sample advertiser (judge mode, pre-funded)"}
      </button>
      {err && <p className="mt-3 text-sm text-rose-300">{err}</p>}
    </div>
  );
}

function Home() {
  const mine = adv.use((s) => s.campaigns);
  const [list, setList] = useState<Awaited<ReturnType<typeof allCampaigns>>>([]);
  useEffect(() => void allCampaigns().then(setList).catch(() => undefined), []);
  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-4xl font-black text-white">Reach people, not profiles.</h1>
          <p className="mt-2 max-w-2xl text-ink-300">Pay only for verified human attention. Your bids are sealed to each viewer's device; the auction runs there. You get aggregates and brand recall. There are no user lists, ever.</p>
        </div>
        <Link to="/studio/new" className="btn-primary">
          <Plus size={18} /> New campaign
        </Link>
      </div>
      <h3 className="mt-10 mb-3 text-sm font-semibold uppercase tracking-wider text-ink-400">Live campaigns</h3>
      <div className="grid gap-4 md:grid-cols-3">
        {list.map(({ id, meta }) => (
          <Link key={id} to={`/studio/c/${id}`} className="card group overflow-hidden transition hover:border-violet-400/40">
            <div className="relative h-40 bg-cover bg-center" style={meta.poster ? { backgroundImage: `url(${meta.poster})` } : { background: meta.color }}>
              <div className="absolute inset-0 bg-gradient-to-t from-ink-850 to-transparent" />
              {mine.includes(id) && <span className="chip absolute right-3 top-3 bg-veil text-white">yours</span>}
            </div>
            <div className="p-4">
              <div className="font-bold text-white">{meta.brand}</div>
              <div className="text-sm text-ink-400">{meta.title}</div>
              <div className="mt-2 text-xs text-ink-400">Campaign #{id} · open dashboard →</div>
            </div>
          </Link>
        ))}
        {!list.length && <div className="text-ink-400">No campaigns yet.</div>}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------- wizard

const SAMPLES = [
  { video: "/creatives/stride.mp4", poster: "/creatives/stride.jpg", label: "Running shoes" },
  { video: "/creatives/pixelforge.mp4", poster: "/creatives/pixelforge.jpg", label: "Game launch" },
  { video: "/creatives/brewlab.mp4", poster: "/creatives/brewlab.jpg", label: "Coffee" },
  { video: "/creatives/nomad.mp4", poster: "/creatives/nomad.jpg", label: "Travel" },
  { video: "/creatives/velocity.mp4", poster: "/creatives/velocity.jpg", label: "Sneakers (live)" },
  { video: "/creatives/forge.mp4", poster: "/creatives/forge.jpg", label: "Gym (live)" },
  { video: "/creatives/courtside.mp4", poster: "/creatives/courtside.jpg", label: "Basketball (live)" },
  { video: "/creatives/skyline.mp4", poster: "/creatives/skyline.jpg", label: "Flights (live)" },
];

function Wizard() {
  const nav = useNavigate();
  const name = adv.use((s) => s.name);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>({
    brand: name || "Sample Brand",
    title: "",
    description: "",
    cta: "Shop now",
    url: "",
    color: "#7c3aed",
    video: "",
    weights: {},
    escrowQor: 0.5,
    dailyQor: 0.5,
    maxPriceMqor: 4,
    freqCap: 3,
    questions: [{ q: "", options: ["", "", ""], correct: 0 }],
  });
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const [ai, setAi] = useState<{ busy?: string; note?: string }>({});
  const [log, setLog] = useState<{ s: string; tx?: string }[]>([]);
  const [launching, setLaunching] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const steps = ["Creative", "Audience", "Budget", "Attention", "Launch"];

  const valid = [
    d.video && d.brand && d.title,
    Object.keys(d.weights).length > 0,
    d.escrowQor > 0 && d.dailyQor > 0 && d.maxPriceMqor >= 0.5 && d.maxPriceMqor <= 20,
    d.questions.every((q) => q.q && q.options.filter(Boolean).length >= 2),
    true,
  ];

  const launch = async () => {
    setLaunching(true);
    setErr(null);
    setLog([]);
    try {
      const clean = { ...d, questions: d.questions.map((q) => ({ ...q, options: q.options.filter(Boolean) })) };
      const id = await launchCampaign(clean, (s, tx) => setLog((l) => [...l, { s, tx }]));
      setTimeout(() => nav(`/studio/c/${id}`), 1500);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
      <div>
        <div className="flex gap-2">
          {steps.map((s, i) => (
            <button key={s} onClick={() => i <= step && setStep(i)} className={`flex-1 rounded-full py-2 text-xs font-semibold ${i === step ? "bg-veil text-white" : i < step ? "bg-white/10 text-white" : "bg-white/5 text-ink-400"}`}>
              {i + 1}. {s}
            </button>
          ))}
        </div>
        <motion.div key={step} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} className="card mt-6 p-6">
          {step === 0 && (
            <div className="space-y-4">
              <h2 className="flex items-center gap-2 text-xl font-black text-white"><Film size={20} /> Your creative</h2>
              <div className="grid grid-cols-4 gap-3">
                {SAMPLES.map((s) => (
                  <button key={s.video} onClick={() => set({ video: s.video, poster: s.poster })} className={`relative h-32 overflow-hidden rounded-2xl bg-cover bg-center ring-2 ${d.video === s.video ? "ring-violet-400" : "ring-transparent"}`} style={{ backgroundImage: `url(${s.poster})` }}>
                    <span className="absolute inset-x-0 bottom-0 bg-black/60 py-1 text-xs text-white">{s.label}</span>
                  </button>
                ))}
              </div>
              <label className="btn-ghost w-full cursor-pointer">
                <Upload size={16} /> Upload a short video (mp4/webm, ≤30 MB)
                <input type="file" accept="video/mp4,video/webm" className="hidden" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setAi({ busy: "upload" });
                  try {
                    set({ video: await uploadCreative(f), poster: undefined });
                    setAi({ note: "Uploaded to the public creative store." });
                  } catch (er) {
                    setAi({ note: (er as Error).message });
                  }
                }} />
              </label>
              {ai.busy === "upload" && <Spinner className="h-5 w-5" />}
              {ai.note && <p className="text-sm text-ink-300">{ai.note}</p>}
              <Field label="Brand" value={d.brand} onChange={(v) => set({ brand: v })} />
              <Field label="Headline" value={d.title} onChange={(v) => set({ title: v })} placeholder="Run lighter. Run longer." />
              <div className="grid grid-cols-3 gap-3">
                <Field label="Button" value={d.cta} onChange={(v) => set({ cta: v })} />
                <Field label="Link" value={d.url} onChange={(v) => set({ url: v })} placeholder="https://" />
                <label className="text-sm text-ink-400">Brand colour<input type="color" value={d.color} onChange={(e) => set({ color: e.target.value })} className="mt-1 h-11 w-full rounded-xl bg-transparent" /></label>
              </div>
            </div>
          )}
          {step === 1 && (
            <div className="space-y-4">
              <h2 className="flex items-center gap-2 text-xl font-black text-white"><Target size={20} /> Who should see it?</h2>
              <label className="block text-sm text-ink-400">Describe the product and what the ad shows
                <textarea className="mt-1 h-28 w-full rounded-2xl border border-white/10 bg-ink-800 p-3 text-white outline-none focus:border-violet-400" value={d.description} onChange={(e) => set({ description: e.target.value })} placeholder="Orange trail-running shoes; a runner sprints through a city at dawn; code STRIDE20 for 20% off." />
              </label>
              <div className="flex flex-wrap gap-2">
                {TOPICS.map((t) => {
                  const w = d.weights[t.id];
                  return (
                    <button key={t.id} onClick={() => {
                      const next = { ...d.weights };
                      if (w === undefined) next[t.id] = 0.6;
                      else if (w < 1) next[t.id] = Math.min(1, Math.round((w + 0.2) * 10) / 10);
                      else delete next[t.id];
                      set({ weights: next });
                    }} className={`chip py-2 ${w !== undefined ? "bg-veil text-white" : "bg-white/5 text-ink-300"}`}>
                      {t.emoji} {t.label}{w !== undefined && <span className="mono opacity-80">{w.toFixed(1)}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-ink-400">Tap to add or raise a weight; tap at 1.0 to remove. Sealed to your agent only: no other advertiser, and no server, ever sees it.</p>
            </div>
          )}
          {step === 2 && (
            <div className="grid gap-4 md:grid-cols-2">
              <h2 className="col-span-full text-xl font-black text-white">Budget</h2>
              <Num label="Total escrow (QOR)" value={d.escrowQor} step={0.1} onChange={(v) => set({ escrowQor: v })} />
              <Num label="Daily budget (QOR)" value={d.dailyQor} step={0.1} onChange={(v) => set({ dailyQor: v })} />
              <Num label="Max price per verified view (mQOR)" value={d.maxPriceMqor} step={0.5} onChange={(v) => set({ maxPriceMqor: v })} />
              <Num label="Frequency cap (views per viewer per day)" value={d.freqCap} step={1} onChange={(v) => set({ freqCap: v })} />
              <p className="col-span-full text-sm text-ink-400">You pay a second price, only for verified views, never more than your max. About {Math.floor((d.escrowQor * 1000) / Math.max(0.5, d.maxPriceMqor))}+ verified views.</p>
            </div>
          )}
          {step === 3 && (
            <div className="space-y-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-black text-white">Attention questions</h2>
              </div>
              {d.questions.map((q, qi) => (
                <div key={qi} className="rounded-2xl border border-white/10 p-4">
                  <Field label={`Question ${qi + 1}`} value={q.q} onChange={(v) => set({ questions: d.questions.map((x, k) => (k === qi ? { ...x, q: v } : x)) })} placeholder="What colour were the shoes?" />
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {q.options.map((o, oi) => (
                      <div key={oi} className="flex items-center gap-2">
                        <button title="correct answer" onClick={() => set({ questions: d.questions.map((x, k) => (k === qi ? { ...x, correct: oi } : x)) })} className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${q.correct === oi ? "bg-emerald-500 text-white" : "bg-white/5 text-ink-400"}`}><Check size={16} /></button>
                        <input className="w-full rounded-xl border border-white/10 bg-ink-800 px-3 py-2 text-sm text-white outline-none" value={o} placeholder={`Option ${oi + 1}`} onChange={(e) => set({ questions: d.questions.map((x, k) => (k === qi ? { ...x, options: x.options.map((y, j) => (j === oi ? e.target.value : y)) } : x)) })} />
                      </div>
                    ))}
                  </div>
                  <div className="mt-2 flex gap-3 text-xs">
                    {q.options.length < 4 && <button className="text-violet-300" onClick={() => set({ questions: d.questions.map((x, k) => (k === qi ? { ...x, options: [...x.options, ""] } : x)) })}>+ option</button>}
                    {d.questions.length > 1 && <button className="text-rose-300" onClick={() => set({ questions: d.questions.filter((_, k) => k !== qi) })}>remove</button>}
                  </div>
                </div>
              ))}
              {d.questions.length < 3 && <button className="text-sm text-violet-300" onClick={() => set({ questions: [...d.questions, { q: "", options: ["", "", ""], correct: 0 }] })}>+ add question</button>}
              <p className="flex items-center gap-2 text-xs text-ink-400"><Lock size={13} /> Correct answers are sealed to the Attention Oracle and fingerprinted on chain. Viewers' devices never receive them.</p>
            </div>
          )}
          {step === 4 && (
            <div>
              <h2 className="text-xl font-black text-white">Review and launch</h2>
              <div className="mt-4 grid gap-3 md:grid-cols-3">
                <Box title="Public on chain" tone="text-cyan-300" items={[`Escrow ${d.escrowQor} QOR`, `Daily budget ${d.dailyQor} QOR`, "Answer-key fingerprint", "Creative fingerprint"]} />
                <Box title="Sealed to your agent" tone="text-violet-300" items={["Targeting weights", `Max price ${d.maxPriceMqor} mQOR`, `Frequency cap ${d.freqCap}`]} />
                <Box title="Sealed to the Oracle" tone="text-emerald-300" items={[`${d.questions.length} correct answer(s)`]} />
              </div>
              <button className="btn-primary mt-6 w-full py-4" disabled={launching} onClick={launch}>{launching ? <Spinner className="h-5 w-5" /> : <Megaphone size={18} />} Fund and launch</button>
              <div className="mt-4 space-y-2">
                {log.map((l, i) => (
                  <div key={i} className="flex items-center gap-2 text-sm text-ink-300"><Check size={15} className="text-emerald-400" /> {l.s} {l.tx && <TxLink hash={l.tx} />}</div>
                ))}
              </div>
              {err && <p className="mt-3 text-sm text-rose-300">{err}</p>}
            </div>
          )}
        </motion.div>
        <div className="mt-4 flex justify-between">
          <button className="btn-ghost" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>Back</button>
          {step < 4 && <button className="btn-primary" disabled={!valid[step]} onClick={() => { setAi({}); setStep((s) => s + 1); }}>Next</button>}
        </div>
      </div>
      <aside className="hidden lg:block">
        <div className="sticky top-24">
          <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">Preview</div>
          <div className="relative mt-3 h-[520px] overflow-hidden rounded-[36px] border-[7px] border-[#16131f] bg-black">
            {d.video ? <video src={d.video} poster={d.poster} autoPlay muted loop playsInline className="h-full w-full object-cover" /> : <div className="grid h-full place-items-center text-ink-400">Pick a creative</div>}
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-4">
              <div className="font-bold text-white">{d.brand}</div>
              <div className="text-sm text-white/85">{d.title}</div>
              <span className="mt-2 inline-block rounded-lg px-3 py-1.5 text-xs font-bold text-white" style={{ background: d.color }}>{d.cta}</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <label className="block text-sm text-ink-400">
      {label}
      <input className="mt-1 w-full rounded-xl border border-white/10 bg-ink-800 px-3 py-2.5 text-white outline-none focus:border-violet-400" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
function Num({ label, value, onChange, step }: { label: string; value: number; onChange: (v: number) => void; step: number }) {
  return (
    <label className="block text-sm text-ink-400">
      {label}
      <input type="number" step={step} min={0} className="mt-1 w-full rounded-xl border border-white/10 bg-ink-800 px-3 py-2.5 text-white outline-none focus:border-violet-400" value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
function Box({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  return (
    <div className="rounded-2xl border border-white/10 p-4">
      <div className={`text-sm font-bold ${tone}`}>{title}</div>
      <ul className="mt-2 space-y-1 text-sm text-ink-300">{items.map((i) => <li key={i}>· {i}</li>)}</ul>
    </div>
  );
}

// -------------------------------------------------------------- dashboard

interface FraudItem { at: number; funder?: string; members: number; reasons: string[]; action: string }

function Dashboard() {
  const id = Number(useParams().id);
  const [s, setS] = useState<CampaignStats | null>(null);
  const [meta, setMeta] = useState<{ brand: string; title: string; poster?: string; color: string } | null>(null);
  const [chain, setChain] = useState<Awaited<ReturnType<typeof campaignOnChain>> | null>(null);
  const [fraud, setFraud] = useState<FraudItem[]>([]);
  useEffect(() => {
    const load = () => {
      void campaignStats(id).then(setS).catch(() => undefined);
      void campaignOnChain(id).then(setChain).catch(() => undefined);
      void getJson<{ items: FraudItem[] }>(`${API.oracle}/v1/fraud?campaign=${id}`).then((r) => setFraud(r.items)).catch(() => undefined);
    };
    void getJson<{ brand: string; title: string; poster?: string; color: string }>(`${API.relay}/v1/public/campaign/${id}`).then(setMeta).catch(() => undefined);
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [id]);
  const spend = BigInt(s?.spend ?? "0");
  return (
    <div>
      <div className="flex flex-wrap items-center gap-4">
        <div className="h-16 w-16 rounded-2xl bg-cover bg-center" style={meta?.poster ? { backgroundImage: `url(${meta.poster})` } : { background: meta?.color }} />
        <div className="flex-1">
          <h1 className="text-3xl font-black text-white">{meta?.brand ?? `Campaign #${id}`}</h1>
          <div className="text-ink-400">{meta?.title} · campaign #{id}</div>
        </div>
        <span className="chip bg-emerald-400/10 py-2 text-emerald-300 ring-1 ring-emerald-300/25"><Users size={14} /> Aggregates only. No user lists, ever.</span>
      </div>
      <div className="mt-8 grid gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Stat label="Verified views" value={s?.verifiedViews ?? "—"} sub={s?.pendingViews ? `+${s.pendingViews} settling` : "settled on chain"} />
        <Stat label="Spend" value={`${formatQor(spend, 4)}`} sub="QOR" />
        <Stat label="Cost / verified view" value={s ? formatMqor(BigInt(s.effectiveCostPerView), 2) : "—"} sub="mQOR" />
        <Stat label="Win rate" value={s ? `${Math.round(s.winRate * 100)}%` : "—"} sub={`${s?.wins ?? 0} of ${s?.auctions ?? 0} on-device auctions`} />
        <Stat label="Brand recall" value={s?.brandRecall != null ? `${Math.round(s.brandRecall * 100)}%` : "—"} sub={`${s?.answered ?? 0} attention answers`} accent="text-earn" />
        <Stat label="Escrow left" value={chain ? formatQor(chain.escrow, 3) : "—"} sub="QOR in the contract" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <div className="flex items-center gap-2 font-bold text-white"><ShieldAlert size={18} className="text-rose-300" /> Fraud prevented</div>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <div><div className="text-2xl font-black text-white">{s?.fraud.viewsRejected ?? 0}</div><div className="text-xs text-ink-400">views rejected</div></div>
            <div><div className="text-2xl font-black text-white">{s?.fraud.accountsFlagged ?? 0}</div><div className="text-xs text-ink-400">accounts flagged</div></div>
            <div><div className="text-2xl font-black text-earn">{formatMqor(BigInt(s?.fraud.refunded ?? "0"), 2)}</div><div className="text-xs text-ink-400">mQOR refunded to you</div></div>
          </div>
          <div className="mt-5 space-y-3">
            {fraud.map((f) => (
              <div key={f.at} className="rounded-2xl bg-rose-400/5 p-4 ring-1 ring-rose-300/15">
                <div className="flex items-center gap-2 text-sm font-semibold text-rose-200"><Ban size={15} /> Watchdog flagged {f.members} account{f.members > 1 ? "s" : ""}</div>
                <ul className="mt-2 space-y-1 text-sm text-ink-300">{f.reasons.map((r) => <li key={r}>· {r}</li>)}</ul>
                <div className="mt-2 text-xs text-ink-400">{f.action}</div>
              </div>
            ))}
            {!fraud.length && <p className="text-sm text-ink-400">No bot farms detected on this campaign. Try the bot-farm demo in Judge mode.</p>}
          </div>
        </div>
        <div className="card p-6">
          <div className="flex items-center gap-2 font-bold text-white"><BarChart3 size={18} className="text-cyan-300" /> What you don't get, by design</div>
          <ul className="mt-4 space-y-3 text-sm text-ink-300">
            {["Who watched: viewers are never linked to your campaign on chain", "Viewer interests: profiles never leave their phones", "Competitors' bids or targeting: every bid is sealed to one viewer", "Individual answers: only the Oracle sees them; you get recall %"].map((x) => (
              <li key={x} className="flex gap-2"><X size={16} className="mt-0.5 shrink-0 text-rose-300" />{x}</li>
            ))}
            <li className="flex gap-2"><BadgeCheck size={16} className="mt-0.5 shrink-0 text-emerald-300" />What you do get: verified attention, settled by ML-DSA-87 signed batches that the contract checks with pqcVerify.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
