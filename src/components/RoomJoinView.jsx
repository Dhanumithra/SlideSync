import { useId, useState } from "react";
import { ArrowRight, Monitor, Smartphone } from "lucide-react";
import { isValidRoomId, sanitizeRoomId } from "../utils/coordinates";

export default function RoomJoinView({ initialRoom = "", onJoinRoom, onHostLaptop }) {
  const [rawCode, setRawCode] = useState(initialRoom);
  const [error, setError] = useState("");
  const inputId = useId();
  const errorId = useId();

  const handleSubmit = (e) => {
    e.preventDefault();
    const clean = sanitizeRoomId(rawCode);
    if (!isValidRoomId(clean)) {
      setError("Enter a valid 5-character room code.");
      return;
    }
    setError("");
    onJoinRoom(clean);
  };

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">SlideSync Controller</h1>
            <p className="text-xs text-slate-400">Enter the room code shown on the stage.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate-300">
              Room Code
            </label>
            <input
              id={inputId}
              type="text"
              autoFocus
              inputMode="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={12}
              value={rawCode}
              onChange={(e) => {
                setRawCode(e.target.value);
                if (error) setError("");
              }}
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? errorId : undefined}
              placeholder="k9m4x"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 font-mono text-lg tracking-widest text-white placeholder:text-slate-600 focus:border-emerald-400 focus:outline-none"
            />
            {error && (
              <p id={errorId} role="alert" className="mt-1.5 text-xs text-red-400">
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <span>Connect</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <div className="mt-5 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={onHostLaptop}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
          >
            <Monitor className="h-4 w-4" aria-hidden="true" />
            <span>Open Presenter Stage</span>
          </button>
        </div>
      </div>
    </main>
  );
}
