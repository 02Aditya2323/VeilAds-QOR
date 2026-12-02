import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Eye, EyeOff, FileLock2, Lock, Pencil, RefreshCw, Server, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { TOPICS } from "@veilads/core";
import { PrivateBadge, Sheet, TxLink } from "../components/ui";
import { API, getJson, netlog } from "../lib/api";
import { setTopic, viewer, wipeEverything, wipeProfile } from "../lib/viewer";
import { vaultBytes } from "../lib/vault";

export function Vault() {
  const profile = viewer.use((s) => s.profile);
  const [edit, setEdit] = useState(false);
  const [all, setAll] = useState(false);
  const [wipe, setWipe] = useState(false);
  const ranked = useMemo(() => TOPICS.map((t, i) => ({ t, i, v: profile[i] ?? 0 })).sort((a, b) => b.v - a.v), [profile]);
  const shown = all ? ranked : ranked.slice(0, 8);
  return (
    <div className="h-full overflow-y-auto bg-ink-950 px-5 pb-28 pt-12">
      <PrivateBadge />
      <h1 className="mt-3 text-[2rem] font-black leading-tight text-white">What Veil knows about you</h1>
      <p className="mt-2 text-ink-300">
        This is your whole interest profile. It lives in an encrypted vault on this device and <b className="text-white">never leaves it</b>: not to advertisers, not to
        us, not even encrypted. Ads are chosen right here.
      </p>

      <div className="card mt-6 p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="font-bold text-white">Your topics</div>
          <button className={`chip ${edit ? "bg-veil text-white" : "bg-white/10 text-ink-200"}`} onClick={() => setEdit((e) => !e)}>
            <Pencil size={12} /> {edit ? "Done" : "Edit"}
          </button>
        </div>
        <div className="space-y-3.5">
          {shown.map(({ t, v }) => (
            <div key={t.id}>
              <div className="mb-1 flex items-center justify-between text-sm">
                <span className="font-medium text-white">
                  {t.emoji} {t.label}
                </span>
                <span className="mono text-xs text-ink-400">{Math.round(v * 100)}</span>
              </div>
              {edit ? (
                <input type="range" min={0} max={100} value={Math.round(v * 100)} onChange={(e) => setTopic(t.id, Number(e.target.value) / 100)} className="slider w-full" />
              ) : (
                <div className="h-2.5 overflow-hidden rounded-full bg-white/[0.07]">
                  <motion.div className="h-full rounded-full" style={{ background: `linear-gradient(90deg, ${t.hue[0]}, ${t.hue[1]})` }} animate={{ width: `${Math.max(2, v * 100)}%` }} />
                </div>
              )}
            </div>
          ))}
        </div>
        <button className="mt-4 flex w-full items-center justify-center gap-1 text-sm text-ink-400" onClick={() => setAll((a) => !a)}>
          {all ? "Show top 8" : `Show all ${TOPICS.length}`} <ChevronDown size={16} className={all ? "rotate-180" : ""} />
        </button>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <button className="btn-ghost" onClick={() => wipeProfile()}>
          <RefreshCw size={16} /> Reset topics
        </button>
        <button className="btn-ghost text-rose-300" onClick={() => setWipe(true)}>
          <Trash2 size={16} /> Wipe everything
        </button>
      </div>

      <ProveIt />

      <Sheet open={wipe} onClose={() => setWipe(false)} title="Wipe everything?">
        <p className="text-ink-300">This deletes your profile, history and keys from this device. Back up your secret phrase first if you want your earnings later.</p>
        <button
          className="btn mt-5 w-full bg-rose-500 text-white"
          onClick={() => {
            wipeEverything();
            setWipe(false);
          }}
        >
          Wipe this device
        </button>
      </Sheet>
    </div>
  );
}

