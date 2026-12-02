import { motion } from "motion/react";
import { Coins, EyeOff, Lock, Sparkles } from "lucide-react";
import { useState } from "react";
import { Logo, Sheet } from "../components/ui";
import { createVault, restoreVault } from "../lib/viewer";
import { isValidMnemonic } from "@veilads/core";

export function Welcome({ judge }: { judge: boolean }) {
  const [restore, setRestore] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const points = [
    { icon: Coins, title: "Earn QOR for ads you actually watch", body: "Every verified view pays you. Cash out anytime." },
    { icon: EyeOff, title: "Your interests never leave this phone", body: "The ad auction runs right here, on your device." },
    { icon: Lock, title: "Post-quantum sealed", body: "Offers reach you encrypted with ML-KEM-1024." },
  ];
  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-ink-950 px-7 pb-8 pt-14">
      <div className="pointer-events-none absolute -left-24 -top-24 h-80 w-80 rounded-full bg-violet-600/30 blur-3xl" />
      <div className="pointer-events-none absolute -right-24 top-40 h-72 w-72 rounded-full bg-cyan-500/20 blur-3xl" />
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="relative">
        <Logo size={34} />
        {judge && <span className="chip ml-3 bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30">Judge mode</span>}
      </motion.div>
      <motion.h1
        className="relative mt-10 text-[2.6rem] font-black leading-[1.05] tracking-tight text-white"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.08 }}
      >
        Get paid for your attention.
        <br />
        <span className="text-veil">Never profiled.</span>
      </motion.h1>
      <div className="relative mt-8 space-y-4">
        {points.map((p, i) => (
          <motion.div key={p.title} className="flex gap-4" initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.18 + i * 0.08 }}>
            <div className="glass-light grid h-11 w-11 shrink-0 place-items-center rounded-2xl">
              <p.icon size={20} className="text-veil-300" />
            </div>
            <div>
              <div className="font-semibold text-white">{p.title}</div>
              <div className="text-sm text-ink-400">{p.body}</div>
            </div>
          </motion.div>
        ))}
      </div>
      <div className="relative mt-auto space-y-3">
        <motion.button
          className="btn-primary w-full py-4 text-lg"
          whileTap={{ scale: 0.97 }}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            await createVault(judge);
          }}
        >
          <Sparkles size={20} /> Create my private vault
        </motion.button>
        <button className="w-full py-2 text-sm text-ink-400 hover:text-ink-200" onClick={() => setRestore(true)}>
          I already have a secret phrase
        </button>
        <p className="text-center text-[11px] leading-relaxed text-ink-400/80">
          One tap. No wallet, no email, no fees: your keys are made on this device.
        </p>
      </div>
      <Sheet open={restore} onClose={() => setRestore(false)} title="Restore your vault">
        <textarea
          className="h-32 w-full rounded-2xl border border-white/10 bg-ink-800 p-4 text-white outline-none focus:border-violet-400"
          placeholder="24 words, separated by spaces"
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
        />
        <button className="btn-primary mt-4 w-full" disabled={!isValidMnemonic(phrase)} onClick={() => restoreVault(phrase)}>
          Restore
        </button>
      </Sheet>
    </div>
  );
}
