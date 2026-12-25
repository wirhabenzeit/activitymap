'use client';

import { Check, MoreHorizontal } from 'lucide-react';
import { useRef } from 'react';

import { PlaceSymbol } from '~/components/place-symbol';
import { PreferenceMenuContent } from '~/components/preference-menu';
import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '~/components/ui/dropdown-menu';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
} from '~/components/ui/sidebar';
import { useBrowsingState } from '~/hooks/use-browsing-context';
import {
  ALL_PLACE_KINDS,
  type PlaceKinds,
  isolatePlaceKind,
} from '~/lib/place-history';
import { message } from '~/lib/presentation/messages';
import { cn } from '~/lib/utils';

const names = { peak: 'Peaks', pass: 'Passes', hut: 'Huts' } as const;
const kinds = Object.keys(names) as (keyof typeof names)[];
const DOUBLE_CLICK_MS = 300;

/** Which kinds the Places list shows. Unlike the filters below it, this never
 * restricts activities; it works like the sport groups. */
export function PlaceKindFilter() {
  const [shown, setShown] = useBrowsingState('places:kinds', ALL_PLACE_KINDS);
  // A second quick click shows only that kind, judged by the state before the
  // first one, which has already applied.
  const last = useRef<{ kind: string; at: number; before: PlaceKinds }>(null);
  return (
    <SidebarGroup data-testid="place-kinds">
      <SidebarGroupLabel>{message('navigation.places')}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {kinds.map((kind) => (
            <SidebarMenuItem key={kind}>
              <SidebarMenuButton
                aria-pressed={shown[kind]}
                tooltip={names[kind]}
                onClick={(event) => {
                  const previous = last.current;
                  // Keyboard activation has no pointer click count.
                  if (
                    event.detail > 0 &&
                    previous?.kind === kind &&
                    event.timeStamp - previous.at < DOUBLE_CLICK_MS
                  ) {
                    last.current = null;
                    setShown(isolatePlaceKind(previous.before, kind));
                    return;
                  }
                  last.current = { kind, at: event.timeStamp, before: shown };
                  setShown((now) => ({ ...now, [kind]: !now[kind] }));
                }}
              >
                {/* On, the kind looks like its marker in the list and map. */}
                <span
                  aria-hidden
                  className={cn(
                    '-mx-0.5 flex size-5 shrink-0 items-center justify-center rounded-full',
                    shown[kind]
                      ? 'bg-[#262626] text-white ring-1 ring-white/30 ring-inset'
                      : 'text-foreground/50',
                  )}
                >
                  <PlaceSymbol kind={kind} className="size-3" />
                </span>
                <span
                  className={
                    shown[kind] ? 'text-foreground' : 'text-foreground/60'
                  }
                >
                  {names[kind]}
                </span>
                {shown[kind] && (
                  <Check
                    className="ml-auto size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </SidebarMenuButton>
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <SidebarMenuAction
                    aria-label={message('filters.groupOptions', {
                      group: names[kind],
                    })}
                  >
                    <MoreHorizontal />
                  </SidebarMenuAction>
                </DropdownMenuTrigger>
                <PreferenceMenuContent side="right" align="start">
                  <DropdownMenuItem
                    onSelect={() =>
                      setShown({
                        peak: false,
                        pass: false,
                        hut: false,
                        [kind]: true,
                      })
                    }
                  >
                    {message('filters.onlyGroup', { group: names[kind] })}
                  </DropdownMenuItem>
                </PreferenceMenuContent>
              </DropdownMenu>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
