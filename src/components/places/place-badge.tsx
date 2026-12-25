import { PlaceSymbol } from '~/components/place-symbol';
import { placeKindLabel } from '~/lib/activity-places';
import type { LibraryPlace } from '~/lib/place-library';
import { primaryPlaceKind } from '~/lib/place-symbols';
import { cn } from '~/lib/utils';

/** The place's kind, as its marker on the map or as the bare symbol where many
 * markers would weigh down the rows. */
export function PlaceBadge({
  place,
  plain = false,
  className,
}: {
  place: Pick<LibraryPlace, 'kinds'>;
  plain?: boolean;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={placeKindLabel(place)}
      className={cn(
        'flex size-6 shrink-0 items-center justify-center',
        !plain && 'rounded-full bg-[#262626] text-white ring-1 ring-white/30',
        className,
      )}
    >
      <PlaceSymbol kind={primaryPlaceKind(place)} className="size-3/5" />
    </span>
  );
}
