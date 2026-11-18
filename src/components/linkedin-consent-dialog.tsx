import { useRef } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/** The five notice statements, in the fixed order the 04-UI-SPEC consent dialog gives them. */
export const LINKEDIN_NOTICE = [
  "LinkedIn's terms don't allow automated access.",
  'LinkedIn may restrict accounts it believes are automated.',
  'Diggit only reads your saved posts, slowly, when you ask.',
  'It reads them in a small LinkedIn window, where it clicks only the "Show more results" button to load more.',
  'You can turn it off any time.',
] as const;

export interface LinkedInConsentDialogProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  /** Chrome's permission prompt is open: the confirm is disabled and the dialog stays up. */
  waiting: boolean;
  /** The one handler that asks Chrome for linkedin.com access; only the confirm calls it. */
  onConfirm(): void;
}

/**
 * The notice shown before LinkedIn is turned on. It is a plain statement of the facts: the dismiss
 * button takes initial focus, the confirm is the only default-variant button, and neither Esc nor the
 * dismiss button requests anything. The notice always comes before any permission request.
 */
export function LinkedInConsentDialog({ open, onOpenChange, waiting, onConfirm }: LinkedInConsentDialogProps) {
  const keepRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // The Chrome prompt owns the moment: the dialog does not close underneath it.
        if (waiting) return;
        onOpenChange(next);
      }}
    >
      <AlertDialogContent initialFocus={keepRef} className="data-[size=default]:sm:max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>Turn on LinkedIn?</AlertDialogTitle>
          <AlertDialogDescription render={<div />}>
            <p>Please read this first.</p>
            {/* text-left: the dialog header centres its text below the sm breakpoint, which parts the bullets from their lines. */}
            <ul className="mt-2 flex list-disc flex-col gap-1 pl-4 text-left text-sm text-foreground">
              {LINKEDIN_NOTICE.map((statement) => (
                <li key={statement}>{statement}</li>
              ))}
            </ul>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="sm:flex-wrap">
          <AlertDialogCancel ref={keepRef} disabled={waiting}>
            Keep LinkedIn off
          </AlertDialogCancel>
          <AlertDialogAction disabled={waiting} onClick={onConfirm}>
            {waiting ? 'Waiting for Chrome…' : 'I understand, turn on'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
