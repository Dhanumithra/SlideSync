import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import RoomJoinView from "./components/RoomJoinView";
import { generateRoomId, isValidRoomId, sanitizeRoomId } from "./utils/coordinates";

const LaptopView = lazy(() => import("./components/LaptopView"));
const PhoneController = lazy(() => import("./components/PhoneController"));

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

  // Persist generated room ID into the URL so refreshing the laptop tab keeps the paired room
  useEffect(() => {
    if (route.role === "laptop" && route.needsUrlSync && route.roomId) {
      const url = new URL(window.location.href);
      url.searchParams.set("room", route.roomId);
      window.history.replaceState({}, "", url.toString());
    }
  }, [route.role, route.needsUrlSync, route.roomId]);

  if (route.role === "controller" && route.roomId) {
    return (
      <Suspense fallback={<LoadingFallback label="Loading Phone Controller..." />}>
        <PhoneController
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
    <Suspense fallback={<LoadingFallback label="Loading Presenter Stage..." />}>
      <LaptopView
        roomId={route.roomId}
        onSwitchToJoin={() => updateUrlAndRoute("join", "")}
        onNewRoom={() => updateUrlAndRoute("laptop", generateRoomId())}
      />
    </Suspense>
  );
}

function LoadingFallback({ label }) {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-slate-950 text-sm text-slate-300">
      <div className="rounded-xl border border-slate-800 bg-slate-900 px-5 py-3 shadow-lg">
        {label}
      </div>
    </main>
  );
}
