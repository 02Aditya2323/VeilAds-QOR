import { AnimatePresence, motion } from "motion/react";
import { Clapperboard, Settings as Cog, ShieldCheck, Wallet as WalletIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { formatMqor } from "@veilads/core";
import { Logo, Spinner, TxLink } from "../components/ui";
import { API, getJson, netlog } from "../lib/api";
import { initViewer, viewer } from "../lib/viewer";
import { Feed } from "./Feed";
import { Onboarding } from "./Onboarding";
import { Settings } from "./Settings";
import { Vault } from "./Vault";
import { Wallet } from "./Wallet";
import { Welcome } from "./Welcome";

type Tab = "feed" | "vault" | "wallet" | "settings";

export function ViewerApp() {
  const phase = viewer.use((s) => s.phase);
  const [params] = useSearchParams();
  const judge = params.get("judge") === "1";
  const [tab, setTab] = useState<Tab>("feed");
  useEffect(() => {
    void initViewer();
  }, []);
  return (
    <div className="flex min-h-dvh items-center justify-center gap-8 bg-[radial-gradient(ellipse_at_top,#1c1433,#07060d_60%)] lg:py-6">
      <div className="phone relative overflow-hidden bg-ink-950">
        {phase === "loading" ? (
          <div className="grid h-full place-items-center">
            <Spinner className="h-8 w-8 text-violet-300" />
          </div>
        ) : phase === "welcome" ? (
          <Welcome judge={judge} />
        ) : phase === "onboarding" ? (
          <Onboarding />
        ) : (
          <>
            <AnimatePresence mode="wait">
              <motion.div key={tab} className="h-full" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                {tab === "feed" && <Feed onOpenWallet={() => setTab("wallet")} />}
                {tab === "vault" && <Vault />}
                {tab === "wallet" && <Wallet />}
                {tab === "settings" && <Settings />}
              </motion.div>
            </AnimatePresence>
            <TabBar tab={tab} setTab={setTab} />
          </>
        )}
      </div>
      <SidePanel />
    </div>
  );
}

function TabBar({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const claimable = viewer.use((s) => s.chain?.claimable ?? 0n);
  const items: { id: Tab; label: string; icon: typeof Clapperboard }[] = [
    { id: "feed", label: "Watch", icon: Clapperboard },
    { id: "vault", label: "What Veil knows", icon: ShieldCheck },
    { id: "wallet", label: "Wallet", icon: WalletIcon },
    { id: "settings", label: "Settings", icon: Cog },
  ];
  return (
    <nav className={`absolute inset-x-0 bottom-0 z-40 flex justify-around px-2 pb-4 pt-2 ${tab === "feed" ? "bg-gradient-to-t from-black/80 to-transparent" : "border-t border-white/5 bg-ink-950/95 backdrop-blur"}`}>
      {items.map((it) => (
        <button key={it.id} onClick={() => setTab(it.id)} className={`relative flex flex-1 flex-col items-center gap-1 py-1 text-[11px] font-semibold ${tab === it.id ? "text-white" : "text-white/55"}`}>
          <it.icon size={22} strokeWidth={tab === it.id ? 2.4 : 1.8} />
          {it.label}
          {it.id === "wallet" && claimable > 0n && <span className="absolute right-[22%] top-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-black" />}
          {tab === it.id && <motion.span layoutId="tabdot" className="absolute -bottom-0.5 h-1 w-6 rounded-full bg-veil" />}
        </button>
      ))}
    </nav>
  );
}

/** Desktop only: a live window on what the network sees while you use the phone. */
function SidePanel() {
  const net = useSyncExternalStore(netlog.subscribe, netlog.entries);
  const stats = viewer.use((s) => s.envelopeStats);
  const history = viewer.use((s) => s.history);
  const account = viewer.use((s) => s.account);
  const [batches, setBatches] = useState<{ epoch: number; txhash: string; views: number; credits: number; at: number }[]>([]);
  useEffect(() => {
    const load = () => void getJson<{ batches: typeof batches }>(`${API.oracle}/v1/batches`).then((r) => setBatches(r.batches)).catch(() => undefined);
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);
  const sentReceipts = netlog.totals().receipts;
  return (
    <aside className="hidden h-[min(880px,calc(100dvh-48px))] w-[380px] flex-col gap-4 overflow-y-auto lg:flex">
      <div className="flex items-center justify-between">
        <Link to="/">
          <Logo size={26} />
        </Link>
        <Link to="/judge" className="chip bg-white/5 text-ink-300 ring-1 ring-white/10 hover:text-white">
          Judge panel →
        </Link>
      </div>
      <div className="card p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">What the network sees, live</div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <div className="text-2xl font-black text-white">{stats.count}</div>
            <div className="text-xs text-ink-400">sealed bids for this device ({(stats.bytes / 1024).toFixed(1)} KB ciphertext)</div>
          </div>
          <div>
            <div className="text-2xl font-black text-white">{sentReceipts}</div>
            <div className="text-xs text-ink-400">sealed receipts sent to the Oracle</div>
          </div>
        </div>
        <div className="mt-3 text-xs text-emerald-300">Profile bytes sent: 0</div>
        {account && <div className="mono mt-2 truncate text-[11px] text-ink-400">{account.evm}</div>}
      </div>
      <div className="card p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">Settlement batches on qorechain-diana</div>
        <div className="mt-3 space-y-2">
          {batches.slice(0, 6).map((b) => (
            <div key={b.epoch} className="flex items-center justify-between text-sm">
              <span className="text-white">
                epoch {b.epoch} <span className="text-ink-400">· {b.views} views · {b.credits} viewers</span>
              </span>
              <TxLink hash={b.txhash} label="tx" />
            </div>
          ))}
          {!batches.length && <div className="text-sm text-ink-400">No batches yet.</div>}
        </div>
        <div className="mt-3 text-[11px] leading-relaxed text-ink-400">Each batch: per-campaign debits and per-viewer credits in two unlinked lists, ML-DSA-87 signed, checked by pqcVerify.</div>
      </div>
      <div className="card flex-1 p-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-ink-400">Requests from this device</div>
        <div className="mt-3 space-y-1.5">
          {net.slice(0, 18).map((e, k) => (
            <div key={k} className="flex items-center gap-2 text-[11px]">
              <span className={`mono w-9 ${e.method === "GET" ? "text-ink-400" : "text-amber-300"}`}>{e.method}</span>
              <span className="flex-1 truncate text-ink-300">{e.what}</span>
              <span className="mono text-ink-400">{e.bytesOut ? `${(e.bytesOut / 1024).toFixed(1)}K` : ""}</span>
            </div>
          ))}
        </div>
        {history[0]?.credit && history[0].verified && <div className="mt-3 text-xs text-emerald-300">Last view verified: +{formatMqor(BigInt(history[0].credit), 2)} mQOR</div>}
      </div>
    </aside>
  );
}
