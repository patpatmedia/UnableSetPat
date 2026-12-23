/**
 * Performance-View (Bühne): großer aktueller Song, Section-Fortschritt,
 * Bar/Beat + Beat-Flash, Restzeiten, nächster Song, optional Akkord-Laufband.
 * Bewusst reduziert.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  afterwardsDue,
  afterwardsForEntry,
  findSongAtBeat,
  isProgramEntry,
  isSongAsProgram,
  isSongEntry,
  sectionAtBeat,
  songBarBeat,
  type SetlistEntry,
  type Song,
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
import { TrackLabels } from '../components/TrackLabels.js';
import { TransportControls } from '../components/TransportControls.js';
import { LoopBanner } from '../components/LoopBanner.js';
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
import { useLiveValue } from '../hooks/useLivePosition.js';
import { useViewportSize } from '../hooks/useViewportSize.js';
import { resolvePerformanceLayout, type PerformanceLayout } from '../performanceLayout.js';

/** Grid of the whole view per setlist layout. */
const LAYOUT_CLASSES: Record<PerformanceLayout, string> = {
  hidden: 'flex flex-col gap-4',
  // Existing behavior: setlist below, from `xl` (1280 px) on as 26rem column right
  default: 'grid gap-4 xl:grid-cols-[minmax(0,1fr)_26rem] xl:items-start',
  // iPad landscape (opt-in): narrow compact column right
  sidebar: 'grid grid-cols-[minmax(0,1fr)_15rem] items-start gap-3',
};

/** Bar.beat counter running smoothly between Live's ~100 ms position updates. */
function LiveBarBeat() {
  const songs = useAppStore((s) => s.songs);
  const timeSig = useAppStore((s) => s.transport.timeSig);
  const isPlaying = useAppStore((s) => s.transport.isPlaying);
  const barBeat = useLiveValue(
    useCallback(
      (position: number) => {
        const { bar, beat } = songBarBeat(findSongAtBeat(songs, position), position, timeSig);
        return `${bar}.${beat}`;
      },
      [songs, timeSig],
    ),
  );
  const [bar, beat] = barBeat.split('.').map(Number) as [number, number];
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
      // Ohne Farbübergang: der würde bei jedem Schlag viele Bilder zusätzlich zeichnen
      className={`inline-block h-4 w-4 rounded-full ${
        isPlaying ? (flash ? (beat === 1 ? 'bg-stage-accent' : 'bg-stage-ok') : 'bg-stage-surface-2') : 'bg-stage-surface-2'
      }`}
    />
  );
}

