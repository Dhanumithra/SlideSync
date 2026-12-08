import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import RoomJoinView from "./components/RoomJoinView";
import { generateRoomId, isValidRoomId, sanitizeRoomId } from "./utils/coordinates";

const HostStage = lazy(() => import("./components/HostStage"));
const MobileController = lazy(() => import("./components/MobileController"));

function readRouteFromLocation() {
  const params = new URLSearchParams(window.location.search);
  const roleParam = params.get("role");
  const rawRoom = params.get("room") || "";
  const cleanRoom = sanitizeRoomId(rawRoom);

  if (roleParam === "controller") {
    return {
      role: isValidRoomId(cleanRoom) ? "controller" : "join",
      roomId: isValidRoomId(cleanRoom) ? cleanRoom : "",
      needsUrlSync: false,
    };
  }

  const hasValidRoom = isValidRoomId(cleanRoom);
  return {
    role: "laptop",
    roomId: hasValidRoom ? cleanRoom : generateRoomId(),
    needsUrlSync: !hasValidRoom,
  };
}

export default function App() {
  const [route, setRoute] = useState(() => readRouteFromLocation());

  const updateUrlAndRoute = useCallback((nextRole, nextRoomId) => {
    const url = new URL(window.location.href);
    if (nextRole === "controller" && nextRoomId) {
      url.searchParams.set("room", nextRoomId);
      url.searchParams.set("role", "controller");
    } else if (nextRole === "join") {
      url.searchParams.set("role", "controller");
      url.searchParams.delete("room");
    } else {
      url.searchParams.delete("role");
      if (nextRoomId) {
        url.searchParams.set("room", nextRoomId);
      }
    }
    window.history.replaceState({}, "", url.toString());
    setRoute({ role: nextRole, roomId: nextRoomId, needsUrlSync: false });
  }, []);

  useEffect(() => {
    if (route.role === "laptop" && route.needsUrlSync && route.roomId) {
      const url = new URL(window.location.href);
      url.searchParams.set("room", route.roomId);
      window.history.replaceState({}, "", url.toString());
    }
  }, [route.role, route.needsUrlSync, route.roomId]);

  if (route.role === "controller" && route.roomId) {
    return (
      <Suspense fallback={<LoadingFallback label="Loading Controller..." />}>
        <MobileController
          roomId={route.roomId}
          onSwitchRole={() => updateUrlAndRoute("join", "")}
        />
      </Suspense>
    );
  }

  if (route.role === "join") {
    return (
      <RoomJoinView
        initialRoom={route.roomId}
        onJoinRoom={(code) => updateUrlAndRoute("controller", code)}
        onHostLaptop={() => updateUrlAndRoute("laptop", generateRoomId())}
      />
    );
  }

  return (
    <Suspense fallback={<LoadingFallback label="Loading Studio..." />}>
      <HostStage
        roomId={route.roomId}
        onNewRoom={() => updateUrlAndRoute("laptop", generateRoomId())}
        onSwitchToJoin={() => updateUrlAndRoute("join", "")}
      />
    </Suspense>
  );
}

function LoadingFallback({ label }) {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-[#0B0D12] text-sm text-zinc-300">
      <div className="rounded-xl border border-zinc-800 bg-[#161A23] px-5 py-3 shadow-lg">
        {label}
      </div>
    </main>
  );
}
