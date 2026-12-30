/**
 * Minimal zero-dependency HTTP route matcher supporting `:param` extraction.
 */

import type { ApiRequest, ApiResponse, HttpMethod } from "./protocol.js";

export type RouteHandler = (
  req: ApiRequest,
  params: Readonly<Record<string, string>>,
) => ApiResponse | Promise<ApiResponse>;

interface RegisteredRoute {
  readonly method: HttpMethod;
  readonly pattern: string;
  readonly segments: readonly string[];
  readonly handler: RouteHandler;
}

/**
 * Parse a query string (`?a=1&b=2`) into a plain record.
 */
export function parseQueryString(search: string): Record<string, string> {
  const out: Record<string, string> = {};
  const cleaned = search.replace(/^\?/, "");
  if (!cleaned) return out;
  for (const pair of cleaned.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq < 0) {
      out[decodeURIComponent(pair)] = "";
    } else {
      out[decodeURIComponent(pair.slice(0, eq))] = decodeURIComponent(pair.slice(eq + 1));
    }
  }
  return out;
}

/**
 * Match a path template (e.g. `/v1/decks/:id/cards`) against a request path.
 */
export function matchRoutePattern(
  patternSegments: readonly string[],
  pathSegments: readonly string[],
): Record<string, string> | null {
  if (patternSegments.length !== pathSegments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < patternSegments.length; i += 1) {
    const pat = patternSegments[i] ?? "";
    const actual = pathSegments[i] ?? "";
    if (pat.startsWith(":")) {
      params[pat.slice(1)] = decodeURIComponent(actual);
    } else if (pat !== actual) {
      return null;
    }
  }
  return params;
}

/**
 * In-memory router dispatching `ApiRequest` objects to typed handlers.
 */
export class ApiRouter {
  private readonly routes: RegisteredRoute[] = [];

  public register(method: HttpMethod, pattern: string, handler: RouteHandler): this {
    const clean = pattern.replace(/\/+$/, "") || "/";
    this.routes.push({
      method,
      pattern: clean,
      segments: clean.split("/").filter(Boolean),
      handler,
    });
    return this;
  }

  public get(pattern: string, handler: RouteHandler): this {
    return this.register("GET", pattern, handler);
  }

  public post(pattern: string, handler: RouteHandler): this {
    return this.register("POST", pattern, handler);
  }

  public delete(pattern: string, handler: RouteHandler): this {
    return this.register("DELETE", pattern, handler);
  }

  /**
   * Dispatch a single `ApiRequest`, returning 404 when no route matches.
   */
  public async dispatch(req: ApiRequest): Promise<ApiResponse> {
    const qIdx = req.path.indexOf("?");
    const rawPath = qIdx >= 0 ? req.path.slice(0, qIdx) : req.path;
    const inlineQuery = qIdx >= 0 ? parseQueryString(req.path.slice(qIdx)) : {};
    const cleanPath = rawPath.replace(/\/+$/, "") || "/";
    const pathSegments = cleanPath.split("/").filter(Boolean);

    const enriched: ApiRequest = {
      ...req,
      path: cleanPath,
      query: { ...inlineQuery, ...req.query },
    };

    for (const route of this.routes) {
      if (route.method !== req.method) continue;
      const params = matchRoutePattern(route.segments, pathSegments);
      if (params) {
        try {
          return await route.handler(enriched, params);
        } catch (err) {
          return {
            status: 500,
            error: {
              code: "INTERNAL_ERROR",
              message: err instanceof Error ? err.message : String(err),
            },
          };
        }
      }
    }

    return {
      status: 404,
      error: {
        code: "NOT_FOUND",
        message: `No route for ${req.method} ${cleanPath}`,
      },
    };
  }
}
