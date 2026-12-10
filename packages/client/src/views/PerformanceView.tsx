/**
 * Performance-View (Bühne): großer aktueller Song, Section-Fortschritt,
 * Bar/Beat + Beat-Flash, Restzeiten, nächster Song, optional Akkord-Laufband.
 * Bewusst reduziert.
 */

import { useEffect, useReducer, useRef, useState } from 'react';
import {
  afterwardsDue,
  afterwardsForEntry,
  findSongAtBeat,
  isProgramEntry,
  isSongEntry,
  sectionAtBeat,
  songBarBeat,
} from '@unableset/shared';
import {
  resolveEntry,
  selectActiveSetlist,
  selectNextSongEntry,
  selectPlaybackMode,
  selectRemainingBeats,
  selectSongById,
  useAppStore,
} from '../store.js';
import { resolveDisplay, type PlaybackMode } from '../editMode.js';
import { formatBeatsAsDuration, formatTimecode } from '../format.js';
import { SongProgress } from '../components/SongProgress.js';
import { ChordStrip } from '../components/ChordStrip.js';
import { TransportControls } from '../components/TransportControls.js';
import { PerformanceSetlist } from '../components/PerformanceSetlist.js';
import { InlineEdit } from '../components/InlineEdit.js';
import { SectionNoteWithPreview } from '../components/SectionNoteWithPreview.js';
import { setProgramField, setSongOverride } from '../setlistEdit.js';
import {
  NOTE_EDITOR_CLOSED,
  applySectionNote,
  noteEditorReducer,
  saveTarget,
  sectionNoteTarget,
  targetSection,
} from '../noteEditorTarget.js';
import { send } from '../ws.js';
import { announceSong } from '../tts.js';
import { useLivePosition } from '../hooks/useLivePosition.js';
import { useViewportSize } from '../hooks/useViewportSize.js';
import { resolvePerformanceLayout, type PerformanceLayout } from '../performanceLayout.js';

/** Grid of the whole view per setlist layout. */
const LAYOUT_CLASSES: Record<PerformanceLayout, string> = {
  hidden: 'flex flex-col gap-4',
  // Existing behavior: setlist below, from `xl` (1280 px) on as 26rem column right
  default: 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start',
  // iPad landscape (Probemodus, opt-in): narrow compact column right
  sidebar: 'grid grid-cols-[minmax(0,1fr)_15rem] items-start gap-3',
};

/** Bar.beat counter running smoothly between Live's ~100 ms position updates. */
function LiveBarBeat() {
  const position = useLivePosition();
  const songs = useAppStore((s) => s.songs);
  const timeSig = useAppStore((s) => s.transport.timeSig);
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const { bar, beat } = songBarBeat(findSongAtBeat(songs, position), position, timeSig);
  return (
    <div className="flex items-center justify-start gap-3 sm:justify-end">
      <BeatFlash beat={beat} isPlaying={isPlaying} />
      <p className="text-6xl font-bold tabular-nums" data-testid="bar-beat">
        {bar}
        <span className="text-stage-muted">.</span>
        {beat}
      </p>
    </div>
  );
}

