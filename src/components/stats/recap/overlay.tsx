'use client';

// The recap's full-screen story: one dialog, a progress bar per card, and the
// same moves on every input (tap or arrow keys to step, hold or Space to
// pause, swipe on touch). The URL owns which year is open.
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from 'motion/react';
import {
  type ComponentType,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';

import { AppDialogContent } from '~/components/app-dialog';
import { inspectedActivity } from '~/components/list/inspection';
import {
  MY_SHARE_LINKS_QUERY_KEY,
  ManageSharesDialog,
} from '~/components/share/manage-shares-dialog';
import { RecapShareDialog } from '~/components/share/recap/recap-share-dialog';
import { Dialog, DialogTrigger } from '~/components/ui/dialog';
import { useBrowsingState } from '~/hooks/use-browsing-context';
import { useDisplayUnits } from '~/hooks/use-display-preferences';
import { type Activity } from '~/lib/activity';
import { closeRecap, openRecap } from '~/lib/browsing-history';
import { effectiveActivityPlaces } from '~/lib/place-library';
import { message } from '~/lib/presentation/messages';
import { leadingAreas, visitedCountries } from '~/lib/stats/countries';
import {
  recapPeak,
  recapPlaceSource,
  recapPlaces,
  recapSports,
  recapStandouts,
  recapYears,
  yearRecap,
} from '~/lib/stats/recap';
import { recapRouteMap } from '~/lib/stats/recap-routes';
import { dayOf } from '~/lib/stats/tile-data';
import { localToday, toStatsActivity } from '~/lib/stats/tile-series';
import { cn } from '~/lib/utils';
import { type RecapCardID, statsRecap } from '~/settings/stats-recap.generated';
import { useShallowStore } from '~/store';

import { OpeningCard, RhythmCard, TotalsCard } from './cards';
import {
  CountriesCard,
  PeakCard,
  PlacesCard,
  SportsCard,
  StandoutsCard,
  SummaryCard,
} from './highlights';
import { type RecapStatus } from './host';
import { type RecapCardProps, type RecapStory } from './parts';
import { useTimeline } from './timeline';

type RecapCard = {
  Card: ComponentType<RecapCardProps>;
  // Cards without enough to tell are left out.
  when?: (story: RecapStory) => boolean;
};
const cardViews: Record<RecapCardID, RecapCard> = {
  opening: { Card: OpeningCard },
  totals: { Card: TotalsCard },
  rhythm: { Card: RhythmCard },
  sports: { Card: SportsCard, when: ({ sports }) => sports.length > 0 },
  // Early in January every month is the biggest one.
  peak: { Card: PeakCard, when: ({ peak }) => Boolean(peak?.best30Days) },
  standouts: {
    Card: StandoutsCard,
    when: ({ standouts }) => standouts.length > 0,
  },
  places: { Card: PlacesCard, when: ({ places }) => places !== null },
  // One country without a second region is no story.
  countries: {
    Card: CountriesCard,
    when: ({ countries }) => leadingAreas(countries).areas.length > 1,
  },
  summary: { Card: SummaryCard },
};
const allCards = statsRecap.cards.map((card) => ({
  ...card,
  ...cardViews[card.id],
}));

const controlStyle =
  'flex size-11 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden disabled:pointer-events-none disabled:opacity-30';

export default function RecapOverlay({
  year,
  activities,
  status,
  onRetry,
  reportingDay,
  onOpenActivity,
}: {
  year: number;
  activities: readonly Activity[] | undefined;
  status: RecapStatus;
  onRetry?: () => void;
  reportingDay?: number;
  onOpenActivity?: (id: number) => void;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [localDay] = useState(localToday);
  const today = reportingDay ?? localDay;
  const stats = useMemo(
    () =>
      (activities ?? []).map((activity) => ({
        ...toStatsActivity(activity),
        kudos: activity.kudos_count,
        polyline: activity.map_summary_polyline ?? activity.map_polyline,
      })),
    [activities],
  );
  const years = useMemo(() => recapYears(stats, today), [stats, today]);
  const recap = useMemo(
    () => yearRecap(stats, year, today),
    [stats, year, today],
  );
  const story: RecapStory = useMemo(
    () => ({
      recap,
      routes: recapRouteMap(
        stats
          .map(({ sport, polyline, start_date_local }) => ({
            day: dayOf(start_date_local),
            sport,
            polyline,
          }))
          .filter(({ day }) => day >= recap.first && day <= recap.last),
      ),
      sports: recapSports(stats, recap),
      peak: recapPeak(stats, recap),
      standouts: recapStandouts(stats, recap),
      places: recapPlaces(
        (activities ?? []).flatMap((activity, index) => {
          const { polyline, start_date_local } = stats[index]!;
          const status = activity.placeMatches?.status;
          return (
            recapPlaceSource({
              day: dayOf(start_date_local),
              hasRoute: Boolean(polyline),
              matched: status === 'complete' || status === 'uncovered',
              places: effectiveActivityPlaces(activity),
            }) ?? []
          );
        }),
        recap,
      ),
      countries: visitedCountries(stats, recap.first, recap.last),
    }),
    [activities, stats, recap],
  );
  const [sharing, setSharing] = useState(false);
  const canShare = useShallowStore((state) => !!state.user && !state.isGuest);
  // Never play a half-loaded library: its totals would be wrong.
  const playable = status === 'ready' && recap.totals.count > 0;
  const picker = (
    <select
      aria-label={message('stats.recap.control.year')}
      value={year}
      onChange={(event) => openRecap(Number(event.target.value))}
      className="h-11 rounded-full bg-transparent px-2 text-sm font-semibold text-white focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden"
    >
      {[...new Set([year, ...years])]
        .sort((a, b) => b - a)
        .map((option) => (
          <option key={option} value={option} className="text-black">
            {option}
          </option>
        ))}
    </select>
  );

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && closeRecap()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          ref={contentRef}
          tabIndex={-1}
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            if (document.activeElement instanceof HTMLElement)
              returnFocus.current = document.activeElement;
            contentRef.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // An activity opened from a card takes the focus itself.
            if (inspectedActivity(window.location.search)) return;
            const origin = returnFocus.current;
            origin?.focus({ preventScroll: true });
            // The origin can be gone, or be a detail panel that is closing.
            if (document.activeElement !== origin || origin === document.body)
              document
                .querySelector<HTMLElement>('[data-recap-button]')
                ?.focus({ preventScroll: true });
          }}
          className="fixed inset-0 z-[70] bg-[#0b1016] text-white outline-hidden duration-300 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none"
        >
          <DialogPrimitive.Title className="sr-only">
            {message('stats.recap.entry.title', { year: String(year) })}
          </DialogPrimitive.Title>
          <MotionConfig reducedMotion="user">
            {playable ? (
              <Story
                key={year}
                story={story}
                picker={picker}
                share={
                  canShare && (
                    <ShareStats
                      year={year}
                      open={sharing}
                      onOpenChange={setSharing}
                    />
                  )
                }
                suspended={sharing}
                onOpenActivity={onOpenActivity}
              />
            ) : (
              <Frame picker={picker}>
                <div className="relative m-auto text-center">
                  {status === 'loading' ? (
                    <p role="status">{message('stats.recap.state.loading')}</p>
                  ) : status === 'error' ? (
                    <div role="alert">
                      <p>{message('stats.recap.state.failed')}</p>
                      <button
                        type="button"
                        onClick={onRetry}
                        className="mt-3 min-h-11 px-3 underline"
                      >
                        {message('action.retry')}
                      </button>
                    </div>
                  ) : (
                    <p>
                      {message('stats.recap.state.empty', {
                        year: String(year),
                      })}
                      {years.length > 0 &&
                        ` ${message('stats.recap.state.pickYear')}`}
                    </p>
                  )}
                </div>
              </Frame>
            )}
          </MotionConfig>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** Shares the year's totals, not the story: its cards show activities. */
function ShareStats({
  year,
  open,
  onOpenChange,
}: {
  year: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [managing, setManaging] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (next) setManaging(false);
      }}
    >
      <DialogTrigger className="ml-auto flex h-11 items-center rounded-full px-3 text-sm font-semibold text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:outline-hidden">
        {message('sharing.recap.entry')}
      </DialogTrigger>
      <AppDialogContent closeLabel={message('sharing.close')} layout="sections">
        {managing ? (
          <ManageSharesDialog onBack={() => setManaging(false)} />
        ) : (
          <RecapShareDialog
            year={year}
            onShowLinks={() => setManaging(true)}
            onCreated={() =>
              void client.invalidateQueries({
                queryKey: MY_SHARE_LINKS_QUERY_KEY,
              })
            }
          />
        )}
      </AppDialogContent>
    </Dialog>
  );
}

