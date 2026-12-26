import type { ReactNode } from 'react';

import { CardContent } from '~/components/ui/card';

/** One hierarchy on every viewport: chart, places, description, headline stats, topic groups. */
export function RouteDetailsContent({
  children,
  elevation,
  places,
  description,
}: {
  children: ReactNode;
  elevation: ReactNode;
  places?: ReactNode;
  description?: string | null;
}) {
  return (
    <CardContent className="space-y-4 px-4 pt-0 pb-4">
      {elevation}
      {places}
      {description?.trim() && (
        <p className="text-sm whitespace-pre-wrap">{description}</p>
      )}
      {children}
    </CardContent>
  );
}
