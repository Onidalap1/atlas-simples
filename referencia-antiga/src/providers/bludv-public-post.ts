import {load} from 'cheerio';

export const BLUDV_ORIGIN = 'https://bludvfilmes2.xyz';
const limit = 2 * 1024 * 1024;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Follow only a public REST representation explicitly linked by this page. */
export function declaredPublicPostUrl(html: string, pageUrl: string): string | undefined {
    try {
        const page = new URL(pageUrl);
        if (page.origin !== BLUDV_ORIGIN || page.username || page.password || page.search || page.hash) return;
        const $ = load(html);
        const endpoints = new Set<string>();
        $('link[rel="alternate"][type="application/json"][href]').each((_, node) => {
            try {
                const url = new URL($(node).attr('href')!, page);
                if (url.origin === BLUDV_ORIGIN && !url.username && !url.password && !url.search && !url.hash && /^\/wp-json\/wp\/v2\/posts\/[1-9]\d{0,14}$/.test(url.pathname)) endpoints.add(url.href);
            } catch { /* Invalid link is not an endpoint. */ }
        });
        if (endpoints.size === 1) return [...endpoints][0];
    } catch { /* Only the known source is supported. */ }
}

/** Same post, public rendered content, bounded size; original identity/language context stays. */
export function publicPostHtml(data: unknown, html: string, pageUrl: string, endpoint: string): string | undefined {
    try {
        if (declaredPublicPostUrl(html, pageUrl) !== endpoint || !record(data) || !record(data.content)) return;
        if (data.status !== undefined && data.status !== 'publish') return;
        if (!Number.isSafeInteger(data.id) || data.id !== Number(new URL(endpoint).pathname.split('/').pop())) return;
        if (data.content.protected !== false || typeof data.content.rendered !== 'string' || Buffer.byteLength(data.content.rendered) > limit) return;
        if (typeof data.link !== 'string') return;
        const page = new URL(pageUrl), link = new URL(data.link);
        if (link.origin !== BLUDV_ORIGIN || link.username || link.password || link.search || link.hash || link.pathname.replace(/\/$/, '') !== page.pathname.replace(/\/$/, '')) return;
        const $ = load(html);
        if (!$('h1').length) return;
        const content = $('<article class="post-content" data-atlas-public-post="true"></article>');
        content.html(data.content.rendered);
        // These elements cannot contribute identity or language evidence.
        content.find('script,style,iframe,object,embed').remove();
        const article = $('.entry-content,.post-content').first();
        const target = article.length ? article : $('main').first().length ? $('main').first().addClass('post-content') : $('body').addClass('post-content');
        target.append(content.children());
        return $.html();
    } catch { /* A malformed or mismatched post never supplies media. */ }
}
