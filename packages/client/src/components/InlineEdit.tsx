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
  /** Erscheint nur im Probemodus, wenn noch kein Text da ist. */
  placeholder: string;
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
      <div className={className}>
        {multiline ? <textarea rows={3} {...shared} /> : <input {...shared} />}
        <p className="mt-1 text-[11px] text-stage-muted">
          {multiline ? '⌘/Strg+Enter speichern' : 'Enter speichern'} · Esc abbrechen · leer = löschen
        </p>
      </div>
    );
  }

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={() => {
        finished.current = false;
        initial.current = value;
        setDraft(value);
        setEditing(true);
        onOpen?.();
      }}
      title="Klicken zum Bearbeiten (Probemodus)"
      className={`group block w-full rounded-lg border border-dashed border-transparent text-left hover:border-stage-accent/60 ${className}`}
    >
      {value ? (
        children
      ) : (
        <span className="text-base font-normal text-stage-muted/40 group-hover:text-stage-accent">+ {placeholder}</span>
      )}
    </button>
  );
}