function BeatFlash({ beat, isPlaying }: { beat: number; isPlaying: boolean }) {
  const [flash, setFlash] = useState(false);
  const prevBeat = useRef(beat);

  useEffect(() => {
    if (beat !== prevBeat.current) {
      prevBeat.current = beat;
      setFlash(true);
      const timer = setTimeout(() => setFlash(false), 90);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [beat]);

  return (
    <span
      aria-hidden
      className={`inline-block h-4 w-4 rounded-full transition-colors ${
        isPlaying ? (flash ? (beat === 1 ? 'bg-stage-accent' : 'bg-stage-ok') : 'bg-stage-surface-2') : 'bg-stage-surface-2'
      }`}
    />
  );
}

export function PerformanceView() {
  // Kompletten Store-Snapshot abonnieren (stabile Referenz) und abgeleitete
  // Objekte im Render berechnen — Selektoren, die pro Aufruf neue Objekte
  // erzeugen, würden mit useSyncExternalStore endlos re-rendern.
  const state = useAppStore((s) => s);
  // Section-note editor stays bound to the section it was opened on
  const [noteEditor, dispatchNoteEditor] = useReducer(noteEditorReducer, NOTE_EDITOR_CLOSED);
  const transport = state.transport;
  const activeSetlist = selectActiveSetlist(state);
  // Probemodus „Bearbeiten": Anzeige folgt dem lokalen Cursor statt dem Playhead
  const mode = selectPlaybackMode(state);
  const editing = mode === 'edit';
  const view = resolveDisplay(
    mode,
    state.viewCursor,
    {
      entryId: state.engine.currentEntryId,
      songId: transport.currentSongId,
      positionBeats: transport.positionBeats,
    },
    { songs: state.songs, entries: activeSetlist?.entries ?? [] },
  );
  const currentSong = selectSongById(state, view.songId);
  const playingSong = selectSongById(state, transport.currentSongId);
  const currentEntry = activeSetlist?.entries.find((entry) => entry.entryId === view.entryId);
  const resolvedCurrent = currentEntry ? resolveEntry(state, currentEntry) : undefined;
  // Programmpunkt (Begrüßung, Predigt …): wird groß gezeigt, solange er „dran" ist
  const program = isProgramEntry(currentEntry) ? currentEntry : undefined;
  const nextSongEntry = selectNextSongEntry(state, state.engine.currentEntryId);
  const nextEntryTitle = nextSongEntry?.song.title;
  const queuedSong = selectSongById(state, transport.queuedSongId);
  const remainingBeats = selectRemainingBeats(state);
  const ttsEnabled = state.ttsEnabled;
  const viewport = useViewportSize();
  const layout = resolvePerformanceLayout({
    performanceSetlist: state.performanceSetlist,
    rehearsalMode: state.rehearsalMode,
    tabletSetlistSidebar: state.tabletSetlistSidebar,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  });

  const display = program ? undefined : (resolvedCurrent ?? currentSong);
  const afterwards = display
    ? afterwardsForEntry(activeSetlist?.entries ?? [], currentEntry?.entryId, display)
    : undefined;
  // Song mit Setlist-Notizen (Section-Notizen), solange der Eintrag zum laufenden Song passt
  const progressSong =
    resolvedCurrent && currentSong && resolvedCurrent.id === currentSong.id ? resolvedCurrent : currentSong;
  const currentSection = progressSong
    ? sectionAtBeat(progressSong, view.positionBeats)
    : undefined;

  // Probemodus: nur bearbeitbar, was zu einem Eintrag der aktiven Setlist gehört
  const rehearsal = state.rehearsalMode && !state.locked && activeSetlist !== undefined;
  const songEntryId =
    rehearsal && !program && isSongEntry(currentEntry) && resolvedCurrent && display === resolvedCurrent
      ? currentEntry.entryId
      : undefined;
  const canEditSong = songEntryId !== undefined;
  const canEditSection = canEditSong && progressSong === resolvedCurrent && currentSong !== undefined;
  const openTarget = saveTarget(noteEditor);
  // While the editor is open, show it for the section it was opened on (not the one playing now)
  const noteSection = openTarget ? (targetSection(state.songs, openTarget) ?? currentSection) : currentSection;
  const saveSectionNote = (value: string) => {
    const target = saveTarget(noteEditor);
    const updated = target ? applySectionNote(state.setlists, state.songs, target, value) : undefined;
    if (updated) send({ type: 'setlistUpdate', setlist: updated });
  };
  const editSong = (key: 'description' | 'notes' | 'ending' | 'afterwards', value: string) => {
    if (activeSetlist && songEntryId) setSongOverride(activeSetlist, songEntryId, key, value);
  };
  const songRemaining = playingSong && (editing || !program)
    ? Math.max(0, playingSong.startBeat + playingSong.lengthBeats - transport.positionBeats)
    : 0;

  // Vorlesen nur für die echte Position, nicht beim Blättern im Bearbeiten-Modus
  const announced = editing ? undefined : program ? program.title : display?.title;
  useEffect(() => {
    announceSong(announced, ttsEnabled);
  }, [announced, ttsEnabled]);

  return (
    <div className={LAYOUT_CLASSES[layout]} data-testid="performance-view" data-layout={layout}>
    <div className="flex min-w-0 flex-col gap-4">
      {rehearsal ? <ModeSwitch mode={mode} onChange={state.setPlaybackMode} /> : null}
      <section
        className="rounded-2xl border border-stage-border bg-stage-surface p-4 sm:p-6"
        style={display?.color ? { borderColor: display.color } : undefined}
      >
        <div className="flex flex-col-reverse gap-4 sm:flex-row sm:items-start sm:justify-between">
          {program ? (
            <div className="min-w-0 flex-1" data-testid="performance-program">
              <p className="text-sm font-bold uppercase tracking-widest text-stage-warn">Programmpunkt</p>
              <InlineEdit
                value={program.title}
                editable={rehearsal}
                placeholder="Titel"
                inputClassName="text-3xl font-black"
                testId="edit-program-title"
                onSave={(value) => activeSetlist && setProgramField(activeSetlist, program.entryId, 'title', value)}
              >
                <h2 className="text-5xl font-black" data-testid="current-song-title">
                  {program.title || 'Programmpunkt'}
                </h2>
              </InlineEdit>
              <InlineEdit
                value={program.notes ?? ''}
                editable={rehearsal}
                multiline
                placeholder="Notizen zum Programmpunkt"
                className="mt-3"
                inputClassName="text-xl"
                testId="edit-program-notes"
                onSave={(value) => activeSetlist && setProgramField(activeSetlist, program.entryId, 'notes', value)}
              >
                <p
                  className="mt-3 whitespace-pre-line rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-2xl font-semibold"
                  data-testid="performance-program-notes"
                >
                  {program.notes}
                </p>
              </InlineEdit>
              <p className="mt-3 text-lg text-stage-muted" data-testid="performance-program-next">
                {nextSongEntry ? (
                  <>
                    {transport.isPlaying ? 'Danach: ' : 'Play startet: '}
                    <span className="font-semibold text-stage-text">{nextSongEntry.song.title}</span>
                    {nextSongEntry.song.musicalKey ? (
                      <span className="ml-2 font-bold text-stage-accent">{nextSongEntry.song.musicalKey}</span>
                    ) : null}
                  </>
                ) : (
                  'Kein Song mehr in der Setlist'
                )}
              </p>
            </div>
          ) : (
          <div className="min-w-0 flex-1">
            <p className="text-sm uppercase tracking-widest text-stage-muted">
              {editing ? 'Angezeigter Song' : 'Aktueller Song'}
              {canEditSong ? (
                <span className="ml-3 rounded bg-stage-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-accent">
                  {editing ? 'BEARBEITEN · Ableton unverändert' : 'PROBEMODUS · Klick auf Text bearbeitet'}
                </span>
              ) : null}
            </p>
            <h2 className="truncate text-5xl font-black" data-testid="current-song-title">
              {display?.title ?? '–'}
            </h2>
            {canEditSong ? (
              currentSection ? (
                <p className="mt-2 text-lg font-semibold text-stage-accent">{currentSection.name}</p>
              ) : null
            ) : (
              <p className="mt-2 text-lg text-stage-muted">
                {currentSection ? (
                  <>
                    <span className="font-semibold text-stage-accent">{currentSection.name}</span>
                    {display?.description ? ' · ' : null}
                  </>
                ) : null}
                {display?.description ?? ''}
              </p>
            )}
            <SectionNoteWithPreview song={progressSong} positionBeats={transport.positionBeats} isPlaying={transport.isPlaying}>
            {noteSection && (noteSection.note || canEditSection || openTarget) ? (
              <InlineEdit
                value={noteSection.note ?? ''}
                editable={canEditSection || (rehearsal && openTarget !== undefined)}
                multiline
                placeholder={`Notiz nur für diese Section („${noteSection.name}") – erscheint, solange sie läuft`}
                className="mt-3"
                inputClassName="text-xl"
                testId="edit-section-note"
                onOpen={() => {
                  if (activeSetlist && songEntryId && currentSong && currentSection) {
                    dispatchNoteEditor({
                      type: 'open',
                      target: sectionNoteTarget(activeSetlist.id, songEntryId, currentSong, currentSection),
                    });
                  }
                }}
                onClose={() => dispatchNoteEditor({ type: 'close' })}
                onSave={saveSectionNote}
              >
                <p
                  className="mt-3 whitespace-pre-line rounded-xl border-2 border-stage-accent bg-stage-accent/10 px-3 py-2 text-2xl font-semibold"
                  data-testid="performance-section-note"
                >
                  <span className="mr-3 text-sm font-bold uppercase tracking-wider text-stage-accent">
                    {noteSection.name}
                  </span>
                  {noteSection.note}
                </p>
              </InlineEdit>
            ) : null}
            </SectionNoteWithPreview>
            {canEditSong && display?.description ? (
              <InlineEdit
                value={display.description}
                editable
                placeholder="Song-Beschreibung"
                className="mt-1 text-lg text-stage-muted"
                testId="edit-description"
                onSave={(value) => editSong('description', value)}
              >
                <p className="text-lg text-stage-muted">{display.description}</p>
              </InlineEdit>
            ) : null}
            {display?.musicalKey || display?.ending || canEditSong ? (
              <div className="mt-1 flex flex-wrap items-baseline gap-x-4 text-lg">
                {display?.musicalKey ? (
                  <span className="font-bold text-stage-accent">{display.musicalKey}</span>
                ) : null}
                <InlineEdit
                  value={display?.ending ?? ''}
                  editable={canEditSong}
                  placeholder="Ending definieren"
                  className="w-auto min-w-48 flex-1"
                  testId="edit-ending"
                  onSave={(value) => editSong('ending', value)}
                >
                  <span>
                    <span className="font-bold text-stage-warn">ENDING:</span> {display?.ending}
                  </span>
                </InlineEdit>
              </div>
            ) : null}
            <InlineEdit
              value={display?.notes ?? ''}
              editable={canEditSong}
              multiline
              placeholder="Song-Notiz (gilt für den ganzen Song)"
              className="mt-1"
              testId="edit-notes"
              onSave={(value) => editSong('notes', value)}
            >
              <p className="mt-1 whitespace-pre-line text-stage-warn">{display?.notes}</p>
            </InlineEdit>
            {display && (afterwards || canEditSong) ? (
              <InlineEdit
                value={afterwards ?? ''}
                editable={canEditSong}
                placeholder="Danach – was nach dem Song kommt (wird gegen Songende groß eingeblendet)"
                className="mt-1"
                testId="edit-afterwards"
                onSave={(value) => editSong('afterwards', value)}
              >
                <p
                  data-testid="performance-afterwards"
                  className={
                    afterwardsDue(display, view.positionBeats)
                      ? 'mt-3 rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-2xl font-semibold'
                      : 'mt-1 text-stage-muted'
                  }
                >
                  <span className="font-black text-stage-warn">DANACH:</span> {afterwards}
                </p>
              </InlineEdit>
            ) : null}
          </div>
          )}
          <div className="shrink-0 font-mono sm:text-right">
            <LiveBarBeat />
            <p className="mt-1 text-stage-muted tabular-nums">
              {transport.bpm.toFixed(1)} BPM · {transport.timeSig[0]}/{transport.timeSig[1]} ·{' '}
              {formatTimecode(transport.positionBeats, transport.bpm)}
            </p>
          </div>
        </div>

        {currentSong && !program ? (
          <div className="mt-5">
            <SongProgress
              song={progressSong ?? currentSong}
              big
              entryId={currentEntry?.entryId}
              viewSectionId={editing ? currentSection?.id : undefined}
            />
          </div>
        ) : null}

        <div className="mt-5 grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
          <Stat label="Rest im Song" value={formatBeatsAsDuration(songRemaining, transport.bpm)} />
          <Stat label="Rest im Set" value={formatBeatsAsDuration(remainingBeats, transport.bpm)} />
          <Stat
            label="Nächster Song"
            value={queuedSong ? `⤳ ${queuedSong.title}` : (nextEntryTitle ?? '–')}
            accent={Boolean(queuedSong)}
          />
          <Stat
            label="Status"
            value={transport.isPlaying ? 'PLAYING' : 'STOPPED'}
            accent={transport.isPlaying}
          />
        </div>
      </section>

      {/* Akkord-Laufband: nur mit Akkord-Datei zum Song (sonst rendert es nichts) */}
      {state.chordStrip && !program ? <ChordStrip /> : null}

      <TransportControls />
    </div>
    {layout === 'hidden' ? null : <PerformanceSetlist compact={layout === 'sidebar'} />}
    </div>
  );
}

/** Probemodus: Live (Klick springt in Ableton) ↔ Bearbeiten (nur Ansicht + Notizen). */
function ModeSwitch({ mode, onChange }: { mode: PlaybackMode; onChange: (mode: PlaybackMode) => void }) {
  const options: { value: PlaybackMode; label: string; hint: string }[] = [
    { value: 'live', label: 'Live', hint: 'Klick springt in Ableton' },
    { value: 'edit', label: 'Bearbeiten', hint: 'Klick zeigt nur an, Ableton bleibt, wo es ist' },
  ];
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div
        role="radiogroup"
        aria-label="Probemodus: Live oder Bearbeiten"
        className="inline-flex rounded-full border border-stage-border bg-stage-surface-2 p-1"
        data-testid="rehearsal-mode-switch"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={mode === option.value}
            title={option.hint}
            data-testid={`rehearsal-mode-${option.value}`}
            onClick={() => onChange(option.value)}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stage-accent ${
              mode === option.value
                ? option.value === 'edit'
                  ? 'bg-stage-warn/20 text-stage-warn'
                  : 'bg-stage-accent/20 text-stage-accent'
                : 'text-stage-muted'
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {mode === 'edit' ? (
        <p className="text-sm text-stage-muted" role="status" data-testid="rehearsal-edit-hint">
          Klicks springen nicht in Ableton – nur Play, Stop und Continue steuern weiter.
        </p>
      ) : null}
      <RefreshLocatorsButton />
    </div>
  );
}

/** Probemodus: kleines ⟳ rechts in der Modus-Zeile – liest die Ableton-Locators (inkl. SONG END) neu ein. */
function RefreshLocatorsButton() {
  return (
    <button
      type="button"
      onClick={() => send({ type: 'refreshLocators' })}
      aria-label="Locators neu laden"
      title="Locators neu laden"
      data-testid="performance-refresh-locators"
      className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-full text-lg text-stage-muted hover:bg-stage-surface-2 hover:text-stage-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stage-accent"
    >
      <span aria-hidden="true">⟳</span>
    </button>
  );
}

function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-stage-border bg-stage-surface-2 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wider text-stage-muted">{label}</p>
      <p className={`truncate text-xl font-bold tabular-nums ${accent ? 'text-stage-ok' : ''}`}>
        {value}
      </p>
    </div>
  );
}