function ProveIt() {
  const account = viewer.use((s) => s.account);
  const reg = viewer.use((s) => s.reg);
  const commitments = viewer.use((s) => s.commitments);
  const chain = viewer.use((s) => s.chain);
  const kemIndex = viewer.use((s) => s.kemIndex);
  const [relay, setRelay] = useState<{ envelopes: { purpose: string; size: number; sha256: string; updatedAt: number }[] } | null>(null);
  const [open, setOpen] = useState(false);
  const net = useSyncExternalStore(netlog.subscribe, netlog.entries);
  useEffect(() => {
    if (!open || !account) return;
    void getJson<typeof relay>(`${API.relay}/v1/inspect/${account.evm}`).then(setRelay).catch(() => undefined);
  }, [open, account]);
  if (!account) return null;
  const bytes = relay?.envelopes.reduce((s, e) => s + e.size, 0) ?? 0;
  return (
    <div className="mt-6">
      <button onClick={() => setOpen((o) => !o)} className="card flex w-full items-center gap-3 p-5 text-left">
        <div className="grid h-11 w-11 place-items-center rounded-2xl bg-veil">
          <Eye size={20} className="text-white" />
        </div>
        <div className="flex-1">
          <div className="font-bold text-white">Prove it</div>
          <div className="text-sm text-ink-400">See exactly what the network saw</div>
        </div>
        <ChevronDown className={`text-ink-400 transition ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="space-y-3 pt-3">
              <Block icon={FileLock2} title="The envelope relay holds" tone="violet">
                <p>
                  {relay ? relay.envelopes.length : "…"} sealed envelopes addressed to you, {(bytes / 1024).toFixed(1)} KB of ciphertext. It can see sizes and that they're for you.
                  Nothing else: they open only with your ML-KEM-1024 key.
                </p>
                <div className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                  {relay?.envelopes.slice(0, 12).map((e) => (
                    <div key={e.sha256} className="mono flex justify-between text-[11px] text-ink-400">
                      <span>{e.purpose}</span>
                      <span>{e.size} B</span>
                      <span>{e.sha256.slice(0, 12)}…</span>
                    </div>
                  ))}
                </div>
              </Block>
              <Block icon={Server} title="The blockchain knows" tone="cyan">
                <ul className="space-y-1.5">
                  <li>
                    Your account <span className="mono text-[11px] text-ink-300">{account.address.slice(0, 16)}…</span>
                  </li>
                  <li>
                    Your public signing key (ML-DSA-87) <TxLink hash={reg.pqTx} label="registration tx" />
                  </li>
                  <li>
                    Your public encryption key (ML-KEM-1024 #{kemIndex}) <TxLink hash={reg.kemTx} label="registration tx" />
                  </li>
                  <li>Your earnings totals{chain ? `: ${(Number(chain.lifetimeEarned) / 1e15).toFixed(2)} mQOR earned` : ""}</li>
                  <li className="text-emerald-300">Not your interests. Not which ads you watched.</li>
                </ul>
              </Block>
              <Block icon={EyeOff} title="Your profile's only trace" tone="emerald">
                <p>A salted hash of your profile, kept on this device and shown only if an advertiser disputes a payout:</p>
                <div className="mono mt-2 break-all rounded-xl bg-black/30 p-2 text-[11px] text-ink-300">{commitments[0]?.commitment ?? "created after your first view"}</div>
              </Block>
              <Block icon={Lock} title="Everything this device sent" tone="amber">
                <p className="mb-2">Live log of outgoing requests (destination and size, never contents). Your profile is not in any of them.</p>
                <div className="max-h-56 space-y-1 overflow-y-auto">
                  {net.slice(0, 40).map((e, k) => (
                    <div key={k} className="flex items-center gap-2 text-[11px]">
                      <span className="mono w-10 text-ink-400">{e.method}</span>
                      <span className="flex-1 truncate text-ink-300">{e.what}</span>
                      <span className="mono text-ink-400">{e.bytesOut ? `${(e.bytesOut / 1024).toFixed(1)}K` : "—"}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-ink-400">Local encrypted vault: {(vaultBytes("viewer") / 1024).toFixed(1)} KB on this device.</p>
              </Block>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Block({ icon: Icon, title, children, tone }: { icon: typeof Eye; title: string; children: React.ReactNode; tone: "violet" | "cyan" | "emerald" | "amber" }) {
  const colors = { violet: "text-violet-300 bg-violet-400/10", cyan: "text-cyan-300 bg-cyan-400/10", emerald: "text-emerald-300 bg-emerald-400/10", amber: "text-amber-300 bg-amber-400/10" };
  return (
    <div className="card p-4 text-sm text-ink-300">
      <div className="mb-2 flex items-center gap-2 font-bold text-white">
        <span className={`grid h-7 w-7 place-items-center rounded-lg ${colors[tone]}`}>
          <Icon size={15} />
        </span>
        {title}
      </div>
      {children}
    </div>
  );
}
