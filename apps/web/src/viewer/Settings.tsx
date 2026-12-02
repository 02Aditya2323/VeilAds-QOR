import { BookOpen, ChevronRight, Copy, KeyRound, Puzzle, RotateCw, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { PrivateBadge, Sheet, Spinner, TxLink } from "../components/ui";
import { rotateKeys, viewer } from "../lib/viewer";
import { HowItWorks } from "./HowItWorks";

export function Settings() {
  const account = viewer.use((s) => s.account);
  const mnemonic = viewer.use((s) => s.mnemonic);
  const kemIndex = viewer.use((s) => s.kemIndex);
  const [phrase, setPhrase] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [how, setHow] = useState(false);
  const [rot, setRot] = useState<{ busy: boolean; tx?: string; err?: string }>({ busy: false });
  const [ext, setExt] = useState(false);
  return (
    <div className="h-full overflow-y-auto bg-ink-950 px-5 pb-28 pt-12">
      <h1 className="text-3xl font-black text-white">Settings</h1>
      <div className="card mt-5 p-4">
        <div className="text-xs text-ink-400">Your account</div>
        <div className="mono mt-1 break-all text-sm text-white">{account?.address}</div>
        <div className="mt-2">
          <PrivateBadge text="Keys made on this device" />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        <Row icon={KeyRound} title="Back up secret phrase" sub="24 words restore your keys and earnings" onClick={() => setPhrase(true)} />
        <Row icon={RotateCw} title="Rotate encryption key" sub={`ML-KEM-1024 key #${kemIndex}. Advertisers re-seal to the new one.`} onClick={async () => {
          setRot({ busy: true });
          try {
            setRot({ busy: false, tx: await rotateKeys() });
          } catch (e) {
            setRot({ busy: false, err: (e as Error).message });
          }
        }} right={rot.busy ? <Spinner className="h-4 w-4" /> : undefined} />
        {rot.tx && <div className="px-2 text-xs text-emerald-300">Rotated. Old offers still open with key #{kemIndex - 1}. <TxLink hash={rot.tx} /></div>}
        {rot.err && <div className="px-2 text-xs text-rose-300">{rot.err}</div>}
        <Row icon={Puzzle} title="Boost my matches" sub="Optional browser extension: local history → topics" onClick={() => setExt(true)} />
        <Row icon={BookOpen} title="How this works" sub="Keys, sealed envelopes and signatures" onClick={() => setHow(true)} />
      </div>
      <Sheet open={phrase} onClose={() => { setPhrase(false); setReveal(false); }} title="Your secret phrase">
        <p className="text-sm text-ink-300">Anyone with these words controls your earnings. Write them down; never share them.</p>
        <div className={`mt-4 grid grid-cols-3 gap-2 ${reveal ? "" : "blur-md select-none"}`}>
          {mnemonic.split(" ").map((w, i) => (
            <div key={i} className="rounded-xl bg-ink-800 px-2 py-1.5 text-sm text-white">
              <span className="mr-1 text-ink-400">{i + 1}</span>
              {w}
            </div>
          ))}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button className="btn-ghost" onClick={() => setReveal((r) => !r)}>{reveal ? "Hide" : "Reveal"}</button>
          <button className="btn-ghost" onClick={() => void navigator.clipboard.writeText(mnemonic)}>
            <Copy size={16} /> Copy
          </button>
        </div>
      </Sheet>
      <Sheet open={ext} onClose={() => setExt(false)} title="Boost my matches">
        <p className="text-sm text-ink-300">
          An optional browser extension turns your browsing history into topic scores <b className="text-white">locally</b> and merges them into this vault. URLs never leave
          your browser. Strictly opt-in.
        </p>
        <div className="card mt-4 flex items-center gap-3 p-4">
          <ShieldCheck className="text-emerald-300" />
          <div className="text-sm text-ink-300">Install it from the <span className="mono text-white">extension/</span> folder of the VeilAds repo (Load unpacked), then open this page again.</div>
        </div>
      </Sheet>
      <Sheet open={how} onClose={() => setHow(false)} title="How this works">
        <HowItWorks />
      </Sheet>
    </div>
  );
}

function Row({ icon: Icon, title, sub, onClick, right }: { icon: typeof KeyRound; title: string; sub: string; onClick: () => void; right?: React.ReactNode }) {
  return (
    <button onClick={onClick} className="card flex w-full items-center gap-3 p-4 text-left">
      <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/[0.06] text-veil-300">
        <Icon size={19} />
      </span>
      <span className="flex-1">
        <span className="block font-semibold text-white">{title}</span>
        <span className="block text-xs text-ink-400">{sub}</span>
      </span>
      {right ?? <ChevronRight size={18} className="text-ink-400" />}
    </button>
  );
}
