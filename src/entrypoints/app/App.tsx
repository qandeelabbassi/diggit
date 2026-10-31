import { Button } from '@/components/ui/button';

export default function App() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4">
      <h1 className="text-base font-semibold">Diggit</h1>
      {/* Plan 01-02 wires this button to the Dexie seed. */}
      <Button>Load sample library</Button>
    </main>
  );
}
