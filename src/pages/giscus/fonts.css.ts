import type { APIRoute } from 'astro';
import fonts from 'lxgw-wenkai-screen-webfont/lxgwwenkaiscreen.css?inline';

export const GET: APIRoute = () => new Response(
  fonts,
  { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Access-Control-Allow-Origin': '*' } },
);
