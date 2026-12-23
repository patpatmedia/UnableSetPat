/**
 * Text, der im Probemodus per Klick bearbeitbar wird. Außerhalb des
 * Probemodus wird nur `children` gezeigt (oder nichts, wenn der Text leer ist).
 * Enter speichert (bei mehrzeilig: ⌘/Strg+Enter), Esc bricht ab, Klick
 * daneben speichert.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

export function InlineEdit({
  value,
  editable,
  onSave,
  placeholder,
  chipLabel,
  multiline = false,
  className = '',
  inputClassName = '',
  testId,
  onOpen,
  onClose,
  children,
}: {
  value: string;
  editable: boolean;
  onSave: (value: string) => void;
  /** Beschreibung des Felds (Tooltip des leeren Chips). */
  placeholder: string;
  /** Kurzer Text des leeren Chips („+ Ending"); sonst `placeholder`. */
  chipLabel?: string;
  multiline?: boolean;
  className?: string;
  inputClassName?: string;
  testId?: string;
  /** Editor opened (e.g. bind the save target to what was clicked). */
  onOpen?: () => void;
  /** Editor closed (after save, blur or Esc). */
  onClose?: () => void;
  /** Normale Darstellung des Textes (ohne Probemodus identisch). */
  children?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const fieldRef = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  // Enter/Esc beenden die Bearbeitung — ein Blur direkt danach darf nicht nochmal speichern
  const finished = useRef(false);
  // Wert beim Öffnen: der angezeigte Wert kann sich ändern, während getippt wird
  // (Playback läuft weiter) — verglichen wird mit dem, was man bearbeitet hat
  const initial = useRef(value);

  // Probemodus aus oder Ansicht gesperrt: eine offene Bearbeitung zählt nicht mehr
  const isEditing = editing && editable;

  useEffect(() => {
    if (isEditing) {
      fieldRef.current?.focus();
      fieldRef.current?.select();
    }
  }, [isEditing]);

  if (!editable) return value ? <>{children}</> : null;

  const commit = () => {
    if (finished.current) return;
    finished.current = true;
    setEditing(false);
    if (draft.trim() !== initial.current.trim()) onSave(draft);
    onClose?.();
  };
  function open() {
    finished.current = false;
    initial.current = value;
    setDraft(value);
    setEditing(true);
    onOpen?.();
  }
  const cancel = () => {
    finished.current = true;
    setDraft(initial.current);
    setEditing(false);
    onClose?.();
  };

  if (isEditing) {
    const shared = {
      ref: fieldRef,
      value: draft,
      'data-testid': testId ? `${testId}-input` : undefined,
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement & HTMLInputElement>) => setDraft(event.target.value),
      onBlur: commit,
      onKeyDown: (event: React.KeyboardEvent) => {
        // Shortcuts (Leertaste = Play …) nicht auslösen, solange getippt wird
        event.stopPropagation();
        if (event.key === 'Escape') cancel();
        else if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          commit();
        }
      },
      className: `w-full rounded-lg border border-stage-accent bg-stage-surface-2 p-2 text-stage-text ${inputClassName}`,
    };
    return (
      // Im Editor immer volle Breite (auch in einer Chip-Zeile, siehe unten)
      <div className={`w-full basis-full ${className}`}>
        {multiline ? <textarea rows={3} {...shared} /> : <input {...shared} />}
        <p className="mt-1 text-[11px] text-stage-muted">
          {multiline ? '⌘/Strg+Enter speichern' : 'Enter speichern'} · Esc abbrechen · leer = löschen
        </p>
      </div>
    );
  }

  // Leer: kompakter Chip statt einer ganzen Zeile — mehrere leere Felder
  // passen so nebeneinander (Probemodus, Platz für die Transport-Leiste)
  if (!value) {
    return (
      <button
        type="button"
        data-testid={testId}
        onClick={open}
        title={`${placeholder} – klicken zum Bearbeiten (Probemodus)`}
        className="inline-block w-auto max-w-full truncate rounded-md border border-dashed border-stage-border px-2 py-0.5 text-left text-sm font-normal text-stage-muted/60 hover:border-stage-accent/60 hover:text-stage-accent"
      >
        + {chipLabel ?? placeholder}
      </button>
    );
  }

  // Außenabstand kommt hier von `className` — der des Inhalts käme sonst doppelt dazu
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={open}
      title="Klicken zum Bearbeiten (Probemodus)"
      className={`group block w-full rounded-lg border border-dashed border-transparent text-left hover:border-stage-accent/60 [&>*]:mt-0 ${className}`}
    >
      {children}
    </button>
  );
}
