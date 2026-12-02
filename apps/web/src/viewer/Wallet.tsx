import { motion } from "motion/react";
import { ArrowUpRight, CheckCircle2, Clock, Lock, ShieldCheck, Sparkles } from "lucide-react";
import { useState } from "react";
import { formatMqor } from "@veilads/core";
import { Confetti, Countdown, Spinner, TxLink, useNow } from "../components/ui";
import { cashOut, refreshChain, viewer } from "../lib/viewer";

export function Wallet() {
  const chain = viewer.use((s) => s.chain);
  const history = viewer.use((s) => s.history);
  const claims = viewer.use((s) => s.claims);
  const session = viewer.use((s) => s.sessionEarned);
  const att = viewer.use((s) => s.attention);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ txhash: string; amount: bigint } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fire, setFire] = useState(0);
  const now = useNow(1000);

  const views = history.filter((h) => h.kind === "view");
  const verified = views.filter((h) => h.verified);
  const unsettled = verified.filter((h) => !h.txhash).reduce((s, h) => s + BigInt(h.credit ?? "0"), 0n);
  const claimable = chain?.claimable ?? 0n;
  const pending = chain?.pending ?? 0n;
  const bond = chain?.bond ?? 0n;
  const bondTarget = chain?.bondTarget ?? 2n * 10n ** 15n;
  const cap = chain?.dailyCap ?? 300n * 10n ** 15n;
  const today = chain?.earnedToday ?? 0n;
  const bondReleaseAt = chain && chain.bondSince ? chain.bondSince + chain.bondReleaseDelay : 0;

  const onCash = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await cashOut();
      setDone(r);
      setFire((f) => f + 1);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative h-full overflow-y-auto bg-ink-950 px-5 pb-28 pt-12">
      <Confetti fire={fire} />
      <div className="text-sm font-medium text-ink-400">Ready to cash out</div>
      <div className="mt-1 flex items-end gap-2">
        <motion.span key={claimable.toString()} initial={{ scale: 1.08 }} animate={{ scale: 1 }} className="text-5xl font-black tabular-nums text-white">
          {formatMqor(claimable, 2)}
        </motion.span>
        <span className="mb-1.5 text-lg font-bold text-ink-300">mQOR</span>
      </div>
      <div className="text-xs text-ink-400">1 mQOR = 0.001 QOR · paid in native QOR</div>

      <button className="btn-primary mt-5 w-full py-4 text-lg" disabled={busy || claimable === 0n} onClick={onCash}>
        {busy ? (
          <>
            <Spinner className="h-5 w-5" /> Signing with your post-quantum key…
          </>
        ) : (
          <>
            <ArrowUpRight size={20} /> Cash out {claimable > 0n ? `${formatMqor(claimable, 2)} mQOR` : ""}
          </>
        )}
      </button>
      {done && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-3 rounded-2xl bg-emerald-400/10 p-4 text-sm text-emerald-200 ring-1 ring-emerald-300/25">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 size={18} /> Sent {formatMqor(done.amount, 2)} mQOR to your account
          </div>
          <div className="mt-1 text-emerald-200/80">
            Authorised by your ML-DSA-87 signature, checked on chain by pqcVerify. The relayer paid the gas. <TxLink hash={done.txhash} />
          </div>
        </motion.div>
      )}
      {err && <div className="mt-3 rounded-2xl bg-rose-400/10 p-3 text-sm text-rose-200">{err}</div>}

      <div className="mt-6 grid grid-cols-2 gap-3">
        <div className="card p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-400">
            <Clock size={13} /> Pending
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-white">{formatMqor(pending + unsettled, 2)}</div>
          <div className="text-xs text-ink-400">
            {chain?.nextUnlockAt ? (
              <>
                unlocks in <Countdown to={chain.nextUnlockAt} />
              </>
            ) : unsettled > 0n ? (
              "settling in the next batch…"
            ) : (
              "nothing waiting"
            )}
          </div>
        </div>
        <div className="card p-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-ink-400">
            <Sparkles size={13} /> This session
          </div>
          <div className="mt-1 text-2xl font-black tabular-nums text-earn">{formatMqor(session, 2)}</div>
          <div className="text-xs text-ink-400">
            {verified.length} verified views · {(att.multiplierBps / 10_000).toFixed(2)}×
          </div>
        </div>
      </div>

      <div className="card mt-3 p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 font-bold text-white">
            <Lock size={16} className="text-violet-300" /> Earnings bond
          </div>
          <span className="mono text-sm text-ink-300">
            {formatMqor(bond, 2)} / {formatMqor(bondTarget, 1)}
          </span>
        </div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-white/[0.07]">
          <motion.div className="h-full rounded-full bg-veil" animate={{ width: `${Math.min(100, Number((bond * 100n) / (bondTarget || 1n)))}%` }} />
        </div>
        <p className="mt-2 text-xs text-ink-400">
          {chain?.bondReleased
            ? "Released: you've earned your way in."
            : bondReleaseAt
              ? (
                  <>
                    Half of your first earnings build a refundable bond. No deposit needed. Refunded in{" "}
                    {bondReleaseAt > now / 1000 ? <Countdown to={bondReleaseAt} /> : "a moment"} of good standing.
                  </>
                )
              : "Half of your first earnings build a small refundable bond. It keeps bot farms out without asking you to deposit anything."}
        </p>
      </div>

      <div className="card mt-3 p-5">
        <div className="flex items-center justify-between">
          <div className="font-bold text-white">Daily cap</div>
          <span className="mono text-sm text-ink-300">
            {formatMqor(today, 1)} / {formatMqor(cap, 0)} mQOR
          </span>
        </div>
        <div className="mt-3 h-3 overflow-hidden rounded-full bg-white/[0.07]">
          <div className="h-full rounded-full bg-earn" style={{ width: `${Math.min(100, Number((today * 100n) / (cap || 1n)))}%` }} />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-3 text-center">
        <Mini label="lifetime" value={`${formatMqor(chain?.lifetimeEarned ?? 0n, 1)}`} />
        <Mini label="cashed out" value={`${formatMqor(chain?.lifetimeClaimed ?? 0n, 1)}`} />
        <Mini label="best streak" value={String(att.bestStreak)} />
      </div>

      <h3 className="mt-8 mb-3 font-bold text-white">Activity</h3>
      <div className="space-y-2">
        {claims.map((c) => (
          <div key={c.txhash} className="card flex items-center gap-3 p-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-earn text-ink-950">
              <ArrowUpRight size={18} />
            </div>
            <div className="flex-1 text-sm">
              <div className="font-semibold text-white">Cashed out {formatMqor(BigInt(c.amount), 2)} mQOR</div>
              <TxLink hash={c.txhash} />
            </div>
          </div>
        ))}
        {views.slice(0, 25).map((h) => (
          <div key={h.receiptId} className="card flex items-center gap-3 p-3">
            <div className="grid h-9 w-9 place-items-center rounded-xl text-sm font-black text-white" style={{ background: h.color ?? "#444" }}>
              {h.brand?.[0] ?? "?"}
            </div>
            <div className="min-w-0 flex-1 text-sm">
              <div className="truncate font-semibold text-white">{h.brand}</div>
              <div className="text-xs text-ink-400">
                {h.verified ? (h.txhash ? <>settled in epoch {h.epoch} · <TxLink hash={h.txhash} label="batch tx" /></> : "verified · waiting for the next batch") : h.reasons?.[0] ?? "not verified"}
              </div>
            </div>
            <div className={`text-sm font-bold tabular-nums ${h.verified ? "text-earn" : "text-ink-400"}`}>{h.verified ? `+${formatMqor(BigInt(h.credit ?? "0"), 2)}` : "—"}</div>
          </div>
        ))}
        {!views.length && !claims.length && <div className="text-sm text-ink-400">Watch an ad to start earning.</div>}
      </div>
      <button className="mt-6 flex w-full items-center justify-center gap-2 text-xs text-ink-400" onClick={() => void refreshChain()}>
        <ShieldCheck size={13} /> balances read from the VeilAds contract on qorechain-diana
      </button>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-3">
      <div className="text-lg font-black tabular-nums text-white">{value}</div>
      <div className="text-[11px] text-ink-400">{label}</div>
    </div>
  );
}
