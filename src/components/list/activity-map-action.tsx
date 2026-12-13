'use client';

import { Button } from '~/components/ui/button';
import {
  type ActivityMapCommand,
  type MapActionVariant,
  useCanShowOnMap,
} from '~/hooks/use-show-on-map';
import type { Activity } from '~/lib/activity';
import { semanticAction } from '~/lib/presentation/icons';
import { message } from '~/lib/presentation/messages';
import { cn } from '~/lib/utils';

/** One eligibility/name policy in compact rows and full detail surfaces. */
export function ActivityMapAction({
  activity,
  onShowOnMap,
  variant = 'show',
  labelled = false,
  compact = false,
}: {
  activity: Activity;
  onShowOnMap: ActivityMapCommand;
  variant?: MapActionVariant;
  labelled?: boolean;
  compact?: boolean;
}) {
  const hasRoute = useCanShowOnMap(activity);
  const { label, Icon } = semanticAction(
    variant === 'show' ? 'showOnMap' : 'clearFiltersAndShowOnMap',
  );
  const unavailable = message('activity.action.noRoute');
  return (
    <Button
      type="button"
      variant={compact ? 'ghost' : 'secondary'}
      disabled={!hasRoute}
      className={cn(
        'shrink-0 gap-1.5',
        // Compact rows follow the table density; the row itself stays the
        // primary click target, so the button matches its row-action siblings.
        compact
          ? 'h-6 w-8 p-0 text-muted-foreground'
          : [
              'min-h-11 bg-header-background/10 text-header-background hover:bg-header-background/15',
              labelled ? 'px-3' : 'size-11 p-0',
            ],
      )}
      onClick={() => onShowOnMap(activity, variant)}
      aria-label={
        hasRoute
          ? message('activity.action.named', {
              action: label,
              name: activity.name,
            })
          : message('activity.action.unavailable', {
              action: label,
              name: activity.name,
              reason: unavailable,
            })
      }
      title={hasRoute ? label : unavailable}
    >
      <Icon className="size-4" aria-hidden="true" />
      {labelled && label}
    </Button>
  );
}
