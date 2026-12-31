import { PMTiles, ResolvedValueCache } from 'pmtiles';

import regions from '../../shared/regions.json' with { type: 'json' };
import config from '../../shared/ski-routes.json' with { type: 'json' };

// R2 I/O is scoped to the current request. Share only resolved directory
// entries between requests, never in-flight promises or individual tile data.
const directories = new ResolvedValueCache();
const archives = new Map(
  config.regions.map((region) => [
    `ski-${region}-${config.release}`,
    { min: config.minZoom, max: config.maxZoom },
  ]),
);
// Country and region boundaries, read by the ingestion worker.
archives.set(`regions-${regions.release}`, {
  min: regions.zoom,
  max: regions.zoom,
});
const cors = { 'Access-Control-Allow-Origin': '*' };

function parse(path) {
  const match =
    /^\/([a-z0-9-]+)(?:\.json|\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})\.mvt)$/.exec(
      path,
    );
  const zooms = match && archives.get(match[1]);
  if (!zooms) return null;
  const [, name, zoom, column, row] = match;
  if (!zoom) return { name };
  const z = Number(zoom),
    x = Number(column),
    y = Number(row);
  if (z < zooms.min || z > zooms.max || x >= 2 ** z || y >= 2 ** z) return null;
  return { name, tile: [z, x, y] };
}

export async function serve(request, bucket, cache, ctx) {
  const url = new URL(request.url);
  const target = parse(url.pathname);
  if (!target) return new Response(null, { status: 404, headers: cors });
  if (request.method === 'OPTIONS')
    return new Response(null, {
      status: 204,
      headers: {
        ...cors,
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'If-None-Match, Range, Cache-Control',
      },
    });
  if (!['GET', 'HEAD'].includes(request.method))
    return new Response(null, {
      status: 405,
      headers: { ...cors, Allow: 'GET, HEAD, OPTIONS' },
    });
  // Keep the archived gzip bytes intact for clients that accept them.
  const gzip =
    target.tile &&
    /\bgzip\b/.test(
      request.cf?.clientAcceptEncoding ??
        request.headers.get('Accept-Encoding') ??
        '',
    );
  const key =
    url.origin + url.pathname + (gzip ? '?body=gzip-v2' : '?body=raw-v2');
  const hit = await cache.match(key);
  // Cache API may strip Content-Encoding from a stored response. Keep gzip
  // as opaque bytes internally and set the wire headers on *both* paths.
  const deliver = (entry) => {
    const headers = new Headers(entry.headers);
    if (target.tile && entry.status === 200) {
      headers.set('Content-Type', 'application/vnd.mapbox-vector-tile');
      headers.set('Vary', 'Accept-Encoding');
      if (gzip) headers.set('Content-Encoding', 'gzip');
    }
    return new Response(request.method === 'HEAD' ? null : entry.body, {
      status: entry.status,
      headers,
      encodeBody: 'manual',
    });
  };
  if (hit) return deliver(hit);

  const objectKey = target.name + '.pmtiles';
  const archive = new PMTiles(
    {
      getKey: () => objectKey,
      async getBytes(offset, length) {
        const object = await bucket.get(objectKey, {
          range: { offset, length },
        });
        if (!object) throw new Error('Missing tile archive');
        return { data: await object.arrayBuffer(), etag: object.etag };
      },
    },
    directories,
    gzip ? async (data) => data : undefined,
  );
  const headers = {
    ...cors,
    'Cache-Control': 'public, max-age=86400, s-maxage=604800',
  };
  let response;
  if (target.tile) {
    const tile = await archive.getZxy(...target.tile);
    response = tile
      ? new Response(tile.data, {
          headers: { ...headers, 'Content-Type': 'application/octet-stream' },
        })
      : new Response(null, { status: 204, headers });
  } else {
    const metadata = await archive.getTileJson(url.origin + '/' + target.name);
    response = Response.json(metadata, { headers });
  }
  ctx.waitUntil(cache.put(key, response.clone()));
  return deliver(response);
}

const worker = {
  async fetch(request, env, ctx) {
    try {
      return await serve(request, env.BUCKET, caches.default, ctx);
    } catch {
      return new Response('Tiles temporarily unavailable', {
        status: 503,
        headers: { ...cors, 'Cache-Control': 'no-store' },
      });
    }
  },
};

export default worker;
