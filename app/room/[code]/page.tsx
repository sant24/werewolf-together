import { Suspense } from "react";
import RoomClient from "./room-client";
 
export default function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen flex-1 items-center justify-center bg-neutral-950 text-neutral-400">
          Loading…
        </main>
      }
    >
      <Room params={params} />
    </Suspense>
  );
}
 
async function Room({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <RoomClient code={code.toUpperCase()} />;
}
 