import { Bot, Clapperboard, ExternalLink, Gavel, Megaphone, Play, ShieldCheck, Timer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Logo, Spinner, TxLink } from "../components/ui";
import { API, getJson, networkInfo, postJson, type NetworkInfo } from "../lib/api";

interface Activity { at: number; kind: string; txhash?: string; detail: string; explorer?: string }
interface BotLine { type: string; msg?: string; tx?: string; code?: number; [k: string]: unknown }

export function Judge() {
  const [info, setInfo] = useState<NetworkInfo | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [run, setRun] = useState<{ id: string; lines: BotLine[]; done: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const from = useRef(0);
  useEffect(() => {
    void networkInfo().then(setInfo).catch(() => undefined);
    const load = () => void getJson<{ items: Activity[] }>(`${API.relayer}/v1/activity?limit=25`).then((r) => setActivity(r.items)).catch(() => undefined);
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!run || run.done) return;
    const t = setInterval(async () => {
      const r = await getJson<{ done: boolean; lines: string[]; next: number }>(`${API.relayer}/v1/demo/botfarm/${run.id}?from=${from.current}`).catch(() => null);
      if (!r) return;
      from.current = r.next;
      const parsed = r.lines.map((l) => { try { return JSON.parse(l) as BotLine; } catch { return { type: "log", msg: l }; } });
      setRun((x) => (x ? { ...x, lines: [...x.lines, ...parsed], done: r.done } : x));
    }, 1500);
    return () => clearInterval(t);
  }, [run]);
  const startBots = async () => {
    setErr(null);
    try {
      const r = await postJson<{ id: string }>(`${API.relayer}/v1/demo/botfarm`, { bots: 3 });
      from.current = 0;
      setRun({ id: r.id, lines: [], done: false });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  return (
    <div className="min-h-dvh bg-ink-950">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <Link to="/"><Logo size={26} /></Link>
        <span className="chip bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30"><Gavel size={13} /> Judge mode</span>
      </header>
      <main className="mx-auto max-w-6xl px-6 pb-16">
        <h1 className="text-4xl font-black text-white">Try VeilAds in two minutes</h1>
        <p className="mt-2 max-w-2xl text-ink-300">No wallet setup. Keys are made in your browser, a relayer sponsors the fees, and everything below runs on the QoreChain testnet <span className="mono">qorechain-diana</span>.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          <Link to="/app?judge=1" className="card group p-6 transition hover:border-violet-400/40">
            <Clapperboard className="text-veil-300" size={28} />
            <div className="mt-3 text-xl font-black text-white">1 · Watch and earn</div>
            <p className="mt-1 text-sm text-ink-400">Create a vault in one tap, swipe a few topics, watch ads, answer attention moments, cash out with a post-quantum signature.</p>
            <div className="mt-4 flex items-center gap-2 text-sm font-semibold text-violet-300"><Play size={15} /> Open the viewer app</div>
          </Link>
          <Link to="/studio/new" className="card group p-6 transition hover:border-violet-400/40">
            <Megaphone className="text-cyan-300" size={28} />
            <div className="mt-3 text-xl font-black text-white">2 · Launch a campaign</div>
            <p className="mt-1 text-sm text-ink-400">A pre-funded sample advertiser. AI suggests the audience and drafts questions; answers are sealed to the Oracle.</p>
            <div className="mt-4 flex items-center gap-2 text-sm font-semibold text-cyan-300"><Play size={15} /> Open Campaign Studio</div>
          </Link>
          <div className="card p-6">
            <Bot className="text-rose-300" size={28} />
            <div className="mt-3 text-xl font-black text-white">3 · Unleash a bot farm</div>
            <p className="mt-1 text-sm text-ink-400">One wallet funds 3 fake accounts that farm ads in lockstep. Watch the watchdog flag them and slash their bonds.</p>
            <button className="btn mt-4 w-full bg-rose-500/90 text-white" disabled={!!run && !run.done} onClick={startBots}>
              {run && !run.done ? <><Spinner className="h-4 w-4" /> Bots running…</> : <><Bot size={16} /> Start the bot farm</>}
            </button>
            {err && <p className="mt-2 text-xs text-rose-300">{err}</p>}
          </div>
        </div>
        {run && (
          <div className="card mt-6 p-6">
            <div className="flex items-center gap-2 font-bold text-white"><Timer size={18} /> Bot-farm run</div>
            <div className="mt-4 space-y-2">
              {run.lines.filter((l) => l.type !== "log" || l.msg).map((l, i) => (
                <div key={i} className={`flex items-start gap-2 text-sm ${l.type === "flagged" || l.type === "slashed" ? "text-rose-200" : l.type === "done" ? "text-emerald-300" : "text-ink-300"}`}>
                  <span className="mono w-20 shrink-0 text-xs text-ink-400">{l.type}</span>
                  <span className="flex-1">{l.msg ?? JSON.stringify(l)}</span>
                  {typeof l.tx === "string" && <TxLink hash={l.tx} />}
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="card p-6">
            <div className="font-bold text-white">Live transactions</div>
            <div className="mt-4 space-y-2">
              {activity.map((a, i) => (
                <div key={i} className="flex items-center gap-3 text-sm">
                  <span className="chip w-28 justify-center bg-white/5 text-ink-300">{a.kind}</span>
                  <span className="flex-1 truncate text-ink-300">{a.detail}</span>
                  <TxLink hash={a.txhash} />
                </div>
              ))}
              {!activity.length && <p className="text-sm text-ink-400">Nothing yet.</p>}
            </div>
          </div>
          <div className="card p-6 text-sm">
            <div className="flex items-center gap-2 font-bold text-white"><ShieldCheck size={18} className="text-emerald-300" /> Deployed on qorechain-diana</div>
            <dl className="mt-4 space-y-3">
              <div><dt className="text-ink-400">VeilAdsMarket</dt><dd className="mono break-all text-white">{info?.market ?? "…"}</dd></div>
              <div><dt className="text-ink-400">Attention Oracle (ML-DSA-87 signer)</dt><dd className="mono break-all text-white">{info?.oracle ?? "…"}</dd></div>
              <div><dt className="text-ink-400">Precompiles used</dt><dd className="mono text-white">pqcVerify 0x…0a01 · pqcKeyStatus 0x…0a02</dd></div>
            </dl>
            {info && <a className="mt-4 inline-flex items-center gap-1 text-cyan-300" href={`https://explore.qore.network/address/${info.market}?network=testnet`} target="_blank" rel="noreferrer">Explorer <ExternalLink size={13} /></a>}
          </div>
        </div>
      </main>
    </div>
  );
}
