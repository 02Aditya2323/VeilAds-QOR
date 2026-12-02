import { motion, AnimatePresence } from "motion/react";
import { ExternalLink, Loader2, ShieldCheck } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { explorer } from "../lib/api";

export function Logo({ size = 28, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
        <defs>
          <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#8b5cf6" />
            <stop offset="0.5" stopColor="#6366f1" />
            <stop offset="1" stopColor="#22d3ee" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="60" height="60" rx="18" fill="url(#lg)" />
        <path d="M18 22 L32 44 L46 22" fill="none" stroke="white" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M14 18 Q32 30 50 18" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {wordmark && (
        <span className="font-black tracking-tight text-white" style={{ fontSize: size * 0.72 }}>
          Veil<span className="text-veil">Ads</span>
        </span>
      )}
    </span>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} />;
}

export function TxLink({ hash, label }: { hash?: string; label?: string }) {
  if (!hash) return null;
  return (
    <a href={explorer(hash)} target="_blank" rel="noreferrer" className="mono inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-cyan-200">
      {label ?? `${hash.slice(0, 8)}…${hash.slice(-6)}`}
      <ExternalLink size={12} />
    </a>
  );
}

export function Sheet({ open, onClose, children, title }: { open: boolean; onClose: () => void; children: ReactNode; title?: string }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="absolute inset-0 z-50 flex items-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/60" onClick={onClose} />
          <motion.div
            className="relative max-h-[88%] w-full overflow-y-auto rounded-t-[32px] border-t border-white/10 bg-ink-900 p-6 pb-10"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
          >
            <div className="mx-auto mb-4 h-1.5 w-12 rounded-full bg-white/15" />
            {title && <h3 className="mb-4 text-xl font-bold text-white">{title}</h3>}
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function PrivateBadge({ text = "Only on this device" }: { text?: string }) {
  return (
    <span className="chip bg-emerald-400/10 text-emerald-300 ring-1 ring-emerald-400/25">
      <ShieldCheck size={13} /> {text}
    </span>
  );
}

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function Countdown({ to }: { to: number }) {
  const now = useNow(500);
  const left = Math.max(0, Math.ceil(to - now / 1000));
  return (
    <span className="mono tabular-nums">
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}
    </span>
  );
}

export function Toast({ msg, onDone }: { msg: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(onDone, 3500);
    return () => clearTimeout(t);
  }, [msg, onDone]);
  return (
    <AnimatePresence>
      {msg && (
        <motion.div
          className="glass absolute left-1/2 top-16 z-[60] w-[88%] -translate-x-1/2 rounded-2xl px-4 py-3 text-center text-sm text-white"
          initial={{ y: -20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -20, opacity: 0 }}
        >
          {msg}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Confetti({ fire }: { fire: number }) {
  const [bits, setBits] = useState<{ id: number; x: number; c: string; r: number; d: number }[]>([]);
  useEffect(() => {
    if (!fire) return;
    const colors = ["#8b5cf6", "#22d3ee", "#fbbf24", "#34d399", "#fb7185", "#ffffff"];
    setBits(Array.from({ length: 48 }, (_, i) => ({ id: fire * 100 + i, x: Math.random() * 100, c: colors[i % colors.length], r: Math.random() * 360, d: 0.8 + Math.random() * 1.2 })));
    const t = setTimeout(() => setBits([]), 2600);
    return () => clearTimeout(t);
  }, [fire]);
  return (
    <div className="pointer-events-none absolute inset-0 z-[70] overflow-hidden">
      {bits.map((b) => (
        <motion.span
          key={b.id}
          className="absolute top-[-10px] h-3 w-2 rounded-sm"
          style={{ left: `${b.x}%`, background: b.c }}
          initial={{ y: -20, rotate: b.r, opacity: 1 }}
          animate={{ y: 900, rotate: b.r + 540, opacity: 0.9 }}
          transition={{ duration: b.d + 1, ease: "easeIn" }}
        />
      ))}
    </div>
  );
}

export function Stat({ label, value, sub, accent }: { label: string; value: ReactNode; sub?: ReactNode; accent?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium uppercase tracking-wider text-ink-400">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums text-white ${accent ?? ""}`}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-400">{sub}</div>}
    </div>
  );
}
