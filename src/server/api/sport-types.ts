import {
  SPORT_TYPES_HEADER,
  SPORT_TYPES_VERSION,
  withEarlierSportTypes,
} from '~/contracts/sport';

/** Answers an app that does not know the newer sport types in the ones it
 * does. Only the apps send a bearer token; the web client is always current. */
export async function compatibleSportTypes(
  request: Request,
  response: Response,
): Promise<Response> {
  if (
    !request.headers.get('authorization') ||
    request.headers.get(SPORT_TYPES_HEADER) === SPORT_TYPES_VERSION ||
    !response.body ||
    response.headers.has('content-encoding') ||
    !response.headers.get('content-type')?.startsWith('application/json')
  )
    return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(withEarlierSportTypes(await response.text()), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
