'use client';

import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

import {
  AppDialogBody,
  AppDialogFooter,
  AppDialogHeader,
} from '~/components/app-dialog';
import { EXPIRY_OPTIONS, expiryLabel } from '~/components/share/expiry-options';
import { Button } from '~/components/ui/button';
import {
  DialogClose,
  DialogDescription,
  DialogTitle,
} from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '~/components/ui/select';
import { Switch } from '~/components/ui/switch';
import type { SharedRecapStats } from '~/contracts/share/recap';
import {
  ACCOUNT_CHANGED,
  type RecapLinkPreviewDTO,
} from '~/contracts/v1/share-links';
import { message } from '~/lib/presentation/messages';
import {
  ShareRequestError,
  createRecapLink,
  previewRecapLink,
} from '~/lib/sharing/client';
import { categorySettings } from '~/settings/category';

import { monthText, useRecapFacts } from './parts';

/** Every number the link discloses, so nothing is shared unseen. */
function StatsPreview({ stats }: { stats: SharedRecapStats }) {
  const { facts, formatHours } = useRecapFacts();
  const rows = [
    ...facts.map(({ label, of, format }) => {
      const value = of(stats);
      return [label, value === undefined ? '' : format(value)];
    }),
    [
      message('sharing.recap.page.sports'),
      stats.sports
        .map(
          ({ sport, percent }) => `${categorySettings[sport].name} ${percent}%`,
        )
        .join(', '),
    ],
    [
      message('sharing.recap.page.months'),
      stats.months
        .map((hours, month) =>
          hours > 0 ? `${monthText(month, 'short')} ${formatHours(hours)}` : '',
        )
        .filter(Boolean)
        .join(', '),
    ],
  ].filter(([, value]) => value);
  return (
    <dl className="divide-y rounded-md border text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 px-3 py-1.5">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="text-right tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Shows exactly what a yearly stats link discloses, then creates it. */
export function RecapShareDialog({
  year,
  onShowLinks,
  onCreated,
}: {
  year: number;
  /** Absent outside the app, which has the list of links. */
  onShowLinks?: () => void;
  onCreated?: () => void;
}) {
  const [preview, setPreview] = useState<RecapLinkPreviewDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showName, setShowName] = useState(false);
  const [expiresInMs, setExpiresInMs] = useState<number>(
    EXPIRY_OPTIONS.at(-1)!.ms,
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    previewRecapLink(year, controller.signal).then(setPreview, () => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [year, attempt]);

  async function create({ accountId }: RecapLinkPreviewDTO) {
    setCreating(true);
    setCreateError(null);
    try {
      const { token } = await createRecapLink({
        year,
        accountId,
        showName,
        expiresInMs,
      });
      setUrl(new URL(`/share/recap/${token}`, window.location.origin).href);
      onCreated?.();
    } catch (error) {
      if (
        error instanceof ShareRequestError &&
        error.code === ACCOUNT_CHANGED
      ) {
        // The stats and the name reviewed were the other account's.
        setPreview(null);
        setShowName(false);
        setCreateError(message('sharing.recap.accountChanged'));
        setAttempt((value) => value + 1);
        return;
      }
      setCreateError(
        error instanceof Error ? error.message : message('sharing.tryAgain'),
      );
    } finally {
      setCreating(false);
    }
  }

  const linksButton = onShowLinks && (
    <Button variant="outline" onClick={onShowLinks} disabled={creating}>
      {message('sharing.yourLinks')}
    </Button>
  );
  if (url) return <CreatedLink url={url} linksButton={linksButton} />;

  const empty = preview?.stats.count === 0;
  const blocked = !preview || preview.reconnect || empty;
  return (
    <>
      <AppDialogHeader>
        <DialogTitle>
          {message('sharing.recap.title', { year: String(year) })}
        </DialogTitle>
        <DialogDescription>{message('sharing.recap.scope')}</DialogDescription>
      </AppDialogHeader>
      <AppDialogBody>
        {failed ? (
          <div role="alert" className="space-y-3 text-sm">
            <p>{message('sharing.recap.loadFailed')}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setFailed(false);
                setAttempt((value) => value + 1);
              }}
            >
              {message('action.retry')}
            </Button>
          </div>
        ) : !preview ? (
          <p role="status" className="text-sm text-muted-foreground">
            {message('sharing.recap.loading')}
          </p>
        ) : (
          <>
            {preview.reconnect && (
              <p role="alert" className="text-sm">
                {message('sharing.recap.reconnect')}
              </p>
            )}
            {!preview.reconnect && !preview.imported && (
              <p role="status" className="text-sm font-medium">
                {message('sharing.recap.importing')}
              </p>
            )}
            {!preview.reconnect && empty && preview.imported && (
              <p className="text-sm">
                {message('sharing.recap.empty', { year: String(year) })}
              </p>
            )}
          </>
        )}
        {preview && !blocked && (
          <>
            <StatsPreview stats={preview.stats} />
            <p className="text-xs text-muted-foreground">
              {message('sharing.recap.privateLeftOut')}{' '}
              {message('sharing.recap.live')}
            </p>
            <div className="divide-y rounded-md border">
              {preview.name && (
                <label
                  htmlFor="recap-show-name"
                  className="flex cursor-pointer items-center justify-between gap-4 px-3 py-2.5"
                >
                  <span className="grid gap-1">
                    <span className="text-sm leading-none font-medium">
                      {message('sharing.recap.showName', {
                        name: preview.name,
                      })}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {message('sharing.recap.nameHidden')}
                    </span>
                  </span>
                  <Switch
                    id="recap-show-name"
                    disabled={creating}
                    checked={showName}
                    onCheckedChange={setShowName}
                  />
                </label>
              )}
              <div className="flex items-center justify-between gap-4 px-3 py-2">
                <Label htmlFor="recap-expiry">
                  {message('sharing.expiresAfter')}
                </Label>
                <Select
                  disabled={creating}
                  value={String(expiresInMs)}
                  onValueChange={(value) => setExpiresInMs(Number(value))}
                >
                  <SelectTrigger id="recap-expiry" className="w-32">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRY_OPTIONS.map((option) => (
                      <SelectItem key={option.ms} value={String(option.ms)}>
                        {expiryLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </>
        )}
        {createError && (
          <p role="alert" className="text-sm text-destructive">
            {createError}
          </p>
        )}
      </AppDialogBody>
      <AppDialogFooter>
        {linksButton}
        <Button
          className="sm:ml-auto"
          onClick={() => preview && void create(preview)}
          disabled={creating || blocked}
        >
          {creating
            ? message('sharing.creating')
            : message('sharing.createLink')}
        </Button>
      </AppDialogFooter>
    </>
  );
}

function CreatedLink({
  url,
  linksButton,
}: {
  url: string;
  linksButton: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <AppDialogHeader>
        <DialogTitle>{message('sharing.linkCreated')}</DialogTitle>
        <DialogDescription>
          {message('sharing.recap.created')}
        </DialogDescription>
      </AppDialogHeader>
      <AppDialogBody>
        <div className="flex items-center gap-2">
          <Label htmlFor="recap-link" className="sr-only">
            {message('sharing.shareLink')}
          </Label>
          <Input
            id="recap-link"
            value={url}
            readOnly
            className="flex-1 font-mono text-xs"
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            variant="secondary"
            className="w-24"
            onClick={() =>
              // The link stays selectable when the clipboard is refused.
              void navigator.clipboard.writeText(url).then(
                () => setCopied(true),
                () => undefined,
              )
            }
          >
            {copied ? <Check /> : <Copy />}
            {copied ? message('sharing.copied') : message('sharing.copy')}
          </Button>
        </div>
        {typeof navigator.share === 'function' && (
          <Button
            variant="outline"
            className="w-full"
            // Closing the share sheet rejects; there is nothing to report.
            onClick={() => void navigator.share({ url }).catch(() => undefined)}
          >
            {message('sharing.recap.send')}
          </Button>
        )}
      </AppDialogBody>
      <AppDialogFooter>
        {linksButton}
        <DialogClose asChild>
          <Button className="sm:ml-auto">{message('action.done')}</Button>
        </DialogClose>
      </AppDialogFooter>
    </>
  );
}