/** Stabile Referenz, damit der Songbalken nicht bei jeder Positionsmeldung neu rendert. */
function useResolvedEntry(songs: Song[], entry: SetlistEntry | undefined): Song | undefined {
  return useMemo(() => (entry ? resolveEntry({ songs }, entry) : undefined), [songs, entry]);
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
  const resolvedCurrent = useResolvedEntry(state.songs, currentEntry);
  // Programmpunkt (Begrüßung, Predigt …): wird groß gezeigt, solange er „dran" ist
  const program = isProgramEntry(currentEntry) ? currentEntry : undefined;
  // Song, der als Programmpunkt markiert ist: spielt normal, Titelzeile und Notiz wie beim Programmpunkt
  const songAsProgram = isSongAsProgram(currentEntry) && resolvedCurrent !== undefined;
  const nextSongEntry = selectNextSongEntry(state, state.engine.currentEntryId);
  const nextEntryTitle = nextSongEntry?.song.title;
  const queuedSong = selectSongById(state, transport.queuedSongId);
  const remainingBeats = selectRemainingBeats(state);
  const ttsEnabled = state.ttsEnabled;
  const viewport = useViewportSize();
  const layout = resolvePerformanceLayout({
    performanceSetlist: state.performanceSetlist,
    tabletSetlistSidebar: state.tabletSetlistSidebar,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
  });

  const display = program ? undefined : (resolvedCurrent ?? currentSong);
  const afterwards = display
    ? afterwardsForEntry(activeSetlist?.entries ?? [], currentEntry?.entryId, display, state.songs)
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

  const songNotesEdit = (
    <InlineEdit
      value={display?.notes ?? ''}
      editable={canEditSong}
      multiline
      placeholder="Song-Notiz (gilt für den ganzen Song)"
      chipLabel="Song-Notiz"
      className="mt-1"
      testId="edit-notes"
      onSave={(value) => editSong('notes', value)}
    >
      <p
        className={
          songAsProgram
            ? 'mt-3 whitespace-pre-line rounded-xl border-2 border-stage-warn bg-stage-warn/15 px-3 py-2 text-2xl font-semibold'
            : 'mt-1 whitespace-pre-line text-stage-warn'
        }
      >
        {display?.notes}
      </p>
    </InlineEdit>
  );
  const afterwardsEdit = display ? (
    <InlineEdit
      value={afterwards ?? ''}
      editable={canEditSong}
      placeholder="Danach – was nach dem Song kommt (wird gegen Songende hervorgehoben)"
      chipLabel="Danach"
      className="mt-1"
      testId="edit-afterwards"
      onSave={(value) => editSong('afterwards', value)}
    >
      <p
        data-testid="performance-afterwards"
        className={
          afterwardsDue(display, view.positionBeats)
            ? 'mt-2 rounded-lg border border-stage-warn/60 bg-stage-warn/10 px-2 py-1 text-base font-semibold'
            : 'mt-1 text-stage-muted'
        }
      >
        <span className="font-black text-stage-warn">DANACH:</span> {afterwards}
      </p>
    </InlineEdit>
  ) : null;

  // Vorlesen nur für die echte Position, nicht beim Blättern im Bearbeiten-Modus
  const announced = editing ? undefined : program ? program.title : display?.title;
  useEffect(() => {
    announceSong(announced, ttsEnabled);
  }, [announced, ttsEnabled]);

  return (
    <div className={LAYOUT_CLASSES[layout]} data-testid="performance-view" data-layout={layout}>
    <div className="flex min-w-0 flex-col gap-4">
      {rehearsal ? <RehearsalBar mode={mode} /> : null}
      {/* Laufender Loop ganz oben – „Loop beenden" ist so immer ohne Scrollen erreichbar */}
      <LoopBanner gap={16} />
      <section
        className="rounded-2xl border border-stage-border bg-stage-surface p-4 sm:px-6 sm:pt-5 sm:pb-4"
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
            </div>
          ) : (
          <div className="min-w-0 flex-1">
            <p
              className={`text-sm uppercase tracking-widest ${songAsProgram ? 'font-bold text-stage-warn' : 'text-stage-muted'}`}
              data-testid="current-song-label"
            >
              {songAsProgram ? 'Programmpunkt' : editing ? 'Angezeigter Song' : 'Aktueller Song'}
              {canEditSong ? (
                <span className="ml-3 rounded bg-stage-accent/15 px-1.5 py-0.5 text-[10px] font-bold text-stage-accent">
                  {editing ? 'BEARBEITEN · Ableton unverändert' : 'PROBEMODUS'}
                </span>
              ) : null}
            </p>
            <h2 className="truncate text-5xl leading-[1.15] font-black" data-testid="current-song-title">
              {display?.title ?? '–'}
            </h2>
            {canEditSong ? (
              currentSection ? (
                <p className="mt-0.5 text-lg font-semibold text-stage-accent">{currentSection.name}</p>
              ) : null
            ) : (
              <p className="mt-0.5 text-lg text-stage-muted">
                {currentSection ? (
                  <>
                    <span className="font-semibold text-stage-accent">{currentSection.name}</span>
                    {display?.description ? ' · ' : null}
                  </>
                ) : null}
                {display?.description ?? ''}
              </p>
            )}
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

        {/* Notizen unter Titel und Taktzähler, damit sie die ganze Kartenbreite nutzen */}
        {program ? (
          <>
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
          </>
        ) : (
          <>
            <SectionNoteWithPreview song={progressSong} positionBeats={transport.positionBeats} isPlaying={transport.isPlaying}>
            {noteSection && (noteSection.note || canEditSection || openTarget) ? (
              <InlineEdit
                value={noteSection.note ?? ''}
                editable={canEditSection || (rehearsal && openTarget !== undefined)}
                multiline
                placeholder={`Notiz nur für diese Section („${noteSection.name}") – erscheint, solange sie läuft`}
                chipLabel="Section-Notiz"
                className={noteSection.note || openTarget ? 'mt-2' : ''}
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
                  className="mt-2 whitespace-pre-line rounded-xl border-2 border-stage-accent bg-stage-accent/10 px-3 py-2 text-2xl font-semibold"
                  data-testid="performance-section-note"
                >
                  {/* Section-Name steht schon darüber; nur zeigen, wenn die Notiz zu einer anderen gehört */}
                  {noteSection.id !== currentSection?.id ? (
                    <span className="mr-3 text-sm font-bold uppercase tracking-wider text-stage-accent">
                      {noteSection.name}
                    </span>
                  ) : null}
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
              // Tonart, Ending und – im Probemodus – leere Felder als Chips in einer Zeile
              <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-lg">
                {display?.musicalKey ? (
                  <span className="font-bold text-stage-accent">{display.musicalKey}</span>
                ) : null}
                <InlineEdit
                  value={display?.ending ?? ''}
                  editable={canEditSong}
                  placeholder="Ending definieren"
                  chipLabel="Ending"
                  className="w-auto min-w-48 flex-1"
                  testId="edit-ending"
                  onSave={(value) => editSong('ending', value)}
                >
                  <span>
                    <span className="font-bold text-stage-warn">ENDING:</span> {display?.ending}
                  </span>
                </InlineEdit>
                {canEditSong && !display?.notes ? songNotesEdit : null}
                {canEditSong && display && !afterwards ? afterwardsEdit : null}
              </div>
            ) : null}
            {display?.notes ? songNotesEdit : null}
            {display && afterwards ? afterwardsEdit : null}
          </>
        )}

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

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[auto_auto_minmax(0,1fr)_auto]">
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

      <TransportControls showLoop={false} />
      {state.trackLabels ? <TrackLabels /> : null}
    </div>
    {layout === 'hidden' ? null : <PerformanceSetlist compact={layout === 'sidebar'} />}
    </div>
  );
}

/** Hinweis über der Song-Karte im Bearbeiten-Modus (Schalter und ⟳ sitzen im App-Kopf). */
function RehearsalBar({ mode }: { mode: PlaybackMode }) {
  if (mode !== 'edit') return null;
  return (
    <p className="text-sm text-stage-muted" role="status" data-testid="rehearsal-edit-hint">
      Klicks springen nicht in Ableton – nur Play, Stop und Continue steuern weiter.
    </p>
  );
}

/** Kennzahl kompakt in einer Zeile: Beschriftung links, Wert rechts (spart Höhe). */
function Stat({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2 rounded-lg border border-stage-border bg-stage-surface-2 px-3 py-1">
      <p className="shrink-0 text-[10px] uppercase tracking-wider text-stage-muted">{label}</p>
      <p className={`min-w-0 truncate text-lg font-bold tabular-nums ${accent ? 'text-stage-ok' : ''}`} title={value}>
        {value}
      </p>
    </div>
  );
}
