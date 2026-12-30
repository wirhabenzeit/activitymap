'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { useState } from 'react';

import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
} from '~/components/app-dialog';
import { Button } from '~/components/ui/button';
import { DialogDescription, DialogTitle } from '~/components/ui/dialog';
import type { ShareLinkSummaryDTO } from '~/contracts/v1/share-links';
import { useToast } from '~/hooks/use-toast';
import { message } from '~/lib/presentation/messages';
import { listMyShareLinks, revokeShareLink } from '~/lib/sharing/client';
import { cn } from '~/lib/utils';

export const MY_SHARE_LINKS_QUERY_KEY = ['my-share-links'] as const;

const STATUS_STYLE: Record<ShareLinkSummaryDTO['status'], string> = {
  active: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  expired: 'bg-muted text-muted-foreground',
  revoked: 'bg-muted text-muted-foreground',
};

export function formatActivityCount(count: number) {
  return message('selection.count', { count });
}

/** What a link shares: a year's stats, or this many activities. */
function shareTitle({ recap, activityCount }: ShareLinkSummaryDTO) {
  return recap
    ? message('sharing.recap.linkTitle', { year: String(recap.year) })
    : formatActivityCount(activityCount);
}

export function formatTimestamp(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function describeShare(share: ShareLinkSummaryDTO) {
  if (share.status === 'revoked') {
    return share.revokedAt
      ? message('sharing.revokedAt', {
          date: formatTimestamp(share.revokedAt),
        })
      : message('sharing.status.revoked');
  }
  const date = formatTimestamp(share.expiresAt);
  return share.status === 'expired'
    ? message('sharing.expiredAt', { date })
    : message('sharing.expiresAt', { date });
}

/**
 * "My shares" management view (issue #132): every share link the athlete
 * owns, and an immediate revoke control for the active ones. Only the
 * authenticated owner can list or revoke their own shares - enforced
 * server-side by `~/server/application/share-links.ts`, not by this
 * component - so this view never needs (and never receives) another
 * athlete's data.
 */
export function ManageSharesDialog({ onBack }: { onBack: () => void }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const sharesQuery = useQuery({
    queryKey: MY_SHARE_LINKS_QUERY_KEY,
    queryFn: ({ signal }) => listMyShareLinks(signal),
    retry: false,
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeShareLink(id),
    onMutate: (id) => setRevokingId(id),
    onSuccess: () => {
      toast({
        title: message('sharing.revokedTitle'),
        description: message('sharing.revokedDescription'),
      });
      void queryClient.invalidateQueries({
        queryKey: MY_SHARE_LINKS_QUERY_KEY,
      });
    },
    onError: (error: unknown) => {
      toast({
        title: message('sharing.revokeFailed'),
        description:
          error instanceof Error
            ? error.message
            : message('sharing.revocationCouldNotBeConfirmedRefreshYourLinks'),
        variant: 'destructive',
      });
    },
    onSettled: () => {
      setRevokingId(null);
      setConfirmingId(null);
    },
  });

  const shares = sharesQuery.data;
  const emptyMessage = sharesQuery.isError
    ? message('sharing.couldnTLoadYourLinksCheckYourConnection')
    : shares === undefined
      ? message('sharing.loadingLinks')
      : shares.length === 0
        ? message('sharing.youHaveNoShareLinks')
        : null;
  const confirming =
    shares?.find(
      (share) => share.id === confirmingId && share.status === 'active',
    ) ?? null;

  if (confirming) {
    const isRevoking = revokingId === confirming.id;
    return (
      <>
        <AppDialogHeader>
          <DialogTitle>{message('sharing.revokeThisLink')}</DialogTitle>
          <DialogDescription>
            {message('sharing.anyoneWithThisLinkWillLoseAccessImmediately')}
          </DialogDescription>
        </AppDialogHeader>
        <AppDialogBody>
          <p className="text-sm text-muted-foreground">
            {shareTitle(confirming)} · {describeShare(confirming)}
          </p>
        </AppDialogBody>
        <AppDialogFooter>
          <Button
            variant="outline"
            onClick={() => setConfirmingId(null)}
            disabled={isRevoking}
          >
            {message('activity.edit.cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => revokeMutation.mutate(confirming.id)}
            disabled={isRevoking}
          >
            {isRevoking
              ? message('sharing.revoking')
              : message('sharing.revokeLink')}
          </Button>
        </AppDialogFooter>
      </>
    );
  }

  return (
    <>
      <AppDialogHeader>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="-ml-2 size-11"
            onClick={onBack}
          >
            <ArrowLeft />
            <span className="sr-only">{message('action.back')}</span>
          </Button>
          <DialogTitle>{message('sharing.yourLinks')}</DialogTitle>
        </div>
        <DialogDescription>
          {message('sharing.revokeImmediate')}
        </DialogDescription>
      </AppDialogHeader>

      <AppDialogBody>
        {emptyMessage !== null ? (
          <div className="grid place-items-center gap-3 rounded-md border px-4 py-10 text-center text-sm text-muted-foreground">
            {emptyMessage}
            {sharesQuery.isError && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void sharesQuery.refetch()}
              >
                {message('action.retry')}
              </Button>
            )}
          </div>
        ) : (
          <ul className="divide-y rounded-md border">
            {shares?.map((share) => {
              const detail = describeShare(share);
              return (
                <li
                  key={share.id}
                  className="flex items-center justify-between gap-3 px-3 py-2.5"
                >
                  <div className="grid min-w-0 gap-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          share.status !== 'active' && 'text-muted-foreground',
                          'text-sm leading-none font-medium',
                        )}
                      >
                        {shareTitle(share)}
                      </span>
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.5 text-[10px] leading-none font-medium',
                          STATUS_STYLE[share.status],
                        )}
                      >
                        {message(`sharing.status.${share.status}`)}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {share.recap
                        ? message('sharing.recap.linkDetail', { detail })
                        : share.fields.showRouteEnds
                          ? message('sharing.detailWithEnds', { detail })
                          : detail}
                    </p>
                  </div>
                  {share.status === 'active' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setConfirmingId(share.id)}
                      disabled={revokingId === share.id}
                    >
                      {revokingId === share.id
                        ? message('sharing.revoking')
                        : message('sharing.revoke')}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </AppDialogBody>
    </>
  );
}
