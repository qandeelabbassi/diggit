import { ConnectorError, type Connector } from '@/connectors/types';

export type YouTubeListCode = 'WL' | 'LL';

/** The minimal slice of ytcfg a continuation request needs; carried inside the cursor. */
export interface YouTubeBrowseContext {
  INNERTUBE_CONTEXT?: unknown;
  INNERTUBE_CONTEXT_CLIENT_NAME?: string | number;
  INNERTUBE_CONTEXT_CLIENT_VERSION?: string;
  SESSION_INDEX?: string | number;
  DELEGATED_SESSION_ID?: string;
}

export interface YouTubeFirstPageResult {
  status: number;
  initialData: unknown;
  ytcfg: unknown;
  redirected?: boolean;
  url?: string;
  retryAfterSec?: number;
}

export interface YouTubeBrowseResult {
  status: number;
  json: unknown;
  redirected?: boolean;
  blocked?: 'no-session-cookie' | 'disabled';
  retryAfterSec?: number;
}

export interface YouTubeTransport {
  firstPage(list: YouTubeListCode, signal: AbortSignal): Promise<YouTubeFirstPageResult>;
  browse(continuation: string, ctx: YouTubeBrowseContext, signal: AbortSignal): Promise<YouTubeBrowseResult>;
}

export interface YouTubeConnectorOptions {
  origin: string;
  transport: YouTubeTransport;
}

export function createYouTubeConnector(_options: YouTubeConnectorOptions): Connector {
  const notBuilt = async (): Promise<never> => {
    throw new ConnectorError('unknown', 'YouTube connector is not built yet');
  };
  return { platform: 'youtube', account: notBuilt, getPage: notBuilt };
}
