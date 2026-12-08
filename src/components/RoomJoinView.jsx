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
    <main className="flex min-h-[100dvh] items-center justify-center bg-[#0B0D12] p-4 text-zinc-100">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#161A23] p-6 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400 ring-1 ring-amber-500/30">
            <Smartphone className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">DeckSync Remote</h1>
            <p className="text-xs text-zinc-400">Enter the room code shown on the stage.</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <div>
            <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-zinc-300">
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
              className="w-full rounded-xl border border-zinc-700 bg-[#0B0D12] px-4 py-3 font-mono text-lg tracking-widest text-white placeholder:text-zinc-600 focus:border-amber-400 focus:outline-none"
            />
            {error && (
              <p id={errorId} role="alert" className="mt-1.5 text-xs text-red-400">
                {error}
              </p>
            )}
          </div>

          <button
            type="submit"
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition hover:bg-amber-400"
          >
            <span>Connect</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>

        <div className="mt-5 border-t border-zinc-800 pt-4">
          <button
            type="button"
            onClick={onHostLaptop}
            className="touch-target flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800/80 px-4 py-2.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
          >
            <Monitor className="h-4 w-4" aria-hidden="true" />
            <span>Open Host Studio</span>
          </button>
        </div>
      </div>
    </main>
  );
}
