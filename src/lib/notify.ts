import { toast } from '@/components/ui/toast';

/** Shows one toast, replacing whichever is visible, so rapid actions never stack toasts. */
export function notify(title: string): void {
  toast.close();
  toast.add({ title });
}
