import rss from '@astrojs/rss';
import type { APIContext } from 'astro';
import { SITE, SECTIONS, config } from '../config';
import { getAllTagged, entryHref, formatDate } from '../utils/content';
import { renderEntryHtml } from '../utils/feed';

export async function GET(context: APIContext) {
  const entries = await getAllTagged();
  return rss({
    title: SITE.title,
    description: SITE.description,
    site: context.site!,
    items: await Promise.all(entries.map(async (e) => ({
      title: e.data.title ?? `${SECTIONS[e.collection].label} · ${formatDate(e.data.date)}`,
      pubDate: e.data.date,
      description: e.data.description ?? ('summary' in e.data ? e.data.summary : undefined),
      content: await renderEntryHtml(e, context.site!),
      link: entryHref(e),
      categories: [e.collection, ...e.data.tags],
    }))),
    customData: `<language>${config.htmlLang}</language>`,
  });
}
