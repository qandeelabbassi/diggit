import { useLiveQuery } from 'dexie-react-hooks';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { db } from '@/db/db';
import { removeDemo } from '@/db/items';
import { notify } from '@/lib/notify';

export interface DemoSwitchProps {
  /** Turning on behaves exactly like `Load sample library` (the standard library). */
  onTurnOn(): void;
  /** Called after the demo items are gone, so the page can clear its query. */
  onRemoved(): void;
  onFailure(): void;
  /** True while a library is being seeded: the switch cannot be flipped twice. */
  disabled: boolean;
}

/** `Demo library`: checked means demo items exist in the database. */
export function DemoSwitch({ onTurnOn, onRemoved, onFailure, disabled }: DemoSwitchProps) {
  const demoCount = useLiveQuery(() => db.items.where('isDemo').equals(1).count());

  async function turnOff() {
    try {
      await removeDemo();
    } catch {
      onFailure();
      return;
    }
    onRemoved();
    notify('Sample library removed');
  }

  return (
    <div className="flex items-center gap-2">
      <Switch
        id="demo-library"
        checked={(demoCount ?? 0) > 0}
        disabled={disabled || demoCount === undefined}
        onCheckedChange={(next) => {
          if (next) onTurnOn();
          else void turnOff();
        }}
      />
      <Label htmlFor="demo-library" className="text-sm">
        Demo library
      </Label>
    </div>
  );
}