function Frame({
  picker,
  share,
  progress,
  controls,
  quiet = false,
  children,
}: {
  picker: ReactNode;
  share?: ReactNode;
  progress?: ReactNode;
  controls?: ReactNode;
  /** Fades everything around the card while it is held. */
  quiet?: boolean;
  children: ReactNode;
}) {
  const chrome = cn(
    'relative z-10 px-4 transition-opacity duration-200',
    quiet && 'opacity-0',
  );
  return (
    <div className="@container relative mx-auto flex h-full max-w-2xl flex-col pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] short:max-w-4xl">
      <div className={chrome}>
        {progress}
        <div className="mt-1 flex items-center justify-between">
          <div className="-ml-2">{picker}</div>
          {share}
          <DialogPrimitive.Close
            aria-label={message('stats.recap.control.close')}
            className={cn(controlStyle, '-mr-2')}
          >
            <X aria-hidden="true" className="size-5" />
          </DialogPrimitive.Close>
        </div>
      </div>
      {children}
      {controls && <div className={chrome}>{controls}</div>}
    </div>
  );
}

function CurrentProgress({
  duration,
  paused,
  onDone,
}: {
  duration: number;
  paused: boolean;
  onDone: () => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  useTimeline(duration, paused, (progress) => {
    if (ref.current) ref.current.style.transform = `scaleX(${progress})`;
    // With Reduce Motion nothing advances by itself.
    if (progress === 1 && !reduced) onDone();
  });
  return (
    <span
      ref={ref}
      data-recap-progress
      className="block h-full origin-left rounded-full bg-white"
      style={{ transform: 'scaleX(0)' }}
    />
  );
}

function Story({
  story,
  picker,
  share,
  suspended,
  onOpenActivity,
}: {
  story: RecapStory;
  picker: ReactNode;
  share: ReactNode;
  /** Another dialog is in front: the story waits and ignores its keys. */
  suspended: boolean;
  onOpenActivity?: (id: number) => void;
}) {
  const units = useDisplayUnits();
  const reduced = useReducedMotion();
  const { year } = story.recap;
  const cards = useMemo(
    () => allCards.filter(({ when }) => when?.(story) ?? true),
    [story],
  );
  // Closing an activity opened from a card returns to that card.
  const [returnTo, setReturnTo] = useBrowsingState('stats:recapCard', null);
  const [wanted, setIndex] = useState(() =>
    returnTo?.year === year
      ? Math.max(
          cards.findIndex(({ id }) => id === returnTo.card),
          0,
        )
      : 0,
  );
  // A library update can drop a card while the story is open.
  const index = Math.min(wanted, cards.length - 1);
  // Restarting the same card needs a new identity for its animations.
  const [run, setRun] = useState(0);
  const [pausedByUser, setPausedByUser] = useState(false);
  // Playback stops on touch; the controls fade once it is clearly a hold.
  const [pressing, setPressing] = useState(false);
  const [holding, setHolding] = useState(false);
  const press = useRef<{ x: number; y: number } | null>(null);
  // Set once the finger has rested: letting go then only resumes.
  const held = useRef(false);
  const holdTimer = useRef<number | undefined>(undefined);
  // A swipe or hold that starts on a button must not also press it.
  const suppressClick = useRef(false);
  const stage = useRef<HTMLDivElement>(null);
  const paused = pausedByUser || pressing || suspended;
  const last = index === cards.length - 1;
  const { id, seconds, Card } = cards[index]!;
  const title = message(`stats.recap.card.${id}`);

  const show = (next: number) => {
    if (next >= cards.length) return;
    if (returnTo) setReturnTo(null);
    setIndex(Math.max(next, 0));
    setRun((value) => value + 1);
    // A new card starts empty, so stepping always plays it.
    setPausedByUser(false);
  };
  const openActivity =
    onOpenActivity &&
    ((activityId: number) => {
      setReturnTo({ year, card: id });
      onOpenActivity(activityId);
    });
  // The dialog itself holds focus, above this component.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (
      suspended ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return;
    if ((event.target as Element).closest('select')) return;
    if (event.key === 'ArrowRight') show(index + 1);
    else if (event.key === 'ArrowLeft') show(index - 1);
    else if (event.key === ' ' && !(event.target as Element).closest('button'))
      setPausedByUser((value) => !value);
    else return;
    event.preventDefault();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
  const release = () => {
    window.clearTimeout(holdTimer.current);
    press.current = null;
    held.current = false;
    setPressing(false);
    setHolding(false);
  };
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);
  // Without this a finger that drifts while holding becomes a scroll, and the
  // browser cancels the press. React's own touch listeners are passive.
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const keepPress = (event: TouchEvent) => {
      const card = (event.target as Element).closest('[data-recap-card]');
      const scrolls = card && card.scrollHeight > card.clientHeight;
      if (event.cancelable && (held.current || !scrolls))
        event.preventDefault();
    };
    element.addEventListener('touchmove', keepPress, { passive: false });
    return () => element.removeEventListener('touchmove', keepPress);
  }, []);
  const onPointerUp = (event: PointerEvent) => {
    const start = press.current;
    const wasHeld = held.current;
    if (!start || !event.isPrimary) return;
    release();
    suppressClick.current = wasHeld;
    if (wasHeld) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y)) {
      suppressClick.current = true;
      show(index + (x < 0 ? 1 : -1));
    } else if ((event.target as Element).closest('button')) return;
    else if (Math.hypot(x, y) < 10) {
      const box = event.currentTarget.getBoundingClientRect();
      show(index + (event.clientX - box.left < box.width / 3 ? -1 : 1));
    }
  };

  return (
    <Frame
      picker={picker}
      share={share}
      quiet={holding}
      progress={
        <div aria-hidden="true" className="flex gap-1.5">
          {cards.map((card, position) => (
            <span
              key={card.id}
              className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
            >
              {position < index ? (
                <span className="block h-full bg-white" />
              ) : position === index ? (
                <CurrentProgress
                  key={run}
                  duration={seconds * 1000}
                  paused={paused}
                  onDone={() => show(index + 1)}
                />
              ) : null}
            </span>
          ))}
        </div>
      }
      controls={
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            aria-label={message('stats.recap.control.previous')}
            disabled={index === 0}
            onClick={() => show(index - 1)}
            className={controlStyle}
          >
            <ChevronLeft aria-hidden="true" className="size-5" />
          </button>
          {last ? (
            <button
              type="button"
              aria-label={message('stats.recap.control.replay')}
              onClick={() => show(0)}
              className={controlStyle}
            >
              <RotateCcw aria-hidden="true" className="size-4.5" />
            </button>
          ) : (
            !reduced && (
              <button
                type="button"
                aria-label={message(
                  pausedByUser
                    ? 'stats.recap.control.play'
                    : 'stats.recap.control.pause',
                )}
                onClick={() => setPausedByUser((value) => !value)}
                className={controlStyle}
              >
                {pausedByUser ? (
                  <Play aria-hidden="true" className="size-4.5 fill-current" />
                ) : (
                  <Pause aria-hidden="true" className="size-4.5 fill-current" />
                )}
              </button>
            )
          )}
          <button
            type="button"
            aria-label={message('stats.recap.control.next')}
            disabled={last}
            onClick={() => show(index + 1)}
            className={controlStyle}
          >
            <ChevronRight aria-hidden="true" className="size-5" />
          </button>
        </div>
      }
    >
      <p aria-live="polite" className="sr-only">
        {message('stats.recap.card.position', {
          title,
          position: index + 1,
          count: cards.length,
        })}
      </p>
      <div
        ref={stage}
        className="relative min-h-0 flex-1 touch-pan-y select-none [-webkit-touch-callout:none]"
        onPointerDown={(event) => {
          if (event.button !== 0 || !event.isPrimary) return;
          press.current = { x: event.clientX, y: event.clientY };
          held.current = false;
          suppressClick.current = false;
          // Capturing would take the click away from a button.
          if (!(event.target as Element).closest('button'))
            event.currentTarget.setPointerCapture(event.pointerId);
          setPressing(true);
          window.clearTimeout(holdTimer.current);
          holdTimer.current = window.setTimeout(() => {
            held.current = true;
            setHolding(true);
          }, 250);
        }}
        onPointerMove={(event) => {
          const start = press.current;
          if (!start || held.current || !event.isPrimary) return;
          // Moving off before the hold begins is a swipe, not a hold.
          if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10)
            window.clearTimeout(holdTimer.current);
        }}
        onPointerUp={onPointerUp}
        onPointerLeave={release}
        onPointerCancel={release}
        onClickCapture={(event) => {
          // Keyboard clicks have no detail and are never part of a press.
          if (suppressClick.current && event.detail > 0)
            event.stopPropagation();
          suppressClick.current = false;
        }}
        onContextMenu={(event) => pressing && event.preventDefault()}
      >
        <AnimatePresence initial={false}>
          <motion.section
            key={`${id}-${run}`}
            data-recap-card={id}
            aria-label={title}
            className="absolute inset-0 flex flex-col overflow-x-hidden overflow-y-auto px-6 py-4 short:py-0"
            style={{ '--recap-play': paused ? 'paused' : 'running' } as never}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.35 }}
          >
            <Card
              {...story}
              units={units}
              paused={paused}
              onOpenActivity={openActivity}
            />
          </motion.section>
        </AnimatePresence>
      </div>
    </Frame>
  );
}
