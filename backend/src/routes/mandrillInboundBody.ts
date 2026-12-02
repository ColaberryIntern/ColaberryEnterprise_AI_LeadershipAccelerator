/**
 * Body parser for Mandrill's inbound (reply) webhook, POST /api/webhook/mandrill/inbound.
 *
 * WHY THIS EXISTS (RND-7, 2026-12-01). Mandrill delivers each reply as ONE url-encoded POST whose
 * `mandrill_events` field carries the whole message: text, HTML and the raw MIME, including any
 * inline images. The route used `express.urlencoded()` with body-parser's default 100 KB limit, so
 * any reply with a signature logo or a quoted HTML email threw `PayloadTooLargeError` before the
 * handler ran, the route answered 500, and the reply was dropped. Every reply to Maya's Open House
 * emails (Reply-To maya@reply.colaberry.ai) went this way: about 1,000 sends from Nov 19 and zero
 * recorded replies. Reproduced live 2026-12-02 00:45 UTC with a test reply from ali@.
 *
 * WHY 1 MB. nginx's `location /api/` has no client_max_body_size raise, so the edge already caps
 * this path at nginx's 1 MB default. Matching it makes the edge the single limit: anything nginx
 * forwards, this parser accepts. Replies with attachments over 1 MB still stop at nginx (413).
 * Raising that is an nginx change (a per-path location like the upload raises in nginx.conf) and
 * needs its own approval; when it lands, raise this constant to match.
 *
 * Failure mode: a body over the limit still fails here, but now as a 413 that names the cause,
 * not an opaque 500. Mandrill does not keep inbound mail, so a dropped reply is unrecoverable.
 */
import express from 'express';

/** Must equal nginx's effective client_max_body_size for /api/webhook/mandrill/inbound. */
export const MANDRILL_INBOUND_BODY_LIMIT = '1mb';

export const mandrillInboundBody = express.urlencoded({ extended: false, limit: MANDRILL_INBOUND_BODY_LIMIT });
