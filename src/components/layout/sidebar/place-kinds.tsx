'use client';

import { Check } from 'lucide-react';
import { useRef } from 'react';

import { PlaceSymbol } from '~/components/place-symbol';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '~/components/ui/sidebar';
import { useBrowsingState } from '~/hooks/use-browsing-context';
import { ALL_PLACE_KINDS, isolatePlaceKind } from '~/lib/place-history';
import type { PlaceKind } from '~/lib/place-symbols';
import { message } from '~/lib/presentation/messages';

const names = { peak: 'Peaks', pass: 'Passes', hut: 'Huts' } as const;
const kinds = Object.keys(names) as PlaceKind[];
const DOUBLE_CLICK_MS = 250;

/** Which kinds the Places list shows. Unlike the filters below it, this never
 * restricts activities; it works like the sport groups. */
export function PlaceKindFilter() {
  const [shown, setShown] = useBrowsingState('places:kinds', ALL_PLACE_KINDS);
  const toggle = (kind: PlaceKind) =>
    setShown((now) => ({ ...now, [kind]: !now[kind] }));
  // A pointer click waits for a possible second one, which shows only that
  // kind. Applying it at once would add the active-filter line above and move
  // the rows from under the second click.
  const pending = useRef<{ kind: PlaceKind; timer: number }>(null);
  const click = (kind: PlaceKind) => {
    const first = pending.current;
    pending.current = null;
    if (first) {
      window.clearTimeout(first.timer);
      if (first.kind === kind) {
        setShown((now) => isolatePlaceKind(now, kind));
        return;
      }
      toggle(first.kind);
    }
    const timer = window.setTimeout(() => {
      pending.current = null;
      toggle(kind);
    }, DOUBLE_CLICK_MS);
    pending.current = { kind, timer };
  };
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
                // Keyboard activation has no pointer click count.
                onClick={(event) =>
                  event.detail === 0 ? toggle(kind) : click(kind)
                }
              >
                <PlaceSymbol
                  kind={kind}
                  className={
                    shown[kind] ? 'text-foreground' : 'text-foreground/35'
                  }
                />
                <span
                  className={
                    shown[kind] ? 'text-foreground' : 'text-foreground/60'
                  }
                >
                  {names[kind]}
                </span>
                {shown[kind] && (
                  <Check
                    // In line with the sport groups, which have a menu beside it.
                    className="mr-6 ml-auto size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                )}
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
